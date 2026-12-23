// how much jig does without asking; the rules in check.ts still decide what is risky

import type { Mode, PermDecision, PermKey, PermSession } from "./types";

export const MODES: { id: Mode; title: string; detail: string }[] = [
  { id: "ask", title: "Ask", detail: "Asks before edits and risky actions" },
  { id: "edits", title: "Accept edits", detail: "Edits project files freely" },
  {
    id: "auto",
    title: "Auto",
    detail: "A model approves what your request covers",
  },
  { id: "bypass", title: "Bypass", detail: "Never asks" },
];

export const findMode = (id: string | undefined) =>
  MODES.find((mode) => mode.id === id);

// why a mode can't be used here; undefined: it can
export function modeProblem(
  mode: Mode,
  permissions: PermSession,
): string | undefined {
  // without the sandbox, a model's guess would be the only protection
  if (mode === "auto" && !permissions.sandbox)
    return "Auto mode needs the sandbox, which is off";
  if (mode === "bypass" && !permissions.mode?.bypassAllowed)
    return "Bypass mode needs a restart with --dangerously-skip-permissions";
  return undefined;
}

export const usableModes = (permissions: PermSession) =>
  MODES.filter(({ id }) => !modeProblem(id, permissions));

// for Shift+Tab
export function nextMode(permissions: PermSession): Mode {
  const modes = usableModes(permissions).map(({ id }) => id);
  const current = modes.indexOf(permissions.mode?.current ?? "ask");
  return modes[(current + 1) % modes.length]!;
}

// what the mode settles without the user; "review": auto mode's model looks first
export function applyMode(
  key: PermKey,
  decision: Exclude<PermDecision, "allowed">,
  permissions: PermSession,
): "allowed" | "review" | "ask" {
  const mode = permissions.mode?.current ?? "ask";
  if (modeProblem(mode, permissions)) return "ask";
  if (mode === "bypass") return "allowed";
  if (mode === "ask" || decision === "always-ask") return "ask";
  if (key.kind === "edit") return "allowed";
  return mode === "auto" ? "review" : "ask";
}
