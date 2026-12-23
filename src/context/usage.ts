import type { LoopState } from "../loop/types";
import type { ToolSpec } from "../provider";

export type ContextPart = {
  source:
    | "system"
    | "agents"
    | "skills"
    | "tools"
    | "mcp"
    | "summary"
    | "user"
    | "assistant"
    | "result";
  name?: string; // tool, or mcp server
  count?: number; // messages or tools
  tokens: number;
};

export type ContextUsage = {
  parts: ContextPart[]; // largest first
  used: number;
  window: number;
  measured: boolean; // used comes from the provider; the split is always an estimate
};

// text between two headings of the system prompt
function section(prompt: string, start: string, end: string): string {
  const from = prompt.indexOf(start);
  const to = prompt.lastIndexOf(end); // AGENTS.md may contain the same heading
  return from === -1 || to < from ? "" : prompt.slice(from, to);
}

export function contextUsage(
  systemPrompt: string,
  specs: ToolSpec[],
  state: LoopState | undefined,
  window: number,
): ContextUsage {
  const parts = new Map<string, ContextPart>();
  const add = (
    source: ContextPart["source"],
    chars: number,
    name?: string,
    count = 1,
  ) => {
    if (!chars) return;
    const key = `${source}:${name ?? ""}`;
    const part = parts.get(key) ?? {
      source,
      ...(name && { name }),
      count: 0,
      tokens: 0,
    };
    part.count! += count;
    part.tokens += chars / 4;
    parts.set(key, part);
  };

  const agents = section(
    systemPrompt,
    "# PROJECT INSTRUCTIONS (AGENTS.md):",
    "# ENVIRONMENT:",
  );
  const skills = section(
    agents ? systemPrompt.replace(agents, () => "") : systemPrompt,
    "# SKILLS:",
    "# WORKING RULES:",
  );
  add("system", systemPrompt.length - agents.length - skills.length);
  add("agents", agents.length);
  add("skills", skills.length);

  for (const spec of specs) {
    const server = /^mcp__(.+?)__/.exec(spec.name)?.[1];
    add(server ? "mcp" : "tools", JSON.stringify(spec).length, server);
  }

  const toolNames = new Map<string, string>();
  for (const message of state?.view ?? []) {
    const size = message.content?.length ?? 0;
    if (message.type === "assistant") {
      let calls = 0;
      for (const call of message.toolCalls ?? []) {
        toolNames.set(call.toolCallId, call.name);
        calls += call.name.length + call.arguments.length;
      }
      add("assistant", size + calls);
    } else if (message.type === "tool") {
      add("result", size, toolNames.get(message.toolCallId) ?? "unknown");
    } else if (message.content.startsWith("[SUMMARIZED]\n")) {
      add("summary", size);
    } else add("user", size);
  }

  // stretch the estimates to add up to the provider's count
  const list = [...parts.values()];
  const estimate = list.reduce((sum, part) => sum + part.tokens, 0);
  const measured = Boolean(state?.lastPromptTokens);
  const used = measured ? state!.lastPromptTokens : Math.round(estimate);
  return {
    parts: list
      .map((part) => ({
        ...part,
        tokens: Math.round((part.tokens * used) / estimate),
      }))
      .sort((a, b) => b.tokens - a.tokens),
    used,
    window,
    measured,
  };
}
