// bugs found by QA that fit no other file

import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runLoop } from "../src/loop/loop";
import { loadServers } from "../src/mcp/config";
import { isDestructive } from "../src/permission/command";
import { createRegistry } from "../src/tool";
import { showHidden } from "../src/ui/summarize";
import { htmlToText } from "../src/web/html";
import {
  callTool,
  makeCtx,
  scripted,
  systemPrompt,
  testConfig,
} from "./helpers";

test("mcp server names can't leave their folder", () => {
  const file = join(mkdtempSync(join(tmpdir(), "jig-names-")), "mcp.json");
  const names = [
    "../../../.ssh",
    "..",
    "a/b",
    ".hidden",
    "ok-1",
    "My server.2",
  ];
  writeFileSync(
    file,
    JSON.stringify({
      mcpServers: Object.fromEntries(names.map((n) => [n, { command: "x" }])),
    }),
  );
  const { servers, notes } = loadServers("/missing", file);
  expect(servers.map((s) => s.name)).toEqual(["ok-1", "My server.2"]);
  expect(notes).toHaveLength(4);
});

test("approvals show hidden characters", () => {
  expect(showHidden("ls\x1b[8m; evil\x1b[28m\b\r\u202e")).toBe(
    "ls\\u001b[8m; evil\\u001b[28m\\u0008\\u000d\\u202e",
  );
  expect(showHidden("echo 'né 日本'\n\tls")).toBe("echo 'né 日本'\n\tls");
});

test("destructive commands are caught however they are written", () => {
  for (const command of [
    "rm -rf x",
    "rm -r -f x",
    "rm x -f -R",
    "rm --recursive --force x",
    "git push origin +main",
    "git push origin 'a' \"+HEAD:main\"",
    "find . -name '*.ts' -delete",
    "find . -exec rm {} +",
  ])
    expect([command, isDestructive(command)]).toEqual([command, true]);
  for (const command of [
    "rm x.txt",
    "rm -r dist",
    "rm a; ls -rf",
    "git push origin main",
    "git push origin main && echo 1 +2",
    "find . -name delete",
  ])
    expect([command, isDestructive(command)]).toEqual([command, false]);
});

test("a cut-off tool call isn't kept in the history", async () => {
  for (const finishReason of ["length", "stop"] as const) {
    const out = await runLoop({
      userMessage: { type: "user", content: "go" },
      systemPrompt,
      complete: scripted([{ ...callTool("bash", {}), finishReason }]),
      config: testConfig,
      ctx: makeCtx(),
      tools: createRegistry([]),
    });
    const last = out.lastMessageView.at(-1)!;
    expect(last.type === "assistant" && last.toolCalls).toBeUndefined();
    expect(last.content).toContain("ended before");
  }
});

test("a page of unclosed tags is read quickly", () => {
  const start = performance.now();
  for (const tag of ["<script ", "<script>", "<!--", "<a ", "<br ", "<li "])
    htmlToText(tag.repeat(200_000));
  expect(performance.now() - start).toBeLessThan(5000); // minutes before the fix
  expect(
    htmlToText("a<!-- <script> -->b<SCRIPT x>no</script>c<script>d<p>e</p>"),
  ).toBe("abcde");
});

test("a limit that isn't a number is refused", () => {
  for (const [flag, value] of [
    ["--max-iterations", "abc"],
    ["--max-tokens", "0"],
    ["--max-tokens", ""],
  ]) {
    const { exitCode, stderr } = Bun.spawnSync(
      [
        "bun",
        join(import.meta.dir, "../src/index.tsx"),
        flag!,
        value!,
        "-p",
        "x",
      ],
      { env: { ...process.env, OPENROUTER_API_KEY: "test" } },
    );
    expect(exitCode).toBe(1);
    expect(stderr.toString()).toContain(`${flag} needs a whole number`);
  }
});

test("--json never answers with an earlier turn's text", async () => {
  const { runHeadless } = await import("../src/headless");
  const { createSession, sessionPath } = await import("../src/session/store");
  const messages = [{ type: "assistant" as const, content: "OLD" }];
  const id = `qa-${process.pid}`;
  const printed: string[] = [];
  const log = console.log;
  console.log = (text: string) => printed.push(text);
  try {
    await runHeadless({
      prompt: "new",
      session: {
        ...createSession("t"),
        id,
        state: {
          messages,
          view: messages,
          summary: { type: "assistant", content: "" },
          summarizedUpTo: -1,
          lastPromptTokens: 0,
        },
      },
      deps: {
        complete: async () => ({
          ...callTool("x", {}),
          message: { type: "assistant", content: null },
          finishReason: "stop",
        }),
        systemPrompt,
        config: testConfig,
        tools: createRegistry([]),
        permissions: makeCtx().permissions,
      },
      allowAll: false,
      json: true,
    });
  } finally {
    console.log = log;
    rmSync(sessionPath({ id }), { force: true });
  }
  expect(JSON.parse(printed[0]!).result).toBe("");
});
