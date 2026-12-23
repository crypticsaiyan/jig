import type { Compaction } from "../loop/types";
import type { ContextLimits } from "./ContextWindow";
import type { ToolResult } from "./summarize";

export type Item =
  | { id: number; kind: "banner"; directory: string; title: string }
  | { id: number; kind: "user" | "assistant" | "error" | "info"; text: string }
  | {
      id: number;
      kind: "compaction";
      done: Compaction;
      window: number;
      limits: ContextLimits;
    }
  | (ToolResult & {
      id: number;
      kind: "tool";
      name: string;
      summary: string;
      depth: number;
      callId?: string;
    });
