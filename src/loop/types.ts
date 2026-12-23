import type { AgentMessage } from "../provider";
import type {
  CompleteStreamFunc,
  SystemMessage,
  ToolCall,
} from "../provider/types";
import type { Asker, PermSession } from "../permission/types";
import type { Registry } from "../tool/types";

// dependency injecting interfaces for loop

// loop config
export interface LoopConfig {
  maxIterations: number;
  maxTokens: number;
  contextWindow: number; // depends on the model (TODO: model mapping)
  pruneRatio: number; // limit after which prune fires
  maxPruneAllowanceRatio: number; // max ctx allowed (latest max not pruned)
  pruneMinGainRatio: number; // apply a prune only if it frees this share of the prompt
  compactionRatio: number; // limit after which compaction fires
  compactionModel: string;
  reviewModel: string; // checks risky actions in auto mode
  loopModel: string;
  transcriptCapChars: number;
}

// tokens and dollars spent this turn; one object shared by the parent and its sub-agents
export type TokenBudget = {
  used: number; // total tokens, checked against max
  max: number;
  costUsd: number; // as billed, cache discounts included
  promptTokens: number;
  cachedTokens: number; // prompt tokens read from the provider's cache
  cacheWriteTokens: number;
};

// per-turn runtime state, shared by the loop, its tools and sub-agent loops
export type RunContext = {
  permissions: PermSession;
  asker: Asker;
  signal: AbortSignal;
  maxOutputChars: number;
  budget: TokenBudget;
  depth: number;
  events?: LoopEvents;
  callId?: string; // the tool call being run
  parentId?: string | undefined; // the sub-agent call this run belongs to
};

// loop input format
export interface LoopInput {
  userMessage: AgentMessage; // new user query
  systemPrompt: SystemMessage; // built at runtime, kept out of config and state
  complete: CompleteStreamFunc;
  config: LoopConfig;
  ctx: RunContext;
  state?: LoopState | undefined;
  tools: Registry;
  // after each step whose tool results are in: the history is valid to save here
  onStep?: (state: LoopState) => Promise<void>;
}

export type StopReason =
  | "stop"
  | "max_iterations"
  | "error"
  | "length"
  | "content_filter"
  | "interrupted"
  | "max_tokens";

// loop output format
export interface LoopOutput {
  messages: AgentMessage[];
  stopReason: StopReason;
  iterations: number;
  lastPromptTokens: number;
  tokensUsed: number;
  lastMessageView: AgentMessage[];
  state: LoopState;
}

export interface LoopEvents {
  onText?: (chunk: string) => void;
  onReasoning?: (chunk: string) => void;
  // parentId: the sub-agent call that made this call, if any
  onToolStart?: (call: ToolCall, depth: number, parentId?: string) => void;
  onToolResult?: (
    call: ToolCall,
    result: string,
    depth: number,
    parentId?: string,
  ) => void;
  onCompactStart?: (tokensBefore: number) => void;
  // undefined: there was nothing to summarize
  onCompactEnd?: (compaction?: Compaction) => void;
}

export type Compaction = {
  messages: number; // newly summarized
  tokensBefore: number;
  tokensAfter: number; // estimate: the next model call has the real count
};

export interface LoopState {
  messages: AgentMessage[]; // raw history, no system prompt
  view: AgentMessage[];
  summary: AgentMessage;
  summarizedUpTo: number;
  lastPromptTokens: number;
}
