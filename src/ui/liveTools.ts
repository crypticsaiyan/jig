// running tool calls, shown as a tree: sub-agent calls under their sub-agent

import type { ToolResult } from "./summarize";

export type LiveTool = Pick<ToolResult, "detail" | "status"> & {
  id: string;
  name: string;
  summary: string;
  depth: number;
  parentId?: string | undefined;
  ok?: boolean; // unset while running
};

// a tool, or a stand-in for finished calls left out
export type LiveLine =
  | { kind: "tool"; tool: LiveTool }
  | { kind: "more"; count: number; depth: number };

// a call's descendants, each followed by its own
export function descendants(tools: LiveTool[], parentId?: string): LiveTool[] {
  return tools
    .filter((t) => t.parentId === parentId)
    .flatMap((t) => [t, ...descendants(tools, t.id)]);
}

// a call and its descendants, in display order
export function subtree(tools: LiveTool[], id: string): LiveTool[] {
  const root = tools.find((t) => t.id === id);
  return root ? [root, ...descendants(tools, id)] : [];
}

// tree lines, keeping only the last `keepDone` finished calls per sub-agent
export function liveLines(
  tools: LiveTool[],
  keepDone: number,
  isOpen: (id: string) => boolean = () => true,
  parentId?: string,
): LiveLine[] {
  const children = tools.filter((t) => t.parentId === parentId);
  const done = children.filter((t) => t.ok !== undefined);
  const hidden = new Set(
    done.slice(0, -keepDone || undefined).map((t) => t.id),
  );
  const lines: LiveLine[] = [];
  if (parentId && hidden.size > 0)
    lines.push({
      kind: "more",
      count: hidden.size,
      depth: children[0]!.depth,
    });
  for (const t of children) {
    if (parentId && hidden.has(t.id)) continue;
    lines.push({ kind: "tool", tool: t });
    if (isOpen(t.id)) lines.push(...liveLines(tools, keepDone, isOpen, t.id));
  }
  return lines;
}
