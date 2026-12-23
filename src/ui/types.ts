import type { ToolResult } from "./summarize";

export type Item =
  | { id: number; kind: "banner"; directory: string; title: string }
  | { id: number; kind: "user" | "assistant" | "error" | "info"; text: string }
  | (ToolResult & {
      id: number;
      kind: "tool";
      name: string;
      summary: string;
      depth: number;
      callId?: string;
    });
