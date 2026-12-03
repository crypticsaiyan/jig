import { useEffect, useRef, useState } from "react";
import { Box, Static, Text, useApp, useInput, useStdout } from "ink";
import type { Item } from "./types";
import type { SystemMessage } from "../provider";
import type { CompleteStreamFunc } from "../provider/types";
import { isToolError, summarizeArgs } from "./summarize";
import { ItemView } from "./ItemView";
import {
  optionsFor,
  PermissionPrompt,
  type AskRequest,
} from "./PermissionPrompt";
import type { UserDecision, Asker, PermSession } from "../permission/types";
import type { Session } from "../session";
import { messagesToItems } from "./history";
import { UI } from "../config";
import type { LoopConfig } from "../loop/types";
import { StatusBar } from "./StatusBar";
import type { Registry } from "../tool/types";
import { runTurn } from "../loop/turn";
import { redoTurn, undoTurn } from "../checkpoint/undo";
import { liveLines, subtree, type LiveTool } from "./liveTools";

type Props = {
  systemPrompt: SystemMessage;
  session: Session;
  config: LoopConfig;
  tools: Registry;
  permissions: PermSession; // allowList grows as the user picks "allow always"
  complete: CompleteStreamFunc;
  checkpoints: boolean; // git available: snapshot each turn for /undo
};

let nextId = 1;

