import { Box, render, renderToString } from "ink";
import { App } from "./ui/App";
import {
  fullscreen,
  loadTheme,
  renderOptions,
  startRawMode,
} from "./ui/screen";
import { TranscriptItems } from "./ui/Transcript";
import { generateSystemPrompt } from "./context/system_prompt";
import { createSession, loadLatestSession } from "./session/store";
import { getContextWindow, listModels } from "./provider/model";
import { CONFIG, PATHS, PROVIDER, SANDBOX } from "./config";
import { localTools, createRegistry } from "./tool";
import { createSubagentTool } from "./agent/subagent";
import { isGitRepo } from "./agent/worktree";
import { canSnapshot, holdsHome } from "./checkpoint/shadow";
import { completeStream, withRetry } from "./provider";
import { runHeadless } from "./headless";
import { findMode, modeProblem } from "./permission/mode";
import { createReviewer } from "./permission/review";
import type { Mode, PermSession } from "./permission/types";
import { IS_MAC, networkAvailable, openProxy, sandboxProblem } from "./sandbox";
import { isTrusted, loadServers, trust, trustedFile } from "./mcp/config";
import { killAll, startServer, type Started } from "./mcp/start";

// value after a flag: "--model x" -> "x"
const flagValue = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
};

// a limit that isn't a number would never be reached
function limitFlag(name: string): number | undefined {
  if (!process.argv.includes(name)) return undefined;
  const value = Number(flagValue(name));
  if (Number.isInteger(value) && value > 0) return value;
  console.error(`${name} needs a whole number above 0`);
  process.exit(1);
}
const maxIterations = limitFlag("--max-iterations");
const maxTokens = limitFlag("--max-tokens");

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

const systemPrompt = await generateSystemPrompt(process.argv.includes("-p"));

const argv = process.argv;

const allowAll = argv.includes("--allow-all");
const allowWeb = argv.includes("--allow-web"); // headless: approve web_fetch
const allowMcp = argv.includes("--allow-mcp"); // headless: approve mcp tools
// approves everything, always-ask included: only for throwaway containers (Terminal-Bench)
const skipPermissions = argv.includes("--dangerously-skip-permissions");

function startMode(): Mode {
  if (skipPermissions) return "bypass";
  if (!argv.includes("--mode"))
    return argv.includes("--allow-edits") ? "edits" : "ask"; // evals: edits yes, unsandboxed commands no
  const mode = findMode(flagValue("--mode"))?.id;
  if (mode && mode !== "bypass") return mode;
  console.error(
    mode
      ? "bypass mode needs --dangerously-skip-permissions instead of --mode"
      : "--mode needs ask, edits or auto",
  );
  process.exit(1);
}
const mode = startMode();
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

// startup problems: the UI would cover stderr, so it shows them itself
const notices: string[] = [];
const notice = (text: string) => {
  if (pIndex === -1) notices.push(text);
  else console.error(text);
};
const doctorHint = pIndex === -1 ? "/doctor" : "jig doctor";

const problem = await sandboxProblem(process.cwd());
const sandbox = !problem;
if (problem) {
  const cause = problem.missing ? "isn't installed" : "is blocked";
  const effect =
    pIndex === -1
      ? "every command asks first and runs without protection"
      : "commands are denied unless a flag approves them, and run without protection";
  notice(
    `Sandbox off: ${IS_MAC ? "sandbox-exec" : "bubblewrap"} ${cause}, so ${effect}. ${doctorHint} shows the fix.`,
  );
}

const blockedHosts: string[] = []; // refused by the proxy, reported by headless --json

// sandboxed commands reach allowed domains through the proxy
async function startNetwork(): Promise<boolean> {
  if (!sandbox) return false;
  if (!(await networkAvailable())) {
    notice(
      `Sandbox network off: socat isn't installed, so commands have no internet. ${doctorHint} shows the fix.`,
    );
    return false;
  }
  try {
    const { options, stop } = await openProxy(
      SANDBOX.proxySocket,
      SANDBOX.allowedDomains,
      (host) => blockedHosts.push(host),
    );
    if (options.proxyPort) SANDBOX.proxyPort = options.proxyPort;
    process.on("exit", stop);
    return true;
  } catch (error) {
    notice(`Sandbox network off: proxy failed to start: ${error}`);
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
  mode: { current: mode, bypassAllowed: skipPermissions, requests: [] },
};
const wrongMode = modeProblem(mode, permissions);
if (wrongMode && pIndex !== -1) {
  console.error(`${wrongMode}. jig doctor shows the fix`);
  process.exit(1);
}
if (wrongMode) {
  permissions.mode!.current = "ask";
  notice(`${wrongMode}. Started in Ask mode instead.`);
}
if (mode === "bypass" && pIndex === -1)
  notice(
    "Bypass mode: jig runs everything without asking, destructive commands included. Use it only where nothing can be lost.",
  );

// mcp servers: project ones only after --trust-mcp approved their exact config
async function startMcp(): Promise<Started[]> {
  const { servers, notes } = loadServers(PATHS.globalMcp, PATHS.projectMcp);
  const trustFile = trustedFile(PATHS.globalConfigDir);
  if (argv.includes("--trust-mcp")) trust(trustFile, process.cwd(), servers);
  const canSandbox = { sandbox, network: await networkAvailable() };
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
  notes.forEach(notice);
  return started.filter((s) => s !== undefined);
}
const mcp = await startMcp();
process.on("exit", () => killAll(mcp));
const mcpTools = mcp.flatMap((s) => s.tools);

const worktree = await isGitRepo(process.cwd()); // parallel sub-agents need git

// rebuilt when the model or a setting changes
async function modelRuntime(loopModel: string) {
  const config = {
    ...CONFIG,
    loopModel,
    maxIterations: maxIterations ?? CONFIG.maxIterations,
    maxTokens: maxTokens ?? CONFIG.maxTokens,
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

  permissions.mode!.review = createReviewer(complete, config.reviewModel);

  const shared = [...localTools(), ...mcpTools];
  const childTools = createRegistry(shared, { parallel });
  const tools = createRegistry(
    [
      ...shared,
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
      allowWeb,
      allowMcp,
      json,
      blockedHosts,
    }),
  );
}

const initialTheme = await loadTheme();
const inHome = holdsHome(process.cwd());
if (inHome)
  notice(
    "You started jig in your home folder, so commands can change most of your files, /undo is off and commands start slower. Start it inside a project instead.",
  );
const checkpoints = !inHome && (await canSnapshot());
startRawMode();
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
    notices={notices}
  />,
  renderOptions,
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
// a turn that ignored Ctrl+C must not keep the process alive
process.exit(0);
