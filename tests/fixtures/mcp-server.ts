// fake MCP server for tests: `bun mcp-server.ts modern|legacy`

import { createInterface } from "node:readline";

const mode = process.argv[2] ?? "modern";
let initialized = mode === "modern";
let pinged = false;

const send = (m: object) => process.stdout.write(JSON.stringify(m) + "\n");
const reply = (id: unknown, result: object) =>
  send({ jsonrpc: "2.0", id, result });
const error = (id: unknown, code: number, message: string) =>
  send({ jsonrpc: "2.0", id, error: { code, message } });
const text = (t: string, isError = false) => ({
  resultType: "complete",
  content: [{ type: "text", text: t }],
  ...(isError ? { isError } : {}),
});

const PAGES = [
  [
    {
      name: "echo",
      description: "echoes text",
      inputSchema: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
      },
    },
  ],
  ["fail", "crash", "env", "slow", "pinged", "write"].map((name) => ({
    name,
    inputSchema: { type: "object", properties: { path: { type: "string" } } },
  })),
];

process.stderr.write(`fixture started (${mode})\n`);

createInterface({ input: process.stdin }).on("line", async (line) => {
  const msg = JSON.parse(line);
  if (msg.id === "ping-1") {
    pinged = msg.result !== undefined;
    return;
  }
  const { id, method, params } = msg;
  if (method === "notifications/initialized") {
    send({ jsonrpc: "2.0", id: "ping-1", method: "ping" }); // the client must answer
    return;
  }
  if (id === undefined) return;

  if (method === "server/discover") {
    if (mode === "legacy") return error(id, -32601, "Method not found");
    return reply(id, {
      resultType: "complete",
      supportedVersions: ["2026-07-28"],
      capabilities: { tools: {} },
    });
  }
  if (method === "initialize") {
    initialized = true;
    return reply(id, {
      protocolVersion: "2025-11-25",
      capabilities: { tools: {} },
      serverInfo: { name: "fixture", version: "1" },
    });
  }
  if (!initialized) return error(id, -32600, "not initialized");
  if (
    mode === "modern" &&
    !params?._meta?.["io.modelcontextprotocol/protocolVersion"]
  )
    return error(id, -32602, "missing _meta");

  if (method === "tools/list") {
    const page = params?.cursor === "2" ? 1 : 0;
    return reply(id, {
      tools: PAGES[page],
      ...(page === 0 ? { nextCursor: "2" } : {}),
    });
  }
  if (method === "tools/call") {
    const args = params.arguments ?? {};
    switch (params.name) {
      case "echo":
        return reply(id, text(args.text));
      case "fail":
        return reply(id, text("it broke", true));
      case "crash":
        return process.exit(3);
      case "env":
        return reply(id, text(Object.keys(process.env).sort().join(",")));
      case "slow":
        return setTimeout(() => reply(id, text("late")), 5000);
      case "pinged":
        // the ping answer may still be on its way
        for (let i = 0; i < 20 && !pinged; i++) await Bun.sleep(50);
        return reply(id, text(pinged ? "yes" : "no"));
      case "write":
        try {
          await Bun.write(args.path, "x");
          return reply(id, text("written"));
        } catch (e) {
          return reply(id, text(String(e), true));
        }
    }
    return error(id, -32602, `Unknown tool: ${params.name}`);
  }
  error(id, -32601, "Method not found");
});
