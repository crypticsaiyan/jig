import { Box, render, renderToString } from "ink";
import { App } from "./ui/App";
import { defaultTheme, findTheme } from "./ui/theme";
import { readSettings } from "./settings";
import { TranscriptItems } from "./ui/Transcript";
import { generateSystemPrompt } from "./context/system_prompt";
import { createSession, loadLatestSession } from "./session/store";
import { getContextWindow, listModels } from "./provider/model";
import { CONFIG, PATHS, PROVIDER, SANDBOX } from "./config";
import { localTools, createRegistry } from "./tool";
import { createSubagentTool } from "./agent/subagent";
import { isGitRepo } from "./agent/worktree";
import { canSnapshot } from "./checkpoint/shadow";
import { completeStream, withRetry } from "./provider";
import { runHeadless } from "./headless";
import type { PermSession } from "./permission/types";
import { sandboxAvailable, socatAvailable } from "./sandbox/bwrap";
import { startProxy } from "./sandbox/proxy";
import { isTrusted, loadServers, trust, trustedFile } from "./mcp/config";
import { killAll, startServer, type Started } from "./mcp/start";

// value after a flag: "--model x" -> "x"
const flagValue = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
};

// benchmarks pick the model and limits per run
const requestedModel = flagValue("--model");
const fallbackModel = flagValue("--fallback-model");
if (
  process.argv.includes("--fallback-model") &&
  (!fallbackModel || fallbackModel.startsWith("-"))
) {
  console.error("--fallback-model needs a model id");
  process.exit(1);
}
const maxIterations = Number(
  flagValue("--max-iterations") ?? CONFIG.maxIterations,
);
const maxTokens = Number(flagValue("--max-tokens") ?? CONFIG.maxTokens);

const systemPrompt = await generateSystemPrompt(process.argv.includes("-p"));

const argv = process.argv;

const allowAll = argv.includes("--allow-all");
const allowEdits = argv.includes("--allow-edits"); // evals: edits yes, unsandboxed commands no
const allowWeb = argv.includes("--allow-web"); // headless: approve web_fetch
const allowMcp = argv.includes("--allow-mcp"); // headless: approve mcp tools
// approves everything, always-ask included: only for throwaway containers (Terminal-Bench)
const skipPermissions = argv.includes("--dangerously-skip-permissions");
const json = argv.includes("--json"); // one JSON object on stdout, for scripts
const parallel = !argv.includes("--sequential"); // benchmarks: tool calls one at a time
const pIndex = argv.indexOf("-p"); // headless mode
const prompt = pIndex === -1 ? undefined : argv[pIndex + 1]; // jig -p "prompt"

const resume = argv.includes("--continue") || argv.includes("-c");
const loaded = resume ? await loadLatestSession() : undefined;

if (resume && !loaded) {
  console.error("no saved session found, starting fresh session");
} else if (resume && loaded) {
  console.error(`resuming session: ${loaded.id}`);
}

const session = loaded ?? createSession("");

const sandbox = await sandboxAvailable();
if (!sandbox) {
  console.error(
    "sandbox off: bwrap missing or blocked, so commands with pipes or redirects will ask.\n" +
      "  install: sudo pacman -S bubblewrap | sudo apt install bubblewrap | sudo dnf install bubblewrap",
  );
}

const blockedHosts: string[] = []; // refused by the proxy, reported by headless --json

// sandboxed commands reach allowed domains through the proxy
async function startNetwork(): Promise<boolean> {
  if (!sandbox) return false;
  if (!(await socatAvailable())) {
    console.error(
      "sandbox network off: socat not found, so sandboxed commands have no internet.\n" +
        "  install: sudo pacman -S socat | sudo apt install socat | sudo dnf install socat",
    );
    return false;
  }
  try {
    const stopProxy = await startProxy(
      SANDBOX.proxySocket,
      SANDBOX.allowedDomains,
      (host) => blockedHosts.push(host),
    );
    process.on("exit", stopProxy);
    return true;
  } catch (error) {
    console.error(`sandbox network off: proxy failed to start: ${error}`);
    return false;
  }
}
const network = await startNetwork();

// UI's allowList grows during the session
const permissions: PermSession = {
  allowList: [],
  projectRoot: process.cwd(),
  sandbox,
  network,
};

