// ToolCall[] => run() => ToolMessage[]

import type { ToolCall, ToolMessage } from "../provider";
import type { Registry } from "../tool/types";
import type { RunContext } from "./types";

// [read, read, write, read] -> [[read, read], [write], [read]]
function batches(toolCalls: ToolCall[], registry: Registry): ToolCall[][] {
  const result: ToolCall[][] = [];
  for (const call of toolCalls) {
    const last = result.at(-1);
    const group = registry.parallelGroup(call.name);
    if (group && last && registry.parallelGroup(last[0]!.name) === group)
      last.push(call);
    else result.push([call]);
  }
  return result;
}

async function runOne(
  toolCall: ToolCall,
  ctx: RunContext,
  registry: Registry,
): Promise<ToolMessage> {
  if (ctx.signal.aborted) {
    return {
      type: "tool",
      toolCallId: toolCall.toolCallId,
      content: "Error: cancelled by user",
    };
  }
  const events = ctx.events;
  if (events?.onToolStart)
    events.onToolStart(toolCall, ctx.depth, ctx.parentId);
  const content = await registry.run(toolCall.name, toolCall.arguments, {
    ...ctx,
    callId: toolCall.toolCallId,
  });
  if (events?.onToolResult)
    events.onToolResult(toolCall, content, ctx.depth, ctx.parentId);
  return { type: "tool", toolCallId: toolCall.toolCallId, content };
}

export async function dispatchTool(
  toolCalls: ToolCall[],
  ctx: RunContext,
  registry: Registry,
): Promise<ToolMessage[]> {
  const toolResponse: Array<ToolMessage> = [];
  for (const batch of batches(toolCalls, registry)) {
    // Promise.all keeps the call order, so results stay next to their calls
    const results = await Promise.all(
      batch.map((call) => runOne(call, ctx, registry)),
    );
    toolResponse.push(...results);
  }
  return toolResponse;
}
