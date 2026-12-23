import { describe, expect, test } from "bun:test";
import { compactState } from "../src/loop/compaction";
import { runLoop } from "../src/loop/loop";
import type { LoopInput, LoopState } from "../src/loop/types";
import type {
  AgentMessage,
  CompleteStreamFunc,
  ToolCall,
} from "../src/provider/types";
import { createRegistry } from "../src/tool";
import type { Tool } from "../src/tool/types";
import { z } from "zod";
import { withRetry } from "../src/provider/retry";
import { StreamStalledError } from "../src/provider/stall";
import {
  callTool,
  echoTool,
  guardedTool,
  makeCtx,
  reply,
  scripted,
  systemPrompt,
  testConfig,
} from "./helpers";

function input(overrides: Partial<LoopInput>): LoopInput {
  return {
    userMessage: { type: "user", content: "go" },
    systemPrompt,
    complete: scripted([reply("done")]),
    config: testConfig,
    ctx: makeCtx(),
    tools: createRegistry([echoTool, guardedTool]),
    ...overrides,
  };
}

describe("runLoop", () => {
  test("stops on a plain reply", async () => {
    const out = await runLoop(input({ complete: scripted([reply("hi")]) }));
    expect(out.stopReason).toBe("stop");
    expect(out.iterations).toBe(0);
    expect(out.messages.at(-1)).toEqual({ type: "assistant", content: "hi" });
  });

  test("runs a tool and feeds the result back", async () => {
    const out = await runLoop(
      input({
        complete: scripted([callTool("echo", { text: "ping" }), reply("ok")]),
      }),
    );
    expect(out.stopReason).toBe("stop");
    expect(out.iterations).toBe(1);
    const toolMsg = out.messages.find((m) => m.type === "tool");
    expect(toolMsg).toEqual({
      type: "tool",
      toolCallId: "call_echo",
      content: JSON.stringify({ echo: "ping" }),
    });
  });

  test("the backup sees completed tool results without running tools again", async () => {
    let executions = 0;
    let failedInput: AgentMessage[] = [];
    const counted: typeof echoTool = {
      ...echoTool,
      execute: async ({ text }) => ({ echo: text, count: ++executions }),
    };
    const registry = createRegistry([counted]);
    const complete: CompleteStreamFunc = async (
      messages,
      tools,
      _signal,
      model,
    ) => {
      if (model === "backup") {
        expect(messages).toBe(failedInput);
        expect(tools).toBe(registry.specs);
        expect(messages.at(-1)).toMatchObject({
          type: "tool",
          content: JSON.stringify({ echo: "first", count: 1 }),
        });
        return reply("finished");
      }
      if (!executions) return callTool("echo", { text: "first" });
      failedInput = messages;
      throw new StreamStalledError(1000);
    };
    const out = await runLoop(
      input({
        complete: withRetry(complete, 0, undefined, {
          primary: testConfig.loopModel,
          model: "backup",
        }),
        tools: registry,
      }),
    );
    expect(out.stopReason).toBe("stop");
    expect(out.messages.at(-1)).toMatchObject({ content: "finished" });
    expect(executions).toBe(1);
  });

  test("malformed JSON reaches the model and only its corrected call runs", async () => {
    let executions = 0;
    const malformed = callTool("echo", { text: "ping" });
    malformed.message.toolCalls![0]!.arguments = '{"text":"ping"';
    const corrected = callTool("echo", { text: "ping" });
    corrected.message.toolCalls![0]!.toolCallId = "call_corrected";
    const complete: CompleteStreamFunc = async (messages) => {
      const last = messages.at(-1);
      if (last?.type === "user") return malformed;
      if (last?.type === "tool" && last.toolCallId === "call_echo") {
        expect(executions).toBe(0);
        expect(last.content).toContain("malformed JSON arguments");
        return corrected;
      }
      expect(last).toMatchObject({
        type: "tool",
        toolCallId: "call_corrected",
        content: '{"echo":"ping"}',
      });
      return reply("corrected");
    };
    const counted: typeof echoTool = {
      ...echoTool,
      execute: async ({ text }) => {
        executions++;
        return { echo: text };
      },
    };
    const out = await runLoop(
      input({ complete, tools: createRegistry([counted]) }),
    );
    expect(out.stopReason).toBe("stop");
    expect(executions).toBe(1);
  });

  test("repeated malformed calls stop at the iteration limit", async () => {
    const maxIterations = 2;
    const malformed = callTool("echo", { text: "ping" });
    malformed.message.toolCalls![0]!.arguments = '{"text":"ping"';
    const complete = scripted([malformed, malformed]);
    const out = await runLoop(
      input({ complete, config: { ...testConfig, maxIterations } }),
    );
    expect(out.stopReason).toBe("max_iterations");
    expect(complete.calls).toBe(maxIterations);
  });

  test("unknown tool becomes an error result, not a crash", async () => {
    const out = await runLoop(
      input({ complete: scripted([callTool("nope", {}), reply("sorry")]) }),
    );
    expect(out.stopReason).toBe("stop");
    const toolMsg = out.messages.find((m) => m.type === "tool");
    expect(toolMsg?.content).toBe('Error: unknown tool "nope"');
  });

  test("denied permission reaches the model as a tool result", async () => {
    const out = await runLoop(
      input({
        complete: scripted([
          callTool("guarded", { command: "rm -rf x" }),
          reply("could not"),
        ]),
        ctx: makeCtx({ asker: async () => "deny" }),
      }),
    );
    expect(out.stopReason).toBe("stop");
    const toolMsg = out.messages.find((m) => m.type === "tool");
    expect(toolMsg?.content).toStartWith("Not allowed to run tool: guarded");
  });

  test("stops at maxIterations", async () => {
    const forever = Array.from({ length: 10 }, () =>
      callTool("echo", { text: "again" }),
    );
    const out = await runLoop(input({ complete: scripted(forever) }));
    expect(out.stopReason).toBe("max_iterations");
    expect(out.iterations).toBe(testConfig.maxIterations);
  });

  test("stops when the token budget runs out", async () => {
    const ctx = makeCtx();
    const out = await runLoop(
      input({
        complete: scripted([
          callTool("echo", { text: "big" }, testConfig.maxTokens + 1),
          reply("never reached"),
        ]),
        ctx,
      }),
    );
    expect(out.stopReason).toBe("max_tokens");
    expect(ctx.budget.used).toBe(testConfig.maxTokens + 1);
  });

  test("abort during a tool ends as interrupted with the note", async () => {
    const controller = new AbortController();
    const aborting: Tool<{}, string> = {
      name: "abort",
      description: "simulates ctrl-c mid-tool",
      parameters: z.object({}),
      getPermissionKey: () => undefined,
      execute: async () => {
        controller.abort();
        return "partial";
      },
    };
    const out = await runLoop(
      input({
        complete: scripted([callTool("abort", {}), reply("never reached")]),
        ctx: makeCtx({ signal: controller.signal }),
        tools: createRegistry([aborting]),
      }),
    );
    expect(out.stopReason).toBe("interrupted");
    expect(out.messages.at(-1)).toEqual({
      type: "user",
      content: "[Request interrupted by user]",
    });
  });

  test("tool events fire at depth 0", async () => {
    const events: string[] = [];
    await runLoop(
      input({
        complete: scripted([callTool("echo", { text: "x" }), reply("ok")]),
        ctx: makeCtx({
          events: {
            onToolStart: (call: ToolCall, depth) =>
              events.push(`start ${call.name} ${depth}`),
            onToolResult: (call: ToolCall, _result, depth) =>
              events.push(`result ${call.name} ${depth}`),
          },
        }),
      }),
    );
    expect(events).toEqual(["start echo 0", "result echo 0"]);
  });

  test("compaction reports what it summarized and freed", async () => {
    const log: unknown[] = [];
    const old: AgentMessage[] = [
      { type: "user", content: "x".repeat(3200) },
      { type: "assistant", content: "ok" },
    ];
    await runLoop(
      input({
        complete: scripted([reply("short summary"), reply("done")]),
        config: { ...testConfig, contextWindow: 1000, pruneRatio: 2 },
        state: {
          messages: old,
          view: old,
          summary: { type: "assistant", content: "" },
          summarizedUpTo: -1,
          lastPromptTokens: 950,
        },
        ctx: makeCtx({
          events: {
            onCompactStart: () => log.push("start"),
            onCompactEnd: (compaction) => log.push(compaction),
          },
        }),
      }),
    );
    expect(log).toEqual([
      "start",
      { messages: 1, tokensBefore: 950, tokensAfter: 157 },
    ]);
  });

  test("compactState keeps the last reply and has nothing left to do after", async () => {
    const messages: AgentMessage[] = [
      { type: "user", content: "x".repeat(4000) },
      { type: "assistant", content: "answer" },
    ];
    const before: LoopState = {
      messages,
      view: messages,
      summary: { type: "assistant", content: "" },
      summarizedUpTo: -1,
      lastPromptTokens: 1200,
    };
    const { signal } = new AbortController();
    const complete = scripted([reply("short")]);
    const out = await compactState(before, testConfig, complete, signal);
    expect(out!.state.messages).toEqual(messages);
    expect(out!.state.view).toEqual([
      { type: "user", content: "[SUMMARIZED]\nshort" },
      { type: "assistant", content: "answer" },
    ]);
    expect(out!.state.lastPromptTokens).toBeLessThan(300);
    expect(
      await compactState(out!.state, testConfig, complete, signal),
    ).toBeUndefined();
  });

  test("keeps prior state and appends the new turn", async () => {
    const first = await runLoop(input({ complete: scripted([reply("one")]) }));
    const second = await runLoop(
      input({
        userMessage: { type: "user", content: "again" },
        state: first.state,
        complete: scripted([reply("two")]),
      }),
    );
    expect(second.messages.map((m) => m.content)).toEqual([
      "go",
      "one",
      "again",
      "two",
    ]);
  });
});

