// every command-line flag, for --help and the guide the model reads

import { version } from "../../package.json";

type Flag = { flag: string; value?: string; description: string };

const start: Flag[] = [
  { flag: "-c, --continue", description: "Continue the latest session" },
  { flag: "--model", value: "<id>", description: "Use this OpenRouter model" },
  {
    flag: "--mode",
    value: "<ask|edits|auto>",
    description: "How much to do without asking",
  },
  {
    flag: "--fallback-model",
    value: "<id>",
    description: "Switch to this model if the main one keeps failing",
  },
  {
    flag: "--max-iterations",
    value: "<n>",
    description: "Stop a turn after this many model calls",
  },
  {
    flag: "--max-tokens",
    value: "<n>",
    description: "Stop a turn after this many tokens",
  },
  {
    flag: "--trust-mcp",
    description: "Trust and start the MCP servers in .jig/mcp.json",
  },
  {
    flag: "--sequential",
    description: "Run tool calls one at a time, for benchmarks",
  },
  {
    flag: "--dangerously-skip-permissions",
    description: "Approve everything; only for a throwaway container",
  },
  { flag: "-h, --help", description: "Show this help" },
];

const headless: Flag[] = [
  {
    flag: "-p",
    value: '"<prompt>"',
    description: "Run one prompt without the interface",
  },
  { flag: "--json", description: "Print one JSON object: answer, cost, tools" },
  { flag: "--allow-edits", description: "Same as --mode edits" },
  { flag: "--allow-web", description: "Approve opening web pages" },
  { flag: "--allow-mcp", description: "Approve MCP tools" },
  {
    flag: "--allow-all",
    description: "Approve all but destructive or otherwise risky actions",
  },
];

export const FLAGS = [...start, ...headless];

const list = (flags: Flag[]) =>
  flags
    .map(({ flag, value, description }) => {
      const usage = value ? `${flag} ${value}` : flag;
      return `  ${usage.padEnd(32)}${description}`;
    })
    .join("\n");

export const helpText = () => `jig ${version}, a terminal coding agent

Usage:
  jig [flags]                     Start in the current project
  jig -p "<prompt>" [flags]       Run one prompt and exit
  jig doctor                      Check setup and show fixes

Flags:
${list(start)}

With -p (nobody can approve, so anything that would ask is denied):
${list(headless)}

Inside jig, type / for commands.
Docs: https://github.com/crypticsaiyan/jig`;
