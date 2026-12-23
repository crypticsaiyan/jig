// rules for bash commands

import { matchesAny } from "./allowlist";
import { CHAINING, DESTRUCTIVE } from "./policy";
import type { PermDecision } from "./types";

export function isDestructive(command: string): boolean {
  return DESTRUCTIVE.some((pattern) => pattern.test(command));
}

// inside the sandbox the OS blocks the damage, so only destructive commands ask
export function checkSandboxed(command: string): PermDecision {
  return isDestructive(command) ? "always-ask" : "allowed";
}

// outside the sandbox: destructive always asks; a chained command asks each time,
// since a saved rule only sees its start; the rest asks unless allowlisted
export function checkCommand(command: string, rules: RegExp[]): PermDecision {
  if (isDestructive(command)) return "always-ask";
  if (CHAINING.test(command)) return "ask-once";
  if (matchesAny(rules, command)) return "allowed";
  return "ask";
}