export function App({
  systemPrompt,
  session,
  config,
  tools,
  permissions,
  complete,
  checkpoints,
}: Props) {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const [resizeKey, setResizeKey] = useState(0); // new key remounts <Static>, reprinting every item
  const [items, setItems] = useState<Item[]>(() => [
    { id: 0, kind: "banner" },
    ...messagesToItems(session.state?.messages ?? [], () => nextId++),
  ]); // static items
  const [input, setInput] = useState("");
  const [liveText, setLiveText] = useState("");
  const [liveReasoning, setLiveReasoning] = useState("");
  const [liveTools, setLiveTools] = useState<LiveTool[]>([]); // running tools in start order; parallel calls get a line each
  const liveToolsRef = useRef<LiveTool[]>([]); // same list, read when a call finishes
  const [running, setRunning] = useState(false);
  // spent since jig started (sub-agents included); not saved with the session
  const [spent, setSpent] = useState({
    costUsd: 0,
    promptTokens: 0,
    cachedTokens: 0,
  });

  // finished items are printed once at the current width; after a resize, clear and reprint them
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        stdout.write("\x1b[2J\x1b[3J\x1b[H"); // clear screen and scrollback, cursor home
        setResizeKey((k) => k + 1);
      }, UI.resizeDebounceMs);
    };
    stdout.on("resize", onResize);
    return () => {
      clearTimeout(timer);
      stdout.off("resize", onResize);
    };
  }, [stdout]);
  const abortRef = useRef<AbortController | null>(null);
  const liveRef = useRef("");
  // parallel calls can need approval at the same time: show one prompt, queue the rest
  const [asks, setAsks] = useState<AskRequest[]>([]);
  const ask = asks[0];
  const [selected, setSelected] = useState(0);
  const sessionRef = useRef(session);

  function push(kind: "user" | "assistant" | "error" | "info", text: string) {
    const id = nextId++;
    setItems((prev) => [...prev, { id, kind, text }]);
  }

  function updateLiveTools(next: LiveTool[]) {
    liveToolsRef.current = next;
    setLiveTools(next);
  }

  // sub-agent calls stay live; a top-level call prints with its tree
  function finishTool(id: string, ok: boolean, parentId?: string) {
    const tools = liveToolsRef.current.map((t) =>
      t.id === id ? { ...t, ok } : t,
    );
    if (parentId) {
      updateLiveTools(tools);
      return;
    }
    const done = subtree(tools, id);
    updateLiveTools(tools.filter((t) => !done.includes(t)));
    const lines = done.map((t): Item => ({
      id: nextId++,
      kind: "tool",
      name: t.name,
      summary: t.summary,
      ok: t.ok ?? false,
      depth: t.depth,
    }));
    setItems((prev) => [...prev, ...lines]);
  }

  function flushText() {
    const text = liveRef.current.trim();
    liveRef.current = "";
    setLiveText("");
    if (text) push("assistant", text);
  }

  const asker: Asker = (key, decision) =>
    new Promise<UserDecision>((resolve) => {
      setAsks((prev) => [...prev, { key, decision, resolve }]);
    });

  function answer(decision: UserDecision) {
    ask?.resolve(decision);
    setAsks((prev) => prev.slice(1));
    setSelected(0); // the next prompt starts at the top
  }

  // every waiting call gets "deny", so none is left hanging
  function denyAll() {
    for (const waiting of asks) waiting.resolve("deny");
    setAsks([]);
    setSelected(0);
  }

  // /undo and /redo: files and conversation together
  async function rewind(command: "/undo" | "/redo") {
    setInput("");
    if (!checkpoints) {
      push("error", "undo needs git installed");
      return;
    }
    setRunning(true);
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
      const files = result.files.length
        ? `files restored: ${result.files.join(", ")}`
        : "no files changed";
      if (command === "/undo") {
        // the undone turn starts right after the restored history
        const from = result.session.state?.messages.length ?? 0;
        const asked = before.state?.messages[from]?.content ?? "";
        push(
          "info",
          `undid the turn "${asked.slice(0, UI.titleMaxChars)}"; ${files}`,
        );
      } else {
        push("info", `redid the last undone turn; ${files}`);
      }
    } catch (e) {
      push("error", e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  }

  async function submit(text: string) {
    if (text === "/undo" || text === "/redo") return rewind(text);
    // submits the user query to runTurn
    const controller = new AbortController();
    abortRef.current = controller;
    push("user", text);
    setInput("");
    liveRef.current = "";
    setLiveText("");
    setLiveReasoning("");
    setRunning(true);

    try {
      const { result, budget, saveError, checkpointError } = await runTurn(
        text,
        sessionRef.current,
        { complete, systemPrompt, config, tools, permissions, checkpoints },
        {
          asker,
          signal: controller.signal,
          events: {
            onText: (c) => {
              liveRef.current += c;
              setLiveText(liveRef.current);
            },
            onReasoning: (c) => setLiveReasoning((p) => p + c),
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
              finishTool(call.toolCallId, !isToolError(result), parentId);
            },
          },
        },
      );
      if (saveError) push("error", "cant save session: " + saveError);
      if (checkpointError)
        push("error", "no undo point for this turn: " + checkpointError);
      setSpent((prev) => ({
        costUsd: prev.costUsd + budget.costUsd,
        promptTokens: prev.promptTokens + budget.promptTokens,
        cachedTokens: prev.cachedTokens + budget.cachedTokens,
      }));

      flushText(); // final answer

      if (result.stopReason !== "stop") {
        push("error", `stopped: ${result.stopReason}`);
      }
    } catch (e) {
      push("error", e instanceof Error ? e.message : String(e));
    } finally {
      setLiveText("");
      setLiveReasoning("");
      updateLiveTools([]); // drop lines left by an interrupted sub-agent
      setRunning(false);
      abortRef.current = null;
    }
  }

  useInput((char, key) => {
    if (ask) {
      const options = optionsFor(ask.key, ask.decision);
      if (key.ctrl && char === "c") {
        denyAll(); // free the awaiting promises first
        abortRef.current?.abort();
        return;
      }
      if (key.upArrow) {
        setSelected((s) => (s - 1 + options.length) % options.length);
      } else if (key.downArrow) {
        setSelected((s) => (s + 1) % options.length);
      } else if (key.return) {
        const chosen = options[selected];
        if (chosen) answer(chosen.value);
      } else if (key.escape) {
        answer("deny");
      }
      return;
    }

    if (key.ctrl && char === "c") {
      if (running) abortRef.current?.abort();
      else exit();
      return;
    }
    if (running) return;
    if (key.return) {
      const text = input.trim();
      if (text) void submit(text);
      return;
    }
    if (key.backspace || key.delete) {
      setInput((prev) => prev.slice(0, -1));
      return;
    }
    if (key.ctrl || key.meta) return;
    if (char) setInput((prev) => prev + char);
  });

  const lastPromptTokens = sessionRef.current.state?.lastPromptTokens ?? 0;
  const contextPercent = Math.round(
    (lastPromptTokens / config.contextWindow) * 100,
  );
  const status = ask ? "waiting for permission" : running ? "running" : "idle";

  return (
    <>
      <Static key={resizeKey} items={items}>
        {(item) => (
          // Static lays items out without a width limit, so give each one the terminal width
          <Box key={item.id} width={stdout.columns || 80}>
            <ItemView item={item} />
          </Box>
        )}
      </Static>

      {running && (
        <Box flexDirection="column">
          {liveReasoning ? (
            <Text dimColor>{liveReasoning.slice(-UI.reasoningTailChars)}</Text>
          ) : null}
          {liveText ? <Text>{liveText}</Text> : null}
          {liveLines(liveTools, UI.liveDoneChildren).map((line) =>
            line.kind === "more" ? (
              <Text key={`more-${line.depth}-${line.count}`} dimColor>
                {"  ".repeat(line.depth + 1)}... {line.count} more done
              </Text>
            ) : line.tool.ok === undefined ? (
              <Text key={line.tool.id} dimColor>
                {"  ".repeat(line.tool.depth + 1)}running {line.tool.name}{" "}
                {line.tool.summary}...
              </Text>
            ) : (
              <ItemView
                key={line.tool.id}
                item={{
                  id: 0,
                  kind: "tool",
                  name: line.tool.name,
                  summary: line.tool.summary,
                  ok: line.tool.ok,
                  depth: line.tool.depth,
                }}
              />
            ),
          )}
          {!liveText && !liveReasoning && liveTools.length === 0 ? (
            <Text dimColor>thinking... (ctrl-c to stop)</Text>
          ) : null}
        </Box>
      )}

      {ask && <PermissionPrompt request={ask} selected={selected} />}

      <Box>
        <Box flexShrink={0} marginRight={1}>
          <Text color={running ? "gray" : "cyan"}>{">"}</Text>
        </Box>
        <Box flexGrow={1}>
          <Text>
            {input}
            <Text inverse>{"\u00a0"}</Text>
          </Text>
        </Box>
      </Box>

      <StatusBar
        model={config.loopModel}
        contextTokens={lastPromptTokens}
        contextWindow={config.contextWindow}
        contextPercent={contextPercent}
        warnAt={Math.round(config.pruneRatio * 100)}
        dangerAt={Math.round(config.compactionRatio * 100)}
        title={sessionRef.current.title}
        status={status}
        costUsd={spent.costUsd}
        cacheRate={
          spent.promptTokens ? spent.cachedTokens / spent.promptTokens : 0
        }
      />
    </>
  );
}
