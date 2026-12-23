import { checkPermission } from "../permission/check";
import type { Allowed } from "../permission/types";
import type { ToolSpec } from "../provider";
import { bashTool } from "./tools/bash";
import { loadSkill } from "./tools/load_skill";
import { fileRead } from "./tools/read_file";
import { strReplace } from "./tools/str_replace";
import { fileWrite } from "./tools/write_file";
import { webFetch } from "./tools/web_fetch";
import { createWebSearchTool } from "./tools/web_search";
import { truncateStrings } from "./truncate_tool";
import type { RunContext } from "../loop/types";
import type { Registry, Tool } from "./types";
import z from "zod";

// built on demand: /config can add the search key later
export function localTools(): Tool<any, unknown>[] {
  const searchKey = process.env.TAVILY_API_KEY;
  return [
    bashTool,
    fileRead,
    strReplace,
    fileWrite,
    loadSkill,
    webFetch,
    // needs a key
    ...(searchKey ? [createWebSearchTool(searchKey)] : []),
  ];
}

// parallel false: every call runs alone (benchmarks)
export function createRegistry(
  tools: Tool<any, unknown>[],
  { parallel = true }: { parallel?: boolean } = {},
): Registry {
  function generateToolsSpecs(): ToolSpec[] {
    return tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema ?? z.toJSONSchema(tool.parameters),
    }));
  }

  const registry = new Map<string, Tool<any, unknown>>();
  for (const tool of tools) {
    if (registry.has(tool.name))
      throw new Error(`Duplicate tool name "${tool.name}"`);
    registry.set(tool.name, tool);
  }

  async function run(
    name: string,
    args: string,
    ctx: RunContext,
  ): Promise<string> {
    const tool = registry.get(name);

    if (!tool) {
      return `Error: unknown tool "${name}"`;
    }

    let jsonParsed: unknown;
    try {
      jsonParsed = JSON.parse(args);
    } catch {
      return `Error: malformed JSON arguments for tool "${name}": ${args}`;
    }

    const parsedArgs = tool.parameters.safeParse(jsonParsed);
    if (!parsedArgs.success) {
      return `Error: invalid arguments for tool "${name}": ${parsedArgs.error.message}`;
    }

    const allowedToRun: Allowed = await checkPermission(
      tool,
      parsedArgs.data,
      ctx.permissions,
      ctx.asker,
      ctx,
    );

    if (!allowedToRun.ok)
      return `Not allowed to run tool: ${name}, reason: ${allowedToRun.reason}`;

    try {
      const run = await tool.execute(parsedArgs.data, ctx);
      return JSON.stringify(truncateStrings(run, ctx.maxOutputChars));
    } catch (error) {
      const message = error instanceof Error ? error.message : error;
      return truncateStrings(
        `Error: tool "${name}" failed: ${message}`,
        ctx.maxOutputChars,
      ) as string;
    }
  }
  return {
    specs: generateToolsSpecs(),
    run,
    parallelGroup: (name) => {
      if (!parallel) return undefined;
      const tool = registry.get(name);
      if (tool?.readOnly) return "read";
      if (tool?.isolated) return "isolated";
      return undefined;
    },
  };
}
