import { readFile } from "node:fs/promises";
import { resolvePath } from "../../permission/path";
import z from "zod";
import type { Tool } from "../types";
import { TOOLS } from "../../config";

const DEFAULT_LIMIT = TOOLS.readFileDefaultLimit;

export const fileRead: Tool<
  {
    path: z.ZodString;
    offset: z.ZodOptional<z.ZodNumber>;
    limit: z.ZodOptional<z.ZodNumber>;
  },
  { content: string; totalLines: number; truncated: boolean }
> = {
  name: "read_file",
  description: `Read a text file. Returns content, totalLines and truncated. Reads up to ${DEFAULT_LIMIT} lines by default, use offset and limit to page through larger files. Read a file before editing it. Fails if the path does not exist.`,
  parameters: z.object({
    path: z
      .string()
      .describe(
        "path of the file, relative to the project directory or absolute",
      ),
    offset: z
      .number()
      .describe("line offset to start reading from (default 0)")
      .optional(),
    limit: z
      .number()
      .describe(`number of lines to show (default ${DEFAULT_LIMIT})`)
      .optional(),
  }),

  readOnly: true,
  getPermissionKey: ({ path }) => ({ kind: "read", value: path }),
  execute: async ({ path, offset = 0, limit = DEFAULT_LIMIT }, ctx) => {
    try {
      // worktree's abs path
      const file = resolvePath(path, ctx.permissions);
      const content = await readFile(file, "utf-8");
      const lines = content.split("\n");
      const output = lines.slice(offset, offset + limit).join("\n");
      return {
        content: output,
        totalLines: lines.length,
        truncated: offset + limit < lines.length,
      };
    } catch (error) {
      if (error instanceof Error) {
        throw new Error(`Error reading file "${path}": ${error.message}`);
      }
      throw new Error(`Error reading file "${path}"`);
    }
  },
};
