import { compact } from "../context/compact";
import type { AgentMessage } from "../provider";
import type { CompleteStreamFunc, Statistics } from "../provider/types";
import type { Compaction, LoopConfig, LoopState } from "./types";

function buildMsgView(
  summary: AgentMessage,
  summarizedUpTo: number,
  messages: AgentMessage[],
): AgentMessage[] {
  return [summary, ...messages.slice(summarizedUpTo + 1)];
}

export function estimateTokens(messages: AgentMessage[]): number {
  let chars = 0;
  for (const message of messages) chars += message.content?.length ?? 0;
  return chars / 4;
}

// replaces older messages with a summary; undefined when there is nothing to summarize
export async function compactState(
  state: LoopState,
  config: LoopConfig,
  complete: CompleteStreamFunc,
  signal: AbortSignal,
): Promise<
  { state: LoopState; compaction: Compaction; stats: Statistics } | undefined
> {
  const result = await compact(
    state.summary,
    state.summarizedUpTo,
    state.messages,
    signal,
    config.compactionModel,
    config.transcriptCapChars,
    complete,
  );
  if (!result) return undefined;
  const [summary, summarizedUpTo, stats] = result;
  const view = buildMsgView(summary, summarizedUpTo, state.messages);
  const freed = estimateTokens(state.view) - estimateTokens(view);
  const tokensAfter = Math.max(0, Math.round(state.lastPromptTokens - freed));
  return {
    state: {
      messages: state.messages,
      view,
      summary,
      summarizedUpTo,
      lastPromptTokens: tokensAfter,
    },
    compaction: {
      messages: summarizedUpTo - state.summarizedUpTo,
      tokensBefore: state.lastPromptTokens,
      tokensAfter,
    },
    stats,
  };
}
