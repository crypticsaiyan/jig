// which MCP servers to start: ~/.config/jig/mcp.json and the project's .jig/mcp.json

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import z from "zod";

const ServerConfig = z.object({
  command: z.string(),
  args: z.array(z.string()).default([]),
  env: z.record(z.string(), z.string()).default({}),
  allowedDomains: z.array(z.string()).default([]),
  sandbox: z.boolean().default(true),
});
const ConfigFile = z.object({
  mcpServers: z.record(z.string(), ServerConfig).default({}),
});

export type ServerConfig = z.infer<typeof ServerConfig>;
export type ServerEntry = {
  name: string;
  source: "global" | "project";
  config: ServerConfig;
};

function readConfig(path: string): Record<string, ServerConfig> {
  if (!existsSync(path)) return {};
  const parsed = ConfigFile.safeParse(JSON.parse(readFileSync(path, "utf-8")));
  if (!parsed.success)
    throw new Error(`bad mcp config ${path}: ${parsed.error.message}`);
  return parsed.data.mcpServers;
}

// the name becomes a folder and a socket file: no slashes or leading dots
const SAFE_NAME = /^[\w-][\w .-]{0,63}$/;

export function loadServers(
  globalFile: string,
  projectFile: string,
): { servers: ServerEntry[]; notes: string[] } {
  const notes: string[] = [];
  const read = (path: string) =>
    Object.entries(readConfig(path)).filter(([name]) => {
      if (SAFE_NAME.test(name)) return true;
      notes.push(
        `mcp server ${JSON.stringify(name)} skipped: use letters, numbers, spaces, ".", "_" or "-" in its name (64 at most)`,
      );
      return false;
    });
  const servers: ServerEntry[] = read(globalFile).map(([name, config]) => ({
    name,
    source: "global",
    config,
  }));
  for (const [name, config] of read(projectFile)) {
    if (servers.some((s) => s.name === name)) {
      notes.push(
        `project mcp server "${name}" skipped: a global one has that name`,
      );
      continue;
    }
    // a cloned repo can't switch its own server out of the sandbox
    servers.push({
      name,
      source: "project",
      config: { ...config, sandbox: true },
    });
  }
  return { servers, notes };
}

// the exact config approved, so an edited command is untrusted again
function fingerprint(root: string, server: ServerEntry): string {
  return createHash("sha256")
    .update(JSON.stringify({ root, name: server.name, config: server.config }))
    .digest("hex");
}

function readTrusted(file: string): string[] {
  try {
    return JSON.parse(readFileSync(file, "utf-8"));
  } catch {
    return [];
  }
}

export function isTrusted(file: string, root: string, server: ServerEntry) {
  return (
    server.source === "global" ||
    readTrusted(file).includes(fingerprint(root, server))
  );
}

export function trust(file: string, root: string, servers: ServerEntry[]) {
  const trusted = new Set(readTrusted(file));
  for (const s of servers)
    if (s.source === "project") trusted.add(fingerprint(root, s));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify([...trusted], null, 2));
}

export const trustedFile = (configDir: string) =>
  join(configDir, "trusted-mcp.json");
