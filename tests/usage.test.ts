import { expect, test } from "bun:test";
import { contextUsage } from "../src/context/usage";
import type { AgentMessage } from "../src/provider";
import { fillPixels } from "../src/ui/Mascot";

const spec = (name: string) => ({ name, description: "d", parameters: {} });
const prompt = `intro
# SKILLS:
a: b
# WORKING RULES:
rules
# PROJECT INSTRUCTIONS (AGENTS.md):
use tabs
# ENVIRONMENT:
linux`;

test("splits the measured total by source, largest first", () => {
  const view: AgentMessage[] = [
    { type: "user", content: "[SUMMARIZED]\nold work" },
    { type: "user", content: "hi" },
    {
      type: "assistant",
      content: null,
      toolCalls: [{ toolCallId: "1", name: "bash", arguments: "{}" }],
    },
    { type: "tool", toolCallId: "1", content: "x".repeat(4000) },
  ];
  const usage = contextUsage(
    prompt,
    [spec("bash"), spec("mcp__github__issues"), spec("mcp__github__prs")],
    {
      messages: view,
      view,
      summary: view[0]!,
      summarizedUpTo: 0,
      lastPromptTokens: 50_000,
    },
    200_000,
  );
  expect(usage.parts[0]).toMatchObject({ source: "result", name: "bash" });
  expect(usage.parts.map((part) => part.source).sort()).toEqual(
    // prettier-ignore
    ["agents", "assistant", "mcp", "result", "skills", "summary", "system", "tools", "user"],
  );
  expect(usage.parts.find((p) => p.source === "mcp")).toMatchObject({
    name: "github",
    count: 2,
  });
  const sum = usage.parts.reduce((total, part) => total + part.tokens, 0);
  expect(Math.abs(sum - 50_000)).toBeLessThan(10);
  expect(usage.measured).toBe(true);
});

test("a new session is estimated from the prompt and tools", () => {
  const usage = contextUsage(prompt, [spec("bash")], undefined, 200_000);
  expect(usage.measured).toBe(false);
  expect(usage.used).toBeGreaterThan(0);
});

test("the jay fills from the feet up and never overflows", () => {
  const sprite = [".#", "##", "##"];
  const red = { color: "red", share: 0.4 };
  const tiny = { color: "blue", share: 0.001 };
  expect(fillPixels(sprite, [tiny, red], "empty")).toEqual([
    [undefined, "empty"],
    ["red", "empty"],
    ["blue", "red"],
  ]);
  expect(fillPixels(["+#"], [], "a", (c) => c + "!")).toEqual([["a!", "a"]]);
  const full = fillPixels(sprite, [tiny, { ...red, share: 1 }], "empty");
  expect(full.flat().filter((c) => c === "red")).toHaveLength(4);
  expect(full.flat()).not.toContain("empty");
});
