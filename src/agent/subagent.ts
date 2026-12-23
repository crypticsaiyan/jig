import { z } from "zod";
import { runLoop } from "../loop/loop";
import type { LoopConfig, StopReason } from "../loop/types";
import type { SystemMessage } from "../provider";
import type { CompleteStreamFunc } from "../provider/types";
import type { Registry, Tool } from "../tool/types";
import { lastAssistantText } from "../util";
import {
  applyChanges,
  createWorktree,
  removeWorktree,
  type ApplyResult,
} from "./worktree";

export type SubagentDeps = {
  complete: CompleteStreamFunc;
  config: LoopConfig;
  tools: Registry; // tools available to the subagent
  systemPrompt: SystemMessage;
  worktree: boolean;
};

type SubagentResult = {
  report: string;
  stopReason: StopReason;
  changes?: ApplyResult; // worktree mode: what landed in the user's folder
  worktree?: string; // kept when changes conflict, holds the agent's version
};

let worktrees = 0; // agent-1, agent-2, ...

const SUBAGENT_NOTE = `# SUB-AGENT:
You are a sub-agent. The caller sees only your final message, not your tool calls. When done, reply with a complete, concise report: findings, path:line references, and anything you could not determine. Do not ask questions; you cannot get answers.
`;

export function createSubagentTool(
  deps: SubagentDeps,
): Tool<{ prompt: z.ZodString }, SubagentResult> {
  // new systemPrompt
  const systemPrompt: SystemMessage = {
    type: "system",
    content: `${deps.systemPrompt.content}\n${SUBAGENT_NOTE}`,
  };

  return {
    name: "subagent",
    description:
      "Delegate a self-contained subtask (searching the codebase, investigating, reading many files) to a sub-agent with a fresh context. It sees none of this conversation, so the prompt must include everything it needs: goal, relevant paths, what to report back. Returns only its final report. Use it when the work needs many tool calls whose details you do not need." +
      (deps.worktree
        ? " Each sub-agent works in a private copy of the project, so give paths relative to the project, and several can run at once: for independent tasks, call it several times in the same turn. Their changes are applied to the project when each finishes; changes clashing with others come back as conflicts to resolve."
        : ""),
    parameters: z.object({
      prompt: z
        .string()
        .describe("complete, self-contained instructions for the sub-agent"),
    }),
    ...(deps.worktree && { isolated: true }),
    getPermissionKey: () => undefined, // the child's own tool calls still ask
    execute: async ({ prompt }, ctx) => {
      const { projectRoot } = ctx.permissions;
      // runs the child loop in folder root (the user's, or its worktree)
      const run = (root: string, note: string) =>
        runLoop({
          userMessage: { type: "user", content: prompt },
          systemPrompt: {
            type: "system",
            // the env section must name the folder the child really works in
            content:
              systemPrompt.content.replace(
                `Working directory: ${ctx.permissions.projectRoot}`,
                `Working directory: ${root}`,
              ) + note,
          },
          complete: deps.complete,
          config: deps.config,
          tools: deps.tools,
          ctx: {
            ...ctx,
            permissions: {
              ...ctx.permissions,
              projectRoot: root,
              ...(root !== projectRoot && { mappedFrom: projectRoot }),
            },
            depth: ctx.depth + 1,
            parentId: ctx.callId,
            events: {
              onToolStart: (call, depth, parentId) =>
                ctx.events?.onToolStart?.(call, depth, parentId),
              onToolResult: (call, result, depth, parentId) =>
                ctx.events?.onToolResult?.(call, result, depth, parentId),
            },
          },
        });
      const report = (out: Awaited<ReturnType<typeof run>>) =>
        lastAssistantText(out.messages) ?? "sub-agent returned no report";

      const root = ctx.permissions.projectRoot;
      if (!deps.worktree) {
        const out = await run(root, "");
        return { report: report(out), stopReason: out.stopReason };
      }

      const wt = await createWorktree(root, `agent-${++worktrees}`);
      let keep = false;
      try {
        const out = await run(
          wt.path,
          `\nYour working directory is a private copy of the project at ${root}. Paths the task gives under ${root} are the same files in your copy: use them relative to your working directory (${root}/src/a.ts -> src/a.ts). Your changes are applied to the user's project when you finish.\n`,
        );
        if (out.stopReason === "interrupted")
          return { report: report(out), stopReason: out.stopReason }; // half-done: not applied

        const changes = await applyChanges(root, wt);
        keep = changes.conflicts.length > 0;
        return {
          report: report(out),
          stopReason: out.stopReason,
          changes,
          ...(keep && { worktree: wt.path }),
        };
      } finally {
        if (!keep) await removeWorktree(root, wt);
      }
    },
  };
}
