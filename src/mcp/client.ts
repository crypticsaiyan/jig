// MCP client over stdio: JSON-RPC 2.0, one message per line

import type { ChildProcess } from "node:child_process";
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { MCP } from "../config";

const MODERN = "2026-07-28"; // no handshake; version info in every request's _meta
const LEGACY = "2025-11-25"; // initialize handshake first
const CLIENT_INFO = { name: "jig", version: "1.0.0" };

export type McpTool = {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
};

export type McpClient = {
  listTools: () => Promise<McpTool[]>;
  callTool: (
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ) => Promise<string>;
  close: () => Promise<void>;
};

type RpcError = { code: number; message: string };
type Message = {
  id?: number | string;
  method?: string;
  result?: any;
  error?: RpcError;
};

type ContentItem = {
  type: string;
  text?: string;
  uri?: string;
  resource?: { uri?: string; text?: string };
};

// the model only reads text; other content is named, not dropped silently
function contentToText(result: {
  content?: ContentItem[];
  structuredContent?: unknown;
}): string {
  const parts = (result.content ?? []).map((item) => {
    if (item.type === "text") return item.text ?? "";
    if (item.type === "resource" && item.resource?.text !== undefined)
      return item.resource.text;
    if (item.type === "resource_link") return `[link: ${item.uri}]`;
    return `[${item.type} omitted]`;
  });
  if (parts.length === 0 && result.structuredContent !== undefined)
    return JSON.stringify(result.structuredContent);
  return parts.join("\n");
}

// talks to an already started server process
export async function connect(
  name: string,
  proc: ChildProcess,
  logFile?: string,
): Promise<McpClient> {
  let nextId = 1;
  let modern = false;
  let gone: string | undefined;
  const pending = new Map<
    number,
    { resolve: (v: any) => void; reject: (e: Error) => void }
  >();

  const send = (message: object) => {
    if (!gone) proc.stdin?.write(JSON.stringify(message) + "\n");
  };
  const fail = (reason: string) => {
    gone ??= reason;
    for (const p of pending.values()) p.reject(new Error(gone));
    pending.clear();
  };

  proc.stdin?.on("error", () => {}); // EPIPE once the server is gone
  proc.stderr?.on("data", (data) => logFile && appendFileSync(logFile, data));
  proc.on("error", (e) => fail(`mcp server "${name}" failed: ${e.message}`));
  proc.on("exit", (code, signal) =>
    fail(`mcp server "${name}" exited (${signal ?? code})`),
  );

  createInterface({ input: proc.stdout! }).on("line", (line) => {
    let msg: Message;
    try {
      msg = JSON.parse(line);
    } catch {
      return; // not a message; servers shouldn't, but some print to stdout
    }
    if (msg.method !== undefined) {
      // a request from the server (legacy); notifications need no answer
      if (msg.id === undefined) return;
      if (msg.method === "ping")
        send({ jsonrpc: "2.0", id: msg.id, result: {} });
      else
        send({
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32601, message: "Method not found" },
        });
      return;
    }
    const waiting = pending.get(Number(msg.id));
    if (!waiting) return;
    pending.delete(Number(msg.id));
    if (msg.error)
      waiting.reject(new Error(`${msg.error.message} (${msg.error.code})`));
    else waiting.resolve(msg.result);
  });

  const meta = () => ({
    "io.modelcontextprotocol/protocolVersion": MODERN,
    "io.modelcontextprotocol/clientInfo": CLIENT_INFO,
    "io.modelcontextprotocol/clientCapabilities": {},
  });

  function request(
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<any> {
    if (gone) return Promise.reject(new Error(gone));
    const id = nextId++;
    const withMeta = modern ? { ...params, _meta: meta() } : params;
    return new Promise((resolve, reject) => {
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        pending.delete(id);
      };
      const timer = setTimeout(() => {
        done();
        reject(new Error(`mcp "${name}": ${method} timed out`));
      }, timeoutMs);
      const onAbort = () => {
        done();
        send({
          jsonrpc: "2.0",
          method: "notifications/cancelled",
          params: { requestId: id, reason: "cancelled by user" },
        });
        reject(new Error("cancelled by user"));
      };
      signal?.addEventListener("abort", onAbort);
      pending.set(id, {
        resolve: (v) => (done(), resolve(v)),
        reject: (e) => (done(), reject(e)),
      });
      send({ jsonrpc: "2.0", id, method, params: withMeta });
    });
  }

  // modern servers answer discover; anything else means the old handshake
  try {
    const found = await request(
      "server/discover",
      { _meta: meta() },
      MCP.discoverTimeoutMs,
    );
    modern = found?.supportedVersions?.includes(MODERN) ?? false;
  } catch {
    if (gone) throw new Error(gone);
  }
  if (!modern) {
    await request(
      "initialize",
      { protocolVersion: LEGACY, capabilities: {}, clientInfo: CLIENT_INFO },
      MCP.startTimeoutMs,
    );
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
  }

  return {
    async listTools() {
      const tools: McpTool[] = [];
      let cursor: string | undefined;
      do {
        const page = await request(
          "tools/list",
          cursor ? { cursor } : {},
          MCP.startTimeoutMs,
        );
        tools.push(...(page.tools ?? []));
        cursor = page.nextCursor;
      } while (cursor);
      return tools;
    },

    async callTool(tool, args, signal) {
      const result = await request(
        "tools/call",
        { name: tool, arguments: args },
        MCP.callTimeoutMs,
        signal,
      );
      if (result.resultType === "input_required")
        throw new Error("the server asked for input jig doesn't support");
      const text = contentToText(result);
      if (result.isError) throw new Error(text || "tool failed");
      return text;
    },

    // close stdin, then escalate, as the spec asks
    async close() {
      if (proc.exitCode !== null || proc.signalCode !== null) return;
      const exited = new Promise((r) => proc.once("exit", r));
      const wait = (ms: number) =>
        Promise.race([exited, new Promise((r) => setTimeout(r, ms))]);
      proc.stdin?.end();
      await wait(MCP.closeTimeoutMs);
      if (proc.exitCode === null && proc.signalCode === null) {
        proc.kill("SIGTERM");
        await wait(MCP.closeTimeoutMs);
        if (proc.exitCode === null && proc.signalCode === null)
          proc.kill("SIGKILL");
      }
    },
  };
}
