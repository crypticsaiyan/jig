import { useEffect, useRef, useState } from "react";
import { Box, useApp, useInput, useStdout, useWindowSize } from "ink";
import type { Item } from "./types";
import type { SystemMessage } from "../provider";
import type { CompleteStreamFunc, Statistics } from "../provider/types";
import type { CatalogModel } from "../provider/model";
import { summarizeArgs, summarizeResult } from "./summarize";
import { ItemView } from "./ItemView";
import {
  optionsFor,
  PermissionPrompt,
  type AskRequest,
} from "./PermissionPrompt";
import {
  findMode,
  modeProblem,
  nextMode,
  usableModes,
} from "../permission/mode";
import type {
  Asker,
  Mode,
  PermSession,
  UserDecision,
} from "../permission/types";
import type { Session } from "../session";
import {
  createSession,
  listSessions,
  loadSession,
  saveSession,
} from "../session/store";
import { messagesToItems } from "./history";
import { PATHS, UI } from "../config";
import { isExternalKey, KEY_FILES, saveApiKey, type KeyName } from "../auth";
import {
  applySetting,
  display,
  isDefault,
  parseNumber,
  rangeOf,
  SETTINGS,
  type Setting,
} from "../configure";
import { saveSettings } from "../settings";
import { checkOpenRouterKey } from "./KeyPrompt";
import { ValuePrompt } from "./ValuePrompt";
import type { Compaction, LoopConfig } from "../loop/types";
import { formatCost, formatTokens, StatusBar } from "./StatusBar";
import type { Registry } from "../tool/types";
import { runTurn } from "../loop/turn";
import { compactState } from "../loop/compaction";
import { contextUsage, type ContextUsage } from "../context/usage";
import { ContextWindow } from "./ContextWindow";
import { CompactionCard } from "./CompactionCard";
import { redoTurn, undoTurn } from "../checkpoint/undo";
import { doctorReport } from "../doctor";
import { subtree, type LiveTool } from "./liveTools";
import { Activity } from "./Activity";
import { Composer } from "./Composer";
import { Transcript } from "./Transcript";
import { useTerminalMouse } from "./mouse";
import { Picker, type PickerOption } from "./Picker";
import {
  findTheme,
  systemTheme,
  ThemeContext,
  themes,
  useTerminalColors,
  type Theme,
} from "./theme";
import { copyText } from "./clipboard";

type ModelRuntime = {
  config: LoopConfig;
  tools: Registry;
  complete: CompleteStreamFunc;
};
type PickerKind = "model" | "resume" | "theme" | "config" | "mode";
type PickerState = {
  kind: PickerKind;
  query: string;
  options?: PickerOption[];
  error?: string;
  editing?: string; // the /config entry being changed
  selected?: string; // highlighted on open
};

type Props = {
  systemPrompt: SystemMessage;
  session: Session;
  config: LoopConfig;
  tools: Registry;
  permissions: PermSession; // allowList grows as the user picks "allow always"
  complete: CompleteStreamFunc;
  listModels: () => Promise<CatalogModel[]>;
  modelRuntime: (id: string) => Promise<ModelRuntime>;
  checkpoints: boolean; // git available: snapshot each turn for /undo
  fullscreen?: boolean;
  initialTheme?: Theme | undefined; // undefined: terminal can't show themes
  notices?: string[]; // startup problems, shown under the banner
};

const pickerTitles: Record<PickerKind, string> = {
  model: "Select a model",
  resume: "Resume a session",
  theme: "Select a theme",
  mode: "Select a mode",
  config: "Settings · saved for every project",
};

const apiKeys: { id: KeyName; title: string }[] = [
  { id: "OPENROUTER_API_KEY", title: "OpenRouter API key" },
  { id: "TAVILY_API_KEY", title: "Tavily API key (web search)" },
];

const configOptions = (): PickerOption[] => [
  ...apiKeys.map(({ id, title }) => ({
    id,
    title,
    detail: isExternalKey(id)
      ? "From environment"
      : process.env[id]
        ? "Saved"
        : "Not set",
  })),
  ...SETTINGS.map((setting) => ({
    id: setting.id,
    title: setting.title,
    detail: display(setting) + (isDefault(setting) ? "" : " · changed"),
  })),
];

const detailWidth = Math.max(...themes.map(({ detail }) => detail.length));
const themeOptions: PickerOption[] = themes.map((theme) => ({
  id: theme.id,
  title: theme.name,
  detail: theme.detail.padEnd(detailWidth), // lines up the swatches
  swatches: [theme.accent, theme.code, theme.success, theme.warning],
}));

