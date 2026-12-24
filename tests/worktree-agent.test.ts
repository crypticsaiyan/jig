import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { createSubagentTool } from "../src/agent/subagent";
import { runLoop } from "../src/loop/loop";
import type {
  AgentMessage,
  CompleteStreamFunc,
  ProviderResponse,
} from "../src/provider/types";
import { createRegistry } from "../src/tool";
import { fileRead } from "../src/tool/tools/read_file";
import { fileWrite } from "../src/tool/tools/write_file";
import type { Tool } from "../src/tool/types";
import {
  callTool,
  makeCtx,
  reply,
  scripted,
  systemPrompt,
  testConfig,
} from "./helpers";

function sh(cmd: string[], cwd: string): string {
  const result = Bun.spawnSync(cmd, { cwd });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString();
}

function repo(): string {
  const root = mkdtempSync(join(tmpdir(), "jig-agent-repo-"));
  sh(["git", "init", "-q", "-b", "main"], root);
  sh(["git", "config", "user.email", "t@t"], root);
  sh(["git", "config", "user.name", "t"], root);
  writeFileSync(join(root, "f.txt"), "a\nb\nc\n");
  sh(["git", "add", "."], root);
  sh(["git", "commit", "-qm", "init"], root);
  return root;
}

let expected = 0; // agents in this turn
let running = 0;
let peak = 0; // most agents running at once

// child tool: writes a file in the agent's own folder once all agents have started
const slowWrite: Tool<{ path: z.ZodString; content: z.ZodString }, string> = {
  name: "slow_write",
  description: "write a file slowly",
  parameters: z.object({ path: z.string(), content: z.string() }),
  getPermissionKey: () => undefined,
  execute: async ({ path, content }, ctx) => {
    peak = Math.max(peak, ++running);
    // gives up after ~3s, so agents run one by one fail the test instead of hanging
    for (let i = 0; i < 300 && peak < expected; i++) await Bun.sleep(10);
    running--;
    writeFileSync(join(ctx.permissions.projectRoot, path), content);
    return "ok";
  },
};

// system prompts the children were given
const childPrompts: string[] = [];

// child model: each sub-agent writes the file its prompt names, then reports
const childModel: CompleteStreamFunc = async (messages) => {
  childPrompts.push(String(messages[0]?.content));
  const prompt = messages.find((m) => m.type === "user")?.content ?? "";
  const [path, content] = prompt.split(" ");
  const done = messages.some((m: AgentMessage) => m.type === "tool");
  return done
    ? reply(`wrote ${path}`)
    : callTool("slow_write", { path, content });
};

function callSubagents(prompts: string[]): ProviderResponse {
  return {
    message: {
      type: "assistant",
      content: null,
      toolCalls: prompts.map((prompt, i) => ({
        toolCallId: `call_${i}`,
        name: "subagent",
        arguments: JSON.stringify({ prompt }),
      })),
    },
    finishReason: "tool_calls",
    stats: reply("").stats,
  };
}

async function runParent(root: string, prompts: string[]) {
  const tools = createRegistry([
    createSubagentTool({
      complete: childModel,
      config: testConfig,
      tools: createRegistry([slowWrite]),
      systemPrompt,
      worktree: true,
    }),
  ]);
  const ctx = makeCtx({
    permissions: {
      allowList: [],
      projectRoot: root,
      sandbox: false,
      network: false,
    },
  });
  expected = prompts.length;
  peak = 0;
  const out = await runLoop({
    userMessage: { type: "user", content: "go" },
    systemPrompt,
    complete: scripted([callSubagents(prompts), reply("done")]),
    config: testConfig,
    ctx,
    tools,
  });
  const results = out.messages
    .filter((m) => m.type === "tool")
    .map((m) => JSON.parse(m.content ?? ""));
  return { results };
}

const worktreeCount = (root: string) =>
  sh(["git", "worktree", "list"], root).trim().split("\n").length;

