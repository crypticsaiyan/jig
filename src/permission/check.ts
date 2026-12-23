// one tool call: build its key, decide, ask the user if needed, remember "allow always"

import { spend } from "../loop/budget";
import type { RunContext } from "../loop/types";
import type { Tool } from "../tool/types";
import { matchesAny, ruleFor } from "./allowlist";
import { checkCommand, checkSandboxed } from "./command";
import { applyMode } from "./mode";
import { checkEdit, checkPath, resolvePath } from "./path";
import type {
  Allowed,
  AskDecision,
  Asker,
  PermDecision,
  PermKey,
  PermSession,
  UserDecision,
} from "./types";

// file paths become absolute, so "src/a.ts" and "./src/a.ts" share one allowlist rule
function permissionKey(
  tool: Tool<any, unknown>,
  args: any,
  permissions: PermSession,
): PermKey | undefined {
  const key = tool.getPermissionKey(args);
  if (
    key === undefined ||
    key.kind.startsWith("bash") ||
    key.kind === "web" ||
    key.kind === "mcp"
  )
    return key;
  return { ...key, value: resolvePath(key.value, permissions) };
}

// what the rules say, before anyone is asked
export function decide(key: PermKey, permissions: PermSession): PermDecision {
  const { allowList, projectRoot } = permissions;
  switch (key.kind) {
    case "bash":
      // no working sandbox: the command runs normally, so check it like one
      return permissions.sandbox
        ? checkSandboxed(key.value)
        : checkCommand(key.value, allowList);
    case "bash-unsandboxed":
      return checkCommand(key.value, allowList);
    case "read":
      return checkPath(key.value, projectRoot, "read");
    case "write":
      return checkPath(key.value, projectRoot, "write");
    case "edit":
      return checkEdit(key.value, projectRoot, allowList);
    case "web":
    case "mcp":
      // once per site or tool, unless always allowed
      return matchesAny(allowList, key.value) ? "allowed" : "ask";
  }
}

function remember(
  key: PermKey,
  answer: UserDecision,
  permissions: PermSession,
): void {
  const rule = ruleFor(key.value, answer);
  if (rule) permissions.allowList.push(rule);
}

// auto mode: true when the model approved it
async function reviewed(
  tool: Tool<any, unknown>,
  args: any,
  permissions: PermSession,
  run: Pick<RunContext, "signal" | "budget">,
): Promise<boolean> {
  const { mode } = permissions;
  if (!mode?.review) return false;
  const action = JSON.stringify({ tool: tool.name, args });
  const { approved, stats } = await mode.review(
    action,
    mode.requests,
    run.signal,
  );
  if (stats) spend(run.budget, stats);
  // the user may have left auto mode while the model was thinking
  return approved && mode.current === "auto" && !run.signal.aborted;
}

async function modeAllows(
  key: PermKey,
  decision: AskDecision,
  tool: Tool<any, unknown>,
  args: any,
  permissions: PermSession,
  run: Pick<RunContext, "signal" | "budget">,
): Promise<boolean> {
  const verdict = applyMode(key, decision, permissions);
  if (verdict === "ask") return false;
  if (verdict === "review" && !(await reviewed(tool, args, permissions, run)))
    return false;
  permissions.mode?.onApproved?.(key, decision);
  return true;
}

export async function checkPermission(
  tool: Tool<any, unknown>,
  args: any,
  permissions: PermSession,
  asker: Asker,
  run: Pick<RunContext, "signal" | "budget">,
): Promise<Allowed> {
  const key = permissionKey(tool, args, permissions);
  if (key === undefined) return { ok: true };

  const decision = decide(key, permissions);
  if (decision === "allowed") return { ok: true };
  if (await modeAllows(key, decision, tool, args, permissions, run))
    return { ok: true };

  const answer = await asker(key, decision);
  if (answer === "deny") {
    return {
      ok: false,
      reason: "User denied tool use with the provided arguments",
    };
  }
  // always-ask actions are approved once, never saved
  if (decision === "ask") remember(key, answer, permissions);
  return { ok: true };
}