describe("prune gate", () => {
  // records what each model call was sent, then replies from the script
  function recording(responses: ReturnType<typeof reply>[]) {
    const sent: AgentMessage[][] = [];
    const inner = scripted(responses);
    const fn: CompleteStreamFunc = (messages, ...rest) => {
      sent.push(messages);
      return inner(messages, ...rest);
    };
    return { fn, sent };
  }

  // a tiny window, so prune triggers from the second call (prompt 10 >= 20 * 0.5)
  async function run(pruneMinGainRatio: number) {
    const long = "x".repeat(400); // ~100 tokens of tool output
    const model = recording([
      callTool("echo", { text: long }),
      callTool("echo", { text: long }),
      reply("done"),
    ]);
    await runLoop(
      input({
        complete: model.fn,
        config: { ...testConfig, contextWindow: 20, pruneMinGainRatio },
      }),
    );
    return JSON.stringify(model.sent.at(-1));
  }

  test("a big prune is applied", async () => {
    expect(await run(0.2)).toContain("[Tool output pruned");
  });

  test("a prune that frees too little is skipped, keeping the cached prompt", async () => {
    expect(await run(1000)).not.toContain("[Tool output pruned");
  });
});

describe("step saves", () => {
  test("each step's state is complete and resumes after a crash", async () => {
    const saved: LoopState[] = [];
    const crash = new Error("crash");
    // dies after the first step, like jig being killed mid-turn
    const first = runLoop(
      input({
        complete: scripted([
          callTool("echo", { text: "a" }),
          callTool("echo", { text: "b" }),
          reply("done"),
        ]),
        onStep: async (state) => {
          saved.push(structuredClone(state));
          throw crash;
        },
      }),
    );
    await expect(first).rejects.toBe(crash);

    const state = saved[0]!;
    // every tool call has its result, so the history is valid to send
    expect(state.messages.at(-1)?.type).toBe("tool");
    expect(state.view.at(-1)?.type).toBe("tool");

    const resumed = await runLoop(
      input({
        userMessage: { type: "user", content: "continue" },
        state,
        complete: scripted([reply("done")]),
      }),
    );
    expect(resumed.stopReason).toBe("stop");
    expect(resumed.messages.length).toBe(state.messages.length + 2);
  });
});