describe("sub-agents in worktrees", () => {
  test("absolute project paths use the copy without asking; outside and secrets still ask", async () => {
    const root = repo();
    const outside = join(repo(), "f.txt");
    const calls = [
      ["read_file", { path: join(root, "f.txt") }],
      ["write_file", { path: join(root, "new.txt"), content: "new" }],
      ["read_file", { path: join(root, ".env") }],
      ["read_file", { path: outside }],
      ["read_file", { path: `${root}-other/f.txt` }],
    ] as const;
    let step = 0;
    let landedEarly = true;
    let contents = "";
    const child: CompleteStreamFunc = async (messages) => {
      if (step === 1) contents = String(messages.at(-1)?.content);
      if (step === 2) landedEarly = existsSync(join(root, "new.txt"));
      const next = calls[step++];
      return next ? callTool(next[0], next[1]) : reply("done");
    };
    const asked: string[] = [];
    const tool = createSubagentTool({
      complete: child,
      config: { ...testConfig, maxIterations: 10 },
      tools: createRegistry([fileRead, fileWrite]),
      systemPrompt,
      worktree: true,
    });
    await tool.execute(
      { prompt: "go" },
      makeCtx({
        permissions: {
          allowList: [],
          projectRoot: root,
          sandbox: false,
          network: false,
        },
        asker: async (key) => {
          asked.push(key.value);
          return "deny";
        },
      }),
    );
    expect(contents).toContain("a\\nb\\nc");
    expect(asked).toHaveLength(3);
    expect(asked[0]).toEndWith("/.env");
    expect(asked.slice(1)).toEqual([outside, `${root}-other/f.txt`]);
    expect(landedEarly).toBe(false); // written to the copy, merged at the end
    expect(readFileSync(join(root, "new.txt"), "utf-8")).toBe("new");
  });

  test("the child's prompt names its worktree, not the user's folder", async () => {
    const root = repo();
    childPrompts.length = 0;
    const prompt = (dir: string) => ({
      type: "system" as const,
      content: `rules\n- Working directory: ${dir}\n`,
    });
    const tools = createRegistry([
      createSubagentTool({
        complete: childModel,
        config: testConfig,
        tools: createRegistry([slowWrite]),
        systemPrompt: prompt(root),
        worktree: true,
      }),
    ]);
    await runLoop({
      userMessage: { type: "user", content: "go" },
      systemPrompt,
      complete: scripted([callSubagents(["a.txt A"]), reply("done")]),
      config: testConfig,
      ctx: makeCtx({
        permissions: {
          allowList: [],
          projectRoot: root,
          sandbox: false,
          network: false,
        },
      }),
      tools,
    });
    expect(childPrompts[0]).toContain("Working directory: ");
    expect(childPrompts[0]).not.toContain(`Working directory: ${root}\n`);
    expect(childPrompts[0]).toMatch(/Working directory: .*jig-wt-agent-/);
    // paths into the user's folder are mapped to the copy
    expect(childPrompts[0]).toContain(
      `under ${root} are the same files in your copy`,
    );
  });

  test("changes land in the user's folder and the worktree is removed", async () => {
    const root = repo();
    const { results } = await runParent(root, ["a.txt A"]);
    expect(readFileSync(join(root, "a.txt"), "utf-8")).toBe("A");
    expect(results[0].changes).toEqual({ applied: ["a.txt"], conflicts: [] });
    expect(worktreeCount(root)).toBe(1); // only the user's folder
  });

  test("several in one turn run at the same time", async () => {
    const root = repo();
    await runParent(root, ["a.txt A", "b.txt B", "c.txt C"]);
    for (const [file, text] of [
      ["a.txt", "A"],
      ["b.txt", "B"],
      ["c.txt", "C"],
    ])
      expect(readFileSync(join(root, file!), "utf-8")).toBe(text!);
    expect(peak).toBe(3);
  });

  test("a clash comes back as a conflict and the worktree is kept", async () => {
    const root = repo();
    // two agents change the same line of f.txt
    const { results } = await runParent(root, ["f.txt X", "f.txt Y"]);
    const clashed = results.find((r) => r.changes.conflicts.length > 0);
    expect(clashed.changes.conflicts).toEqual(["f.txt"]);
    expect(existsSync(clashed.worktree)).toBe(true);
    expect(readFileSync(join(root, "f.txt"), "utf-8")).toContain("<<<<<<<");
  });
});
