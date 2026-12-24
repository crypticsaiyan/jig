import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { runLoop } from "../src/loop/loop";
import type { ProviderResponse, ToolCall } from "../src/provider/types";
import { createRegistry } from "../src/tool";
import type { Tool } from "../src/tool/types";
import { makeCtx, reply, scripted, systemPrompt, testConfig } from "./helpers";

// one model turn asking for several tools at once
function callMany(calls: { name: string; args: object }[]): ProviderResponse {
  const toolCalls: ToolCall[] = calls.map((c, i) => ({
    toolCallId: `call_${i}`,
    name: c.name,
    arguments: JSON.stringify(c.args),
  }));
  return {
    message: { type: "assistant", content: null, toolCalls },
    finishReason: "tool_calls",
    stats: reply("").stats,
  };
}

// shared "file" the fake tools read and write
let state = "empty";
let running = 0;
let peak = 0; // most calls running at once

function slowTool(
  name: string,
  readOnly: boolean,
  act: (text: string) => string,
) {
  const tool: Tool<{ text: z.ZodString }, string> = {
    name,
    description: name,
    parameters: z.object({ text: z.string() }),
    ...(readOnly && { readOnly: true }),
    getPermissionKey: () => undefined,
    execute: async ({ text }) => {
      peak = Math.max(peak, ++running);
      await Bun.sleep(100);
      running--;
      return act(text);
    },
  };
  return tool;
}

const read = slowTool("read", true, (text) => `${text}:${state}`);
const write = slowTool("write", false, (text) => {
  state = text;
  return "written";
});

async function run(calls: { name: string; args: object }[], parallel = true) {
  state = "empty";
  peak = 0;
  const out = await runLoop({
    userMessage: { type: "user", content: "go" },
    systemPrompt,
    complete: scripted([callMany(calls), reply("done")]),
    config: testConfig,
    ctx: makeCtx(),
    tools: createRegistry([read, write], { parallel }),
  });
  const results = out.messages
    .filter((m) => m.type === "tool")
    .map((m) => JSON.parse(m.content ?? "") as string);
  return { results };
}

describe("parallel tool calls", () => {
  test("read-only calls run at the same time, results in call order", async () => {
    const { results } = await run([
      { name: "read", args: { text: "a" } },
      { name: "read", args: { text: "b" } },
      { name: "read", args: { text: "c" } },
    ]);
    expect(results).toEqual(["a:empty", "b:empty", "c:empty"]);
    expect(peak).toBe(3);
  });

  test("--sequential runs read-only calls one at a time", async () => {
    await run(
      [
        { name: "read", args: { text: "a" } },
        { name: "read", args: { text: "b" } },
      ],
      false,
    );
    expect(peak).toBe(1);
  });

  test("writing calls never overlap", async () => {
    await run([
      { name: "write", args: { text: "1" } },
      { name: "write", args: { text: "2" } },
      { name: "write", args: { text: "3" } },
    ]);
    expect(peak).toBe(1);
  });

  test("a read after a write sees the write", async () => {
    const { results } = await run([
      { name: "read", args: { text: "before" } },
      { name: "write", args: { text: "new" } },
      { name: "read", args: { text: "after" } },
    ]);
    expect(results).toEqual(["before:empty", "written", "after:new"]);
  });
});