let nextId = 1;

function promptHistory(session: Session): string[] {
  return (session.state?.messages ?? []).flatMap((message) =>
    message.type === "user" ? [message.content] : [],
  );
}

function modelPrice(model: CatalogModel): string {
  if (!model.pricing) return "";
  const input = Number(model.pricing.prompt) * 1_000_000;
  const output = Number(model.pricing.completion) * 1_000_000;
  if (![input, output].every((price) => Number.isFinite(price) && price >= 0))
    return "";
  if (input === 0 && output === 0) return "Free";
  const format = new Intl.NumberFormat(undefined, {
    maximumSignificantDigits: 3,
  });
  return `$${format.format(input)}/$${format.format(output)} per 1M in/out`;
}

function modelOptions(
  models: CatalogModel[],
  config: LoopConfig,
): PickerOption[] {
  const active = config.loopModel;
  const options = models
    .filter(
      (model) =>
        model.id !== active && model.supported_parameters?.includes("tools"),
    )
    .map((model) => {
      const context = model.context_length
        ? `${formatTokens(model.context_length)} context`
        : "";
      return {
        id: model.id,
        title: model.id,
        detail: [context, modelPrice(model)].filter(Boolean).join(" · "),
        search: model.name ?? "",
      };
    });
  options.sort((a, b) => a.id.localeCompare(b.id));
  return [
    {
      id: active,
      title: active,
      detail: `Active · ${formatTokens(config.contextWindow)} context`,
    },
    ...options,
  ];
}

function buildItems(
  session: Session,
  directory: string,
  title: string,
  notices: string[],
): Item[] {
  return [
    { id: 0, kind: "banner", directory, title },
    ...notices.map((text): Item => ({ id: nextId++, kind: "info", text })),
    ...messagesToItems(session.state?.messages ?? [], () => nextId++),
  ];
}

