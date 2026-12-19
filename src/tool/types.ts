import type { z, ZodRawShape } from "zod";
import type { RunContext } from "../loop/types";
import type { PermKey } from "../permission/types";
import type { ToolSpec } from "../provider";

export type Tool<
  TParams extends ZodRawShape = ZodRawShape,
  TResult = unknown,
> = {
  name: string;
  description: string;
  parameters: z.ZodObject<TParams>;
  inputSchema?: Record<string, unknown>; // sent instead of parameters' schema (MCP tools)
  readOnly?: boolean;
  isolated?: boolean; // works in its own worktree
  getPermissionKey: (
    args: z.infer<z.ZodObject<TParams>>,
  ) => PermKey | undefined;
  execute: (
    args: z.infer<z.ZodObject<TParams>>,
    ctx: RunContext,
  ) => Promise<TResult>;
};

export type Registry = {
  specs: ToolSpec[];
  run: (name: string, args: string, ctx: RunContext) => Promise<string>;
  // calls of the same group can run together; undefined: runs alone
  parallelGroup: (name: string) => "read" | "isolated" | undefined;
};
