// starts each MCP server, in the sandbox unless a global config says otherwise

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { openProxy, spawnSandboxed } from "../sandbox";
import { protectedLinks } from "../sandbox/links";
import type { Tool } from "../tool/types";
import { connect, type McpClient } from "./client";
import type { ServerEntry } from "./config";
import { mcpTool } from "./tools";

// launchers that download the server first need their registry
const REGISTRIES: Record<string, string[]> = {
  npx: ["registry.npmjs.org"],
  bunx: ["registry.npmjs.org"],
  uvx: ["pypi.org", "files.pythonhosted.org"],
};

export type Started = {
  name: string;
  tools: Tool<any, unknown>[];
  client: McpClient;
  proc: ChildProcess;
  stop?: () => void; // its proxy and leftovers
};

const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

async function spawnServer(
  server: ServerEntry,
  root: string,
  canSandbox: { sandbox: boolean; network: boolean },
) {
  const { command, args, env, allowedDomains, sandbox } = server.config;
  if (!sandbox)
    return {
      proc: spawn(command, args, {
        cwd: root,
        env: { ...process.env, ...env },
        stdio: "pipe",
      }),
    };
  if (!canSandbox.sandbox)
    throw new Error("needs the sandbox, which isn't available");
  // a server runs all session, so there is no "after the command" to check links
  const [link] = protectedLinks(root);
  if (link)
    throw new Error(
      `can't be sandboxed while ${relative(root, link.path)} is a symlink`,
    );

  const domains = [...allowedDomains, ...(REGISTRIES[command] ?? [])];
  let proxy: Awaited<ReturnType<typeof openProxy>> | undefined;
  if (domains.length > 0) {
    if (!canSandbox.network)
      throw new Error("needs socat for its network, which isn't installed");
    const socket = join(tmpdir(), `jig-mcp-${process.pid}-${server.name}.sock`);
    proxy = await openProxy(socket, domains);
  }
  const cacheDir = join(homedir(), ".cache", "jig", "mcp", server.name);
  mkdirSync(cacheDir, { recursive: true });
  const line = [command, ...args].map(quote).join(" ");
  const { proc, stop } = await spawnSandboxed(line, root, domains.length > 0, {
    ...proxy?.options,
    env,
    cacheDir,
    readable: [command, ...args].filter((p) => isAbsolute(p) && existsSync(p)),
  });
  return {
    proc,
    stop: () => {
      stop?.();
      proxy?.stop();
    },
  };
}

export async function startServer(
  server: ServerEntry,
  root: string,
  canSandbox: { sandbox: boolean; network: boolean },
): Promise<Started> {
  const { proc, stop } = await spawnServer(server, root, canSandbox);
  const logDir = join(homedir(), ".cache", "jig", "mcp");
  mkdirSync(logDir, { recursive: true });
  try {
    const client = await connect(
      server.name,
      proc,
      join(logDir, `${server.name}.log`),
    );
    const tools = (await client.listTools()).map((t) =>
      mcpTool(server.name, t, client),
    );
    return {
      name: server.name,
      tools,
      client,
      proc,
      ...(stop ? { stop } : {}),
    };
  } catch (error) {
    proc.kill("SIGKILL");
    stop?.();
    throw error;
  }
}

// for process exit, which can't wait
export function killAll(started: Started[]) {
  for (const s of started) {
    s.proc.kill("SIGTERM");
    s.stop?.();
  }
}