// mcp servers: project ones only after --trust-mcp approved their exact config
async function startMcp(): Promise<Started[]> {
  const { servers, notes } = loadServers(PATHS.globalMcp, PATHS.projectMcp);
  const trustFile = trustedFile(PATHS.globalConfigDir);
  if (argv.includes("--trust-mcp")) trust(trustFile, process.cwd(), servers);
  const canSandbox = { sandbox, socat: await socatAvailable() };
  const started = await Promise.all(
    servers.map(async (server) => {
      if (!isTrusted(trustFile, process.cwd(), server)) {
        notes.push(
          `mcp server "${server.name}" from .jig/mcp.json skipped: not trusted yet; rerun with --trust-mcp to allow it`,
        );
        return undefined;
      }
      try {
        return await startServer(server, process.cwd(), canSandbox);
      } catch (error) {
        notes.push(`mcp server "${server.name}" failed: ${error}`);
        return undefined;
      }
    }),
  );
  for (const note of notes) console.error(note);
  return started.filter((s) => s !== undefined);
}
const mcp = await startMcp();
process.on("exit", () => killAll(mcp));
const mcpTools = mcp.flatMap((s) => s.tools);

const childTools = createRegistry([...localTools, ...mcpTools], { parallel });
const worktree = await isGitRepo(process.cwd()); // parallel sub-agents need git

async function modelRuntime(loopModel: string) {
  const config = {
    ...CONFIG,
    loopModel,
    maxIterations,
    maxTokens,
    contextWindow: await getContextWindow(
      loopModel,
      CONFIG.contextWindow,
      fallbackModel,
    ),
  };

  // every model call (turns, sub-agents, compaction) retries stalls and network errors
  const complete = withRetry(
    completeStream,
    PROVIDER.retries,
    // headless can print; in the UI stderr would garble the screen
    pIndex === -1
      ? undefined
      : (attempt, error) =>
          console.error(`  retrying model call (${attempt}): ${error}`),
    fallbackModel
      ? {
          primary: loopModel,
          model: fallbackModel,
          ...(pIndex !== -1 && {
            onSwitch: (model: string) =>
              console.error(`  switching to backup model: ${model}`),
          }),
        }
      : undefined,
  );

  const tools = createRegistry(
    [
      ...localTools,
      ...mcpTools,
      createSubagentTool({
        complete,
        config,
        tools: childTools,
        systemPrompt,
        worktree,
      }),
    ],
    { parallel },
  );

  return { config, complete, tools };
}

const { config, complete, tools } = await modelRuntime(
  requestedModel ?? session.model ?? CONFIG.loopModel,
);

if (pIndex !== -1) {
  if (prompt === undefined) {
    console.error("-p needs a prompt");
    process.exit(1);
  }
  process.exit(
    await runHeadless({
      prompt,
      session,
      deps: { complete, systemPrompt, config, tools, permissions },
      allowAll,
      allowEdits,
      allowWeb,
      allowMcp,
      skipPermissions,
      json,
      blockedHosts,
    }),
  );
}

const fullscreen = Boolean(
  process.stdout.isTTY && process.env.INK_SCREEN_READER !== "true",
);

async function loadTheme() {
  if (!fullscreen || process.stdout.getColorDepth() < 8) return undefined;
  try {
    const { theme } = await readSettings(PATHS.settings);
    return findTheme(theme) ?? defaultTheme;
  } catch (error) {
    console.error(`settings ignored: ${PATHS.settings}: ${error}`);
    return defaultTheme;
  }
}

const initialTheme = await loadTheme();
const checkpoints = await canSnapshot();
// Ink queries the terminal before raw mode is on, so the reply would echo
if (fullscreen && process.stdin.isTTY) process.stdin.setRawMode(true);
const ui = render(
  <App
    systemPrompt={systemPrompt}
    session={session}
    config={config}
    tools={tools}
    permissions={permissions}
    complete={complete}
    listModels={listModels}
    modelRuntime={modelRuntime}
    checkpoints={checkpoints}
    fullscreen={fullscreen}
    initialTheme={initialTheme}
  />,
  {
    exitOnCtrlC: false,
    alternateScreen: fullscreen,
    kittyKeyboard: { mode: "auto" },
    ...(fullscreen ? { interactive: true } : {}),
  },
);
const transcript = await ui.waitUntilExit();
if (fullscreen && Array.isArray(transcript)) {
  const columns = process.stdout.columns || 80;
  const output = renderToString(
    <Box flexDirection="column">
      <TranscriptItems items={transcript} width={columns} />
    </Box>,
    { columns },
  );
  if (output.trim()) process.stdout.write(output + "\n");
}
