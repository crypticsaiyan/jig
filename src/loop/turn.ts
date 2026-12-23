import type { SystemMessage } from "../provider";
import type { CompleteStreamFunc } from "../provider/types";
import type { Asker, PermSession } from "../permission/types";
import type { Session } from "../session";
import { saveSession, sessionPath } from "../session/store";
import { snapshot, SnapshotTooSlow } from "../checkpoint/shadow";
import type { Registry } from "../tool/types";
import { REVIEW, TOOLS, UI } from "../config";
import { runLoop } from "./loop";
import type { LoopConfig, LoopEvents, LoopOutput, TokenBudget } from "./types";

// built once at startup, same for every turn
export type TurnDeps = {
  complete: CompleteStreamFunc; // the model call, with stall timeout and retries
  systemPrompt: SystemMessage;
  config: LoopConfig;
  tools: Registry;
  permissions: PermSession;
  checkpoints?: boolean; // snapshot before each turn, for /undo
};

// differs per caller (UI or headless)
export type TurnIO = {
  asker: Asker;
  signal: AbortSignal;
  events: LoopEvents;
};

export type TurnResult = {
  result: LoopOutput;
  budget: TokenBudget; // what the turn spent, sub-agents included
  saveError?: string;
  checkpointError?: string; // the turn ran, but /undo can't go back past it
};

let tooSlow = false; // this run's folder; don't wait for the timeout every turn

// one user message: run the loop, update the session, save it
export async function runTurn(
  text: string,
  session: Session,
  deps: TurnDeps,
  io: TurnIO,
): Promise<TurnResult> {
  // fresh each turn
  const budget: TokenBudget = {
    used: 0,
    max: deps.config.maxTokens,
    costUsd: 0,
    promptTokens: 0,
    cachedTokens: 0,
    cacheWriteTokens: 0,
  };
  let checkpointError: string | undefined;
  if (deps.checkpoints && !tooSlow) {
    try {
      const id = await snapshot(
        deps.permissions.projectRoot,
        sessionPath(session),
        io.signal,
      );
      session.checkpoints = [...(session.checkpoints ?? []), id];
      session.undone = []; // a new turn ends the redo chain
    } catch (error) {
      tooSlow = error instanceof SnapshotTooSlow;
      checkpointError = error instanceof Error ? error.message : String(error);
      session.checkpoints = [];
      session.undone = [];
    }
  }

  session.updatedAt = Date.now().toString();
  session.model = deps.config.loopModel;
  if (session.title === "") session.title = text.slice(0, UI.titleMaxChars);

  // auto mode judges actions against the user's own words, never tool output
  if (deps.permissions.mode)
    deps.permissions.mode.requests = [
      ...(session.state?.messages ?? []).flatMap((message) =>
        message.type === "user" ? [message.content] : [],
      ),
      text,
    ].slice(-REVIEW.requests);

  // saved after every step, so a crash mid-turn loses at most one step
  let saveError: string | undefined;
  const save = async () => {
    try {
      await saveSession(session);
      saveError = undefined;
    } catch (error) {
      saveError = String(error);
    }
  };

  const result = await runLoop({
    userMessage: { type: "user", content: text },
    state: session.state,
    complete: deps.complete,
    systemPrompt: deps.systemPrompt,
    config: deps.config,
    tools: deps.tools,
    onStep: async (state) => {
      session.state = state;
      await save();
    },
    ctx: {
      ...io,
      permissions: deps.permissions,
      maxOutputChars: TOOLS.maxOutputChars,
      budget,
      depth: 0,
    },
  });

  session.state = result.state;
  session.updatedAt = Date.now().toString();
  await save();
  return {
    result,
    budget,
    ...(saveError ? { saveError } : {}),
    ...(checkpointError ? { checkpointError } : {}),
  };
}
