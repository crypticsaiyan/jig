import { homedir, tmpdir } from "node:os";
import type { LoopConfig } from "./loop/types";
import { join } from "node:path";

export const CONFIG: LoopConfig = {
  maxIterations: 100, // model calls per turn
  maxTokens: 3_000_000, // per turn, cached and sub-agent tokens included
  contextWindow: 128000, // when OpenRouter doesn't list the model
  maxPruneAllowanceRatio: 0.1,
  pruneMinGainRatio: 0.2, // small prunes break the prompt cache for little gain
  compactionRatio: 0.9,
  pruneRatio: 0.5,
  loopModel: "anthropic/claude-haiku-5.5",
  //loopModel: "openrouter/free",
  compactionModel: "anthropic/claude-haiku-5.5",
  reviewModel: "anthropic/claude-haiku-5.5", // auto mode's safety check: a weak model approves more by mistake
  transcriptCapChars: 2000,
};

export const TOOLS = {
  maxOutputChars: 20_000, // cap per string field of a tool result
  readFileDefaultLimit: 2000, // lines read_file returns when no limit is given
  bashMaxBufferBytes: 10 * 1024 * 1024, // output larger than this fails the command
  bashTimeoutMs: 120_000, // commands still running after this are killed
};

// what auto mode's check of risky actions sees
export const REVIEW = {
  requests: 10, // the user's latest messages it sees
  requestChars: 4000, // per message
  actionChars: 8000, // longer actions go to the user
};

// web tools
export const WEB = {
  searchResults: 5,
  snippetChars: 400, // per result
  timeoutMs: 15_000, // per request
  maxRedirects: 5,
  fetchMaxBytes: 2 * 1024 * 1024, // rest dropped
  cachedPages: 20, // for paging
};

// mcp servers
export const MCP = {
  discoverTimeoutMs: 3_000, // old servers may ignore the probe
  startTimeoutMs: 60_000, // npx may download the server first
  callTimeoutMs: 120_000,
  closeTimeoutMs: 2_000, // per shutdown step
};

// model calls
export const PROVIDER = {
  streamIdleTimeoutMs: 90_000, // no chunk for this long: the stream is stalled, abort it
  retries: 2, // extra attempts after a stall, network error or 5xx
  // provider caches the unchanged start of each request: reads cost 0.1x, writes 1.25x
  promptCache: true,
};

// project-local storage
export const JIG_DIR = `${process.cwd()}/.jig`;
const GLOBAL_DIR = join(homedir(), ".config", "jig");
export const PATHS = {
  skillsDir: `${JIG_DIR}/skills`,
  sessionsDir: `${JIG_DIR}/sessions`,
  projectMcp: `${JIG_DIR}/mcp.json`,
  globalMcp: join(GLOBAL_DIR, "mcp.json"),
  globalConfigDir: GLOBAL_DIR,
  settings: join(GLOBAL_DIR, "settings.json"),
  // .key: treated as secrets (permission/policy.ts)
  openrouterKey: join(GLOBAL_DIR, "openrouter.key"),
  tavilyKey: join(GLOBAL_DIR, "tavily.key"),
  projectAgentsMd: join(process.cwd(), "AGENTS.md"),
  globalAgentsMd: join(GLOBAL_DIR, "AGENTS.md"),
};

// system prompt
export const PROMPT = {
  agentsMdMaxChars: 20_000, // AGENTS.md cap
};

// display only
export const UI = {
  titleMaxChars: 50, // session title taken from the first message
  reasoningTailChars: 300, // live reasoning shows only its tail
  toolSummaryChars: 60, // tool line argument summary
  liveDoneChildren: 3, // finished calls shown under a running sub-agent
};

// snapshots for /undo
export const CHECKPOINT = {
  timeoutMs: 15_000, // slower than this: the folder is too big, go on without /undo
};

// bash sandbox (bubblewrap, Seatbelt on macOS)
export const SANDBOX = {
  // hidden inside the sandbox (relative to the home folder)
  maskedHome: [
    ".ssh",
    ".aws",
    ".gnupg",
    ".docker",
    ".config/gh",
    ".netrc",
    ".git-credentials",
    ".config/git/credentials",
    ".npmrc",
    ".cargo/credentials",
    ".cargo/credentials.toml",
  ],
  // the rest of home is hidden; these come back read-only so tools work
  visibleHome: [
    ".gitconfig",
    ".config/git/config", // not the folder: it can hold saved passwords
    ".config/git/ignore",
    ".config/git/attributes",
    ".local/bin",
    ".local/lib",
    ".bun",
    ".deno",
    ".nvm",
    ".volta",
    ".local/share/nvm",
    ".local/share/fnm",
    ".local/share/pnpm",
    ".cargo",
    ".rustup",
    "go",
    ".pyenv",
    ".pixi",
    ".local/share/uv",
    ".local/share/pipx",
    "miniconda3",
    "anaconda3",
    ".asdf",
    ".local/share/mise",
    ".rbenv",
    ".sdkman",
    ".m2/repository",
    ".dotnet",
    "Library/pnpm",
    "Library/Python",
    "Library/Application Support/fnm",
  ],
  // env vars passed into the sandbox
  keepEnv: [
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "TERM",
    "LANG",
    "LC_ALL",
    "TZ",
  ],
  allowedDomains: ["registry.npmjs.org", "github.com", "githubusercontent.com"],
  proxySocket: join(tmpdir(), `jig-proxy-${process.pid}.sock`),
  proxyPort: 3111, // where tools in sandbox find the proxy; macOS picks a free one at startup
};
