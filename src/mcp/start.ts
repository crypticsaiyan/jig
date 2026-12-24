// starts each MCP server, in the sandbox unless a global config says otherwise

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { sandboxArgs } from "../sandbox/bwrap";
import { protectedLinks } from "../sandbox/links";
import { startProxy } from "../sandbox/proxy";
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
  stopProxy?: () => void;
};

const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

async function spawnServer(
  server: ServerEntry,
  root: string,
  canSandbox: { sandbox: boolean; socat: boolean },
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
    throw new Error("needs the sandbox (bwrap), which isn't available");
  // a server runs all session, so there is no "after the command" to check links
  const [link] = protectedLinks(root);
  if (link)
    throw new Error(
      `can't be sandboxed while ${relative(root, link.path)} is a symlink`,
    );

  const domains = [...allowedDomains, ...(REGISTRIES[command] ?? [])];
  let stopProxy: (() => void) | undefined;
  let proxySocket: string | undefined;
  if (domains.length > 0) {
    if (!canSandbox.socat)
      throw new Error("needs socat for its network, which isn't installed");
    proxySocket = join(tmpdir(), `jig-mcp-${process.pid}-${server.name}.sock`);
    stopProxy = await startProxy(proxySocket, domains);
  }
  const cacheDir = join(homedir(), ".cache", "jig", "mcp", server.name);
  mkdirSync(cacheDir, { recursive: true });
  const line = [command, ...args].map(quote).join(" ");
  const bwrap = await sandboxArgs(line, root, domains.length > 0, {
    ...(proxySocket ? { proxySocket } : {}),
    env,
    cacheDir,
    readable: [command, ...args].filter((p) => isAbsolute(p) && existsSync(p)),
  });
  return {
    proc: spawn("bwrap", bwrap, { stdio: "pipe" }),
    ...(stopProxy ? { stopProxy } : {}),
  };
}

export async function startServer(
  server: ServerEntry,
  root: string,
  canSandbox: { sandbox: boolean; socat: boolean },
): Promise<Started> {
  const { proc, stopProxy } = await spawnServer(server, root, canSandbox);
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
      ...(stopProxy ? { stopProxy } : {}),
    };
  } catch (error) {
    proc.kill("SIGKILL");
    stopProxy?.();
    throw error;
  }
}

// for process exit, which can't wait
export function killAll(started: Started[]) {
  for (const s of started) {
    s.proc.kill("SIGTERM");
    s.stopProxy?.();
  }
}