export function App({
  systemPrompt,
  session,
  config,
  tools,
  permissions,
  complete,
  listModels,
  modelRuntime,
  checkpoints,
  fullscreen = false,
  initialTheme,
  notices = [],
}: Props) {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const { columns, rows } = useWindowSize();
  const [savedTheme, setSavedTheme] = useState(initialTheme ?? systemTheme);
  const [previewId, setPreviewId] = useState<string>();
  const theme = findTheme(previewId) ?? savedTheme;
  useTerminalColors(theme);
  const [selectionMode, setSelectionMode] = useState(false);
  const [copyNotice, setCopyNotice] = useState<{
    text: string;
    failed?: boolean;
  }>();
  const copyQueue = useRef(Promise.resolve());
  useTerminalMouse(fullscreen && !selectionMode);
  useEffect(() => {
    if (!copyNotice) return;
    const timer = setTimeout(() => setCopyNotice(undefined), 2200);
    return () => clearTimeout(timer);
  }, [copyNotice]);
  const viewportHeight = Math.max(1, rows - 1); // Ink positions the cursor from the line after the frame.
  const resumed = useRef(Boolean(session.title || session.name));
  const [items, setItems] = useState(() =>
    buildItems(
      session,
      permissions.projectRoot,
      session.name || session.title,
      notices,
    ),
  );
  const [history, setHistory] = useState(() => promptHistory(session));
  const [runtime, setRuntime] = useState({ config, tools, complete });
  const runtimeRef = useRef(runtime);
  const [picker, setPicker] = useState<PickerState>();
  const pickerRef = useRef<PickerState | undefined>(undefined);
  const [compacting, setCompacting] = useState<number>(); // tokens before, while a summary is written
  const [contextView, setContextView] = useState<ContextUsage>(); // open /context window
  const [operation, setOperation] = useState<string>();
  const [liveText, setLiveText] = useState("");
  const [liveReasoning, setLiveReasoning] = useState("");
  const [liveTools, setLiveTools] = useState<LiveTool[]>([]); // running tools in start order; parallel calls get a line each
  const liveToolsRef = useRef<LiveTool[]>([]); // same list, read when a call finishes
  const [mode, setMode] = useState(permissions.mode?.current ?? "ask");
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);
  // spent since jig started (sub-agents included); not saved with the session
  const [spent, setSpent] = useState({
    costUsd: 0,
    promptTokens: 0,
    cachedTokens: 0,
  });

  const abortRef = useRef<AbortController | null>(null);
  const liveRef = useRef("");
  // parallel calls can need approval at the same time: show one prompt, queue the rest
  const [approval, setApproval] = useState({
    asks: [] as AskRequest[],
    selected: 0,
  });
  const approvalRef = useRef(approval);
  const { asks, selected } = approval;
  const ask = asks[0];
  const sessionRef = useRef(session);

  function push(kind: "user" | "assistant" | "error" | "info", text: string) {
    const id = nextId++;
    setItems((prev) => [...prev, { id, kind, text }]);
  }

  function updateLiveTools(next: LiveTool[]) {
    liveToolsRef.current = next;
    setLiveTools(next);
  }

  function updateRunning(next: boolean) {
    runningRef.current = next;
    setRunning(next);
  }

  function updatePicker(next?: PickerState) {
    pickerRef.current = next;
    setPicker(next);
  }

  function updateRuntime(next: ModelRuntime) {
    runtimeRef.current = next;
    setRuntime(next);
  }

  function switchSession(next: Session, restoring: boolean) {
    sessionRef.current = next;
    resumed.current = restoring;
    permissions.allowList = [];
    setHistory(promptHistory(next));
    setItems(
      buildItems(
        next,
        permissions.projectRoot,
        restoring ? next.name || next.title : "",
        notices,
      ),
    );
  }

  // works mid-turn: the next action follows the new mode
  function switchMode(next: Mode) {
    if (permissions.mode) permissions.mode.current = next;
    setMode(next);
  }

  function selectMode(id: string) {
    const next = findMode(id);
    if (!next) return push("info", "Usage  /mode ask, edits or auto");
    const problem = modeProblem(next.id, permissions);
    if (problem)
      return push(
        "error",
        next.id === "auto" ? `${problem}. /doctor shows the fix` : problem,
      );
    switchMode(next.id);
    push("info", `Mode set to ${next.title} · ${next.detail}`);
  }

  async function perform(label: string, work: () => Promise<void>) {
    setOperation(label);
    updateRunning(true);
    try {
      await work();
    } catch (error) {
      push("error", error instanceof Error ? error.message : String(error));
    } finally {
      setOperation(undefined);
      updateRunning(false);
    }
  }

  async function openPicker(kind: PickerKind, query = "", editing?: string) {
    if (kind === "mode") {
      const options = usableModes(permissions).map(({ id, title, detail }) => ({
        id,
        title,
        detail,
      }));
      updatePicker({ kind, query, options, selected: mode });
      return;
    }
    if (kind === "theme" || kind === "config") {
      const options = kind === "theme" ? themeOptions : configOptions();
      updatePicker({ kind, query, options });
      return;
    }
    const request = { kind, query, ...(editing && { editing }) };
    updatePicker(request);
    try {
      const options =
        kind === "model"
          ? editing
            ? modelOptions(await listModels(), runtimeRef.current.config).map(
                // only the chat's own model is "Active"
                (option) => ({
                  ...option,
                  detail: option.detail.replace(/^Active · /, ""),
                }),
              )
            : modelOptions(await listModels(), runtimeRef.current.config)
          : (await listSessions()).map(
              ({ id, name, title, model, updatedAt }) => ({
                id,
                title: name || title || "Untitled session",
                detail: [
                  id === sessionRef.current.id
                    ? "Current"
                    : new Date(Number(updatedAt)).toLocaleString(),
                  model,
                ]
                  .filter(Boolean)
                  .join(" · "),
                search: `${name ?? ""} ${title} ${model ?? ""}`,
              }),
            );
      if (pickerRef.current === request) updatePicker({ ...request, options });
    } catch (error) {
      if (pickerRef.current !== request) return;
      updatePicker({
        ...request,
        error:
          kind === "model"
            ? "Couldn’t load the catalog. Press Esc to use /model <id>."
            : `Couldn’t list sessions: ${String(error)}`,
      });
    }
  }

  function selectModel(id: string) {
    if (runtimeRef.current.config.loopModel === id) return;
    return perform("Switching model…", async () => {
      const nextRuntime = await modelRuntime(id);
      const nextSession = {
        ...sessionRef.current,
        model: id,
        updatedAt: Date.now().toString(),
      };
      if (nextSession.state || nextSession.name) await saveSession(nextSession);
      sessionRef.current = nextSession;
      updateRuntime(nextRuntime);
      push(
        "info",
        `Model set to ${id} · ${formatTokens(nextRuntime.config.contextWindow)} context`,
      );
    });
  }

  async function selectTheme(next: Theme) {
    setSavedTheme(next);
    try {
      await saveSettings(PATHS.settings, { theme: next.id });
      push("info", `Theme set to ${next.name}`);
    } catch (error) {
      push(
        "error",
        `Theme set to ${next.name} for this run only: couldn’t save ${PATHS.settings}: ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  const backToConfig = (selected: string) =>
    updatePicker({
      kind: "config",
      query: "",
      options: configOptions(),
      selected,
    });

  function editSetting(id: string) {
    const setting = SETTINGS.find((s) => s.id === id);
    if (setting?.kind === "model") return openPicker("model", "", id);
    if (isExternalKey(id as KeyName)) {
      updatePicker();
      push("info", `${id} is set in your environment. Change it there`);
      return;
    }
    updatePicker({ kind: "config", query: "", editing: id });
  }

  // undefined: back to the default
  async function changeSetting(
    setting: Setting,
    value: string | number | undefined,
  ) {
    await saveSettings(PATHS.settings, { [setting.id]: value });
    applySetting(setting, value);
    const model =
      setting.id === "loopModel" && typeof value === "string"
        ? value
        : runtimeRef.current.config.loopModel;
    updateRuntime(await modelRuntime(model));
  }

  async function selectSettingModel(id: string, model: string) {
    const setting = SETTINGS.find((s) => s.id === id);
    if (!setting) return;
    try {
      await changeSetting(setting, model);
      backToConfig(id);
    } catch (error) {
      updatePicker();
      push("error", `Couldn’t save ${PATHS.settings}: ${String(error)}`);
    }
  }

  // saves a typed value; returns what is wrong with it
  async function saveValue(id: string, text: string) {
    const setting = SETTINGS.find((s) => s.id === id);
    if (setting?.kind === "number") {
      const value = text ? parseNumber(setting, text) : undefined;
      if (text && value === undefined)
        return `Enter a whole number from ${rangeOf(setting)}`;
      await changeSetting(setting, value);
      return undefined;
    }
    const name = id as KeyName;
    const problem =
      name === "OPENROUTER_API_KEY"
        ? await checkOpenRouterKey(text)
        : text
          ? undefined
          : "Paste a key first";
    if (problem) return problem;
    await saveApiKey(KEY_FILES[name], text);
    process.env[name] = text;
    // a search key adds the web_search tool
    updateRuntime(await modelRuntime(runtimeRef.current.config.loopModel));
    return undefined;
  }

  function valuePrompt(id: string) {
    const setting = SETTINGS.find((s) => s.id === id);
    if (setting?.kind === "number")
      return {
        title: `${setting.title} · now ${display(setting)}`,
        hint: `${rangeOf(setting)} · leave empty for the default`,
      };
    return {
      title: apiKeys.find((key) => key.id === id)?.title ?? id,
      hint:
        id === "TAVILY_API_KEY"
          ? "Get one at https://tavily.com"
          : "Get one at https://openrouter.ai/keys",
      secret: true,
    };
  }

  function selectSession(id: string) {
    if (sessionRef.current.id === id) return;
    return perform("Loading session…", async () => {
      const next = await loadSession(id);
      if (!next) throw new Error("Session could not be loaded");
      if (next.model && next.model !== runtimeRef.current.config.loopModel) {
        updateRuntime(await modelRuntime(next.model));
      }
      switchSession(next, true);
    });
  }

  function updateApproval(asks: AskRequest[], selected: number) {
    const next = { asks, selected };
    approvalRef.current = next;
    setApproval(next);
  }

  // sub-agent calls stay live; a top-level call prints with its tree
  function finishTool(id: string, result: string, parentId?: string) {
    const tools = liveToolsRef.current.map((t) =>
      t.id === id ? { ...t, ...summarizeResult(t.name, result) } : t,
    );
    if (parentId) {
      updateLiveTools(tools);
      return;
    }
    const done = subtree(tools, id);
    updateLiveTools(tools.filter((t) => !done.includes(t)));
    const lines = done.map(
      ({ id, name, summary, depth, ok, detail, status }): Item => ({
        id: nextId++,
        callId: id,
        kind: "tool",
        name,
        summary,
        depth,
        ...(ok === undefined ? summarizeResult(name) : { ok, detail, status }),
      }),
    );
    setItems((prev) => [...prev, ...lines]);
  }

  function endCompaction(done?: Compaction) {
    setCompacting(undefined);
    if (!done) return;
    const item: Item = {
      id: nextId++,
      kind: "compaction",
      done,
      window: runtimeRef.current.config.contextWindow,
      limits,
    };
    setItems((prev) => [...prev, item]);
  }

  // /compact: summarize now instead of waiting for the limit
  async function compactNow() {
    const before = sessionRef.current;
    if (!before.state) return push("info", "Nothing to compact yet");
    const controller = new AbortController();
    abortRef.current = controller;
    updateRunning(true);
    setCompacting(before.state.lastPromptTokens);
    try {
      const { config, complete } = runtimeRef.current;
      const compacted = await compactState(
        before.state,
        config,
        complete,
        controller.signal,
      );
      if (!compacted) {
        push("info", "Nothing to compact yet");
        return;
      }
      const { state, compaction, stats } = compacted;
      addSpent(stats);
      const next = { ...before, state, updatedAt: Date.now().toString() };
      sessionRef.current = next;
      endCompaction(compaction);
      try {
        await saveSession(next);
      } catch (error) {
        push("error", "cant save session: " + error);
      }
    } catch (error) {
      push(
        "error",
        controller.signal.aborted
          ? "stopped: interrupted"
          : error instanceof Error
            ? error.message
            : String(error),
      );
    } finally {
      setCompacting(undefined);
      updateRunning(false);
      abortRef.current = null;
    }
  }

  function addSpent(
    cost: Pick<Statistics, "costUsd" | "promptTokens" | "cachedTokens">,
  ) {
    setSpent((prev) => ({
      costUsd: prev.costUsd + cost.costUsd,
      promptTokens: prev.promptTokens + cost.promptTokens,
      cachedTokens: prev.cachedTokens + cost.cachedTokens,
    }));
  }

  function flushText() {
    const text = liveRef.current.trim();
    liveRef.current = "";
    setLiveText("");
    if (text) push("assistant", text);
  }

  const asker: Asker = (key, decision) =>
    new Promise<UserDecision>((resolve) => {
      if (abortRef.current?.signal.aborted) {
        resolve("deny");
        return;
      }
      const { asks, selected } = approvalRef.current;
      updateApproval([...asks, { key, decision, resolve }], selected);
    });

  function answer(decision: UserDecision) {
    const [current, ...rest] = approvalRef.current.asks;
    current?.resolve(decision);
    updateApproval(rest, 0); // the next prompt starts at the top
  }

  // every waiting call gets "deny", so none is left hanging
  function denyAll() {
    for (const waiting of approvalRef.current.asks) waiting.resolve("deny");
    updateApproval([], 0);
  }

  // /undo and /redo: files and conversation together
  async function rewind(command: "/undo" | "/redo") {
    if (!checkpoints) {
      push(
        "error",
        "/undo is off here: it needs git, and a project folder rather than your home folder",
      );
      return;
    }
    updateRunning(true);
    try {
      const before = sessionRef.current;
      const result =
        command === "/undo"
          ? await undoTurn(before, permissions.projectRoot)
          : await redoTurn(before, permissions.projectRoot);
      if (!result) {
        push("info", `nothing to ${command.slice(1)}`);
        return;
      }
      sessionRef.current = result.session;
      setItems(
        buildItems(
          result.session,
          permissions.projectRoot,
          resumed.current ? result.session.name || result.session.title : "",
          notices,
        ),
      );
      const list = (title: string, names: string[]) =>
        `${title} ${names.length} ${names.length === 1 ? "file" : "files"}\n${names.map((name) => `  ${name}`).join("\n")}`;
      const { files: back, kept } = result;
      const files = [
        back.length ? list("Restored", back) : "No files changed",
        ...(kept.length ? [list("Edited since, so left alone:", kept)] : []),
      ].join("\n");
      if (command === "/undo") {
        // the undone turn starts right after the restored history
        const from = result.session.state?.messages.length ?? 0;
        const asked = before.state?.messages[from]?.content ?? "";
        push(
          "info",
          `Undid ${asked ? `“${asked.replace(/\s+/g, " ").slice(0, UI.titleMaxChars)}”` : "the last turn"}\n${files}`,
        );
      } else {
        push("info", `Redid the last undone turn\n${files}`);
      }
    } catch (e) {
      push("error", e instanceof Error ? e.message : String(e));
    } finally {
      updateRunning(false);
    }
  }

  const lastPromptTokens = sessionRef.current.state?.lastPromptTokens ?? 0;
  const contextPercent = Math.round(
    (lastPromptTokens / runtime.config.contextWindow) * 100,
  );
  const limits = {
    warnAt: Math.round(runtime.config.pruneRatio * 100),
    dangerAt: Math.round(runtime.config.compactionRatio * 100),
  };
  const cacheRate = spent.promptTokens
    ? spent.cachedTokens / spent.promptTokens
    : 0;

  function copy(text: string) {
    const job = copyQueue.current.then(() => copyText(text, stdout));
    copyQueue.current = job.then(
      () => {},
      () => {},
    );
    return job;
  }

  function copySelection(text: string) {
    void copy(text).then(
      (target) =>
        setCopyNotice({
          text:
            target === "tmux"
              ? "Copied to tmux"
              : target === "terminal"
                ? "Sent to clipboard"
                : "Copied",
        }),
      () => setCopyNotice({ text: "Copy failed", failed: true }),
    );
  }

  async function submit(text: string) {
    const [command, ...args] = text.split(/\s+/);
    const argument = args.join(" ");
    if (command === "/resume") return openPicker("resume", argument);
    if (command === "/config") return openPicker("config", argument);
    if (command === "/mode")
      return argument ? selectMode(argument) : openPicker("mode");
    if (command === "/theme") {
      if (!initialTheme) {
        push("info", "Themes need a full-screen terminal with 256 colors");
        return;
      }
      const named = findTheme(argument.toLowerCase());
      return named ? selectTheme(named) : openPicker("theme", argument);
    }
    if (command === "/model") {
      if (!argument) return openPicker("model");
      if (!/^[\w@.-]+\/[\w@.+:-]+$/.test(argument)) {
        push("error", "Enter an OpenRouter model ID as /model provider/model");
        return;
      }
      return selectModel(argument);
    }
    if (text === "/new") {
      switchSession(
        { ...createSession(""), model: runtimeRef.current.config.loopModel },
        false,
      );
      return;
    }
    if (command === "/rename") {
      if (!argument) {
        push("info", "Usage  /rename <session name>");
        return;
      }
      return perform("Renaming session…", async () => {
        const next = {
          ...sessionRef.current,
          name: argument,
          model: runtimeRef.current.config.loopModel,
          updatedAt: Date.now().toString(),
        };
        await saveSession(next);
        sessionRef.current = next;
        push("info", `Renamed session to ${argument}`);
      });
    }
    if (text === "/undo" || text === "/redo") return rewind(text);
    if (text === "/context") {
      const { config, tools } = runtimeRef.current;
      setContextView(
        contextUsage(
          systemPrompt.content,
          tools.specs,
          sessionRef.current.state,
          config.contextWindow,
        ),
      );
      return;
    }
    if (text === "/compact") return compactNow();
    if (text === "/exit") return exit(fullscreen ? items : undefined);
    if (text === "/copy") {
      const reply = items.findLast((item) => item.kind === "assistant");
      if (!reply || reply.kind !== "assistant") {
        push("info", "No assistant reply to copy");
        return;
      }
      return perform("Copying reply…", async () => {
        const target = await copy(reply.text);
        push(
          "info",
          target === "tmux"
            ? "Copied reply to the tmux paste buffer"
            : target === "terminal"
              ? "Sent reply to the terminal clipboard"
              : "Copied reply to the clipboard",
        );
      });
    }
    if (text === "/doctor") {
      return perform("Checking setup…", async () => {
        const report = await doctorReport(permissions.projectRoot);
        // sandbox, network and keys are only read at startup
        const restart =
          report.failed || report.warned ? "\nRestart jig after fixing" : "";
        push("info", report.text + restart);
      });
    }
    if (text === "/help") {
      push(
        "info",
        [
          "/resume  Search project sessions · /new  Start a fresh chat",
          "/model [provider/model]  Select a model · /rename <name>  Name this chat",
          "/theme [name]  Change the color theme",
          "/mode [ask|edits|auto] or Shift+Tab  Choose how much jig does without asking",
          "/copy  Copy the latest assistant reply",
          "/context  Show what fills the context",
          "/compact  Summarize older messages to free up context",
          "/config  Change limits, models and API keys",
          "/doctor  Check jig's setup and show fixes",
          "Enter  Send a prompt or run the selected command",
          "Ctrl+J / Alt+Enter / Shift+Enter  Insert a newline",
          "↑↓  Move between lines, recall prompts at the edge, or select a command",
          "Ctrl+P / Ctrl+N  Recall previous or next prompt",
          "←→ / Home / End  Move within the draft",
          "Ctrl+B / Ctrl+F  Move one character · Ctrl+D  Delete the next character",
          "Ctrl+←/→ / Alt+←/→ / Alt+B/F  Move by word",
          "Ctrl+Backspace / Alt+Backspace / Ctrl+W  Delete the previous word",
          "Ctrl+Delete / Alt+D  Delete the next word",
          "Ctrl+U / Ctrl+K  Delete to the start or end of the line",
          "Tab  Complete a command",
          "Mouse wheel / PgUp / PgDn  Scroll the transcript",
          "Drag across transcript text and release to copy",
          "Click a subagent to show or hide its work",
          "Ctrl+G  Toggle terminal-native selection",
          "Drag the right scrollbar to jump through the transcript",
          "Click a prompt position to place the cursor or a menu item to select it",
          "Ctrl+Home / Ctrl+End  Jump to the start or latest messages",
          "Esc  Interrupt a turn, dismiss commands, or deny an approval",
          "Ctrl+C  Cancel the active turn or exit when idle",
        ].join("\n"),
      );
      return;
    }
    if (text === "/status") {
      const current = sessionRef.current;
      push(
        "info",
        [
          `Session  ${(current.name || current.title).replace(/\s+/g, " ") || "New session"}`,
          `Model    ${runtime.config.loopModel}`,
          `Mode     ${findMode(mode)?.title}`,
          `Context  ${formatTokens(lastPromptTokens)} / ${formatTokens(runtime.config.contextWindow)} (${contextPercent}%)`,
          `Cost     ${formatCost(spent.costUsd)} this run · ${Math.round(cacheRate * 100)}% cached`,
        ].join("\n"),
      );
      return;
    }
    // submits the user query to runTurn
    const controller = new AbortController();
    abortRef.current = controller;
    push("user", text);
    liveRef.current = "";
    setLiveText("");
    setLiveReasoning("");
    updateRunning(true);

    try {
      const { result, budget, saveError, checkpointError } = await runTurn(
        text,
        sessionRef.current,
        { ...runtimeRef.current, systemPrompt, permissions, checkpoints },
        {
          asker,
          signal: controller.signal,
          events: {
            onText: (c) => {
              liveRef.current += c;
              setLiveText(liveRef.current);
            },
            onReasoning: (c) =>
              setLiveReasoning((p) => (p + c).slice(-UI.reasoningTailChars)),
            onToolStart: (call, depth, parentId) => {
              if (depth === 0) {
                flushText();
                setLiveReasoning("");
              }
              const tool = {
                id: call.toolCallId,
                name: call.name,
                summary: summarizeArgs(call.arguments),
                depth,
                parentId,
              };
              updateLiveTools([...liveToolsRef.current, tool]);
            },
            onToolResult: (call, result, _depth, parentId) => {
              finishTool(call.toolCallId, result, parentId);
            },
            onCompactStart: setCompacting,
            onCompactEnd: endCompaction,
          },
        },
      );
      if (saveError) push("error", "cant save session: " + saveError);
      if (checkpointError) push("error", checkpointError);
      addSpent(budget);

      flushText(); // final answer

      if (result.stopReason !== "stop") {
        push("error", `stopped: ${result.stopReason}`);
      }
    } catch (e) {
      flushText();
      push("error", e instanceof Error ? e.message : String(e));
    } finally {
      setLiveText("");
      setLiveReasoning("");
      setCompacting(undefined);
      updateLiveTools([]); // drop lines left by an interrupted sub-agent
      if (approvalRef.current.asks.length) denyAll();
      updateRunning(false);
      abortRef.current = null;
    }
  }

  useInput((char, key) => {
    if (key.eventType === "release") return;
    if (fullscreen && key.ctrl && char === "g") {
      setSelectionMode((enabled) => !enabled);
      return;
    }
    if (picker || pickerRef.current || contextView) return;
    const { asks, selected } = approvalRef.current;
    const current = asks[0];
    if (current) {
      if (key.ctrl && char === "c") {
        denyAll(); // free the awaiting promises first
        abortRef.current?.abort();
        return;
      }
      if (current !== ask) return;
      const options = optionsFor(current.key, current.decision);
      if (key.upArrow) {
        updateApproval(asks, (selected - 1 + options.length) % options.length);
      } else if (key.downArrow) {
        updateApproval(asks, (selected + 1) % options.length);
      } else if (key.return && !key.meta && !key.shift && !key.ctrl) {
        const chosen = options[selected];
        if (chosen) answer(chosen.value);
      } else if (key.escape) {
        answer("deny");
      }
      return;
    }

    if (key.ctrl && char === "c") {
      const turn = abortRef.current?.signal;
      // a second Ctrl+C quits even if the turn won't stop
      if (runningRef.current && !turn?.aborted) abortRef.current?.abort();
      else exit(fullscreen ? items : undefined);
      return;
    }
    if (key.tab && key.shift) return switchMode(nextMode(permissions));
    if (key.escape) abortRef.current?.abort();
  });

  return (
    <ThemeContext.Provider value={theme}>
      <Box
        flexDirection="column"
        // always set: Ink remounts the children when it comes and goes
        backgroundColor={theme.paint?.background ?? "transparent"}
        {...(fullscreen
          ? { height: viewportHeight, overflow: "hidden" as const }
          : {})}
      >
        <Transcript
          items={items}
          width={columns}
          fullscreen={fullscreen}
          approval={ask}
          running={running}
          streaming={Boolean(liveText.trim())}
          pickerOpen={Boolean(picker || contextView)}
          previewing={picker?.kind === "theme"}
          mouseEnabled={!selectionMode}
          onCopy={copySelection}
        >
          {compacting !== undefined && (
            <CompactionCard
              tokensBefore={compacting}
              window={runtime.config.contextWindow}
              limits={limits}
              width={columns}
            />
          )}
          {running && abortRef.current && compacting === undefined && (
            <Activity
              text={liveText}
              reasoning={liveReasoning}
              tools={liveTools}
              waiting={Boolean(ask)}
              width={columns}
              height={rows}
            />
          )}
          {running && !abortRef.current && (
            <ItemView
              item={{
                id: 0,
                kind: "info",
                text: operation ?? "Restoring checkpoint…",
              }}
              width={columns}
            />
          )}
          {ask && (
            <PermissionPrompt
              request={ask}
              selected={selected}
              waiting={asks.length - 1}
              width={columns}
              {...(fullscreen
                ? {
                    onSelect: (index: number) => {
                      const current = approvalRef.current;
                      if (current.asks[0] === ask)
                        updateApproval(current.asks, index);
                    },
                  }
                : {})}
            />
          )}
        </Transcript>
        <Composer
          width={columns}
          height={rows}
          history={history}
          busy={running}
          blocked={Boolean(ask || picker || contextView)}
          onSubmit={(text) => {
            if (runningRef.current || pickerRef.current) return false;
            void submit(text);
            return true;
          }}
        />
        {contextView && (
          <ContextWindow
            usage={contextView}
            limits={limits}
            width={columns}
            height={rows}
            onClose={() => setContextView(undefined)}
          />
        )}
        {picker?.kind === "config" && picker.editing && (
          <ValuePrompt
            key={picker.editing}
            {...valuePrompt(picker.editing)}
            width={columns}
            height={rows}
            check={(text) => saveValue(picker.editing!, text)}
            onDone={() => backToConfig(picker.editing!)}
            onClose={() => backToConfig(picker.editing!)}
          />
        )}
        {picker && !(picker.kind === "config" && picker.editing) && (
          <Picker
            key={picker.kind}
            title={pickerTitles[picker.kind]}
            initialQuery={picker.query}
            initialId={
              picker.kind === "theme" ? savedTheme.id : picker.selected
            }
            options={picker.options}
            error={picker.error}
            width={columns}
            height={rows}
            onSelect={(id) => {
              const current = pickerRef.current;
              if (!current) return;
              if (current.kind === "config") return void editSetting(id);
              if (current.editing)
                return void selectSettingModel(current.editing, id);
              updatePicker();
              if (current.kind === "theme") {
                setPreviewId(undefined);
                const next = findTheme(id);
                if (next) void selectTheme(next);
                return;
              }
              if (current.kind === "mode") return void selectMode(id);
              void (current.kind === "model"
                ? selectModel(id)
                : selectSession(id));
            }}
            onHighlight={picker.kind === "theme" ? setPreviewId : undefined}
            onClose={() => {
              if (picker.editing) return backToConfig(picker.editing);
              updatePicker();
              setPreviewId(undefined);
            }}
          />
        )}

        <StatusBar
          model={runtime.config.loopModel}
          directory={permissions.projectRoot}
          contextTokens={lastPromptTokens}
          contextWindow={runtime.config.contextWindow}
          contextPercent={contextPercent}
          {...limits}
          width={columns}
          mode={mode}
          running={running}
          awaitingApproval={Boolean(ask)}
          selectionMode={selectionMode}
          copyNotice={copyNotice}
          costUsd={spent.costUsd}
          cacheRate={cacheRate}
        />
      </Box>
    </ThemeContext.Provider>
  );
}
