export type Item =
  | { id: number; kind: "banner" }
  | { id: number; kind: "user" | "assistant" | "error" | "info"; text: string }
  | {
      id: number;
      kind: "tool";
      name: string;
      summary: string;
      ok: boolean;
      depth: number;
    };
