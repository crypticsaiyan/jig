import type { Statistics } from "../provider/types";

export type PermKey = {
  // bash: sandboxed when possible; bash-unsandboxed: the model asked to skip the sandbox
  kind: "bash" | "bash-unsandboxed" | "read" | "write" | "edit" | "web" | "mcp";
  value: string; // the command, file path, hostname or server/tool
};

// ask-once: can't be saved as a rule, but auto mode's model may approve it
// always-ask: only the user can approve it
export type PermDecision = "allowed" | "ask" | "ask-once" | "always-ask";
export type AskDecision = Exclude<PermDecision, "allowed">;

export type Mode = "ask" | "edits" | "auto" | "bypass";

// action: the tool call as JSON; requests: the user's own messages
export type Reviewer = (
  action: string,
  requests: string[],
  signal: AbortSignal,
) => Promise<{ approved: boolean; stats?: Statistics }>;

// one object shared with sub-agents, so a switch reaches those already running
export type ModeState = {
  current: Mode;
  bypassAllowed: boolean; // only a startup flag can allow it
  requests: string[]; // what the user asked for, for the reviewer
  review?: Reviewer;
  onApproved?: (key: PermKey, decision: AskDecision) => void; // headless log
};

export type PermSession = {
  allowList: RegExp[];
  projectRoot: string;
  mappedFrom?: string; // sub-agent: the user's folder its copy stands in for
  sandbox: boolean;
  network: boolean;
  mode?: ModeState; // unset: ask
};

export type Allowed = { ok: true } | { ok: false; reason: string };

export type UserDecision =
  "allow-once" | "allow-always-exact" | "allow-always-prefix" | "deny";

export type Asker = (
  key: PermKey,
  decision: AskDecision,
) => Promise<UserDecision>;
