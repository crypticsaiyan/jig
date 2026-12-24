import { stripVTControlCharacters } from "node:util";
import { UI } from "../config";
import type { Compaction } from "../loop/types";
import { formatTokens } from "./StatusBar";

export type ToolResult = {
  ok: boolean;
  detail?: string | undefined;
  status?: "Denied" | "Cancelled" | "Unfinished" | undefined;
};

// control, zero-width and direction characters can hide or reorder text on screen
const HIDDEN =
  /[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;

// for approvals: shows such characters as codes, so the user sees all of what runs
export function showHidden(text: string): string {
  return text.replace(
    HIDDEN,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

// short one-line summary of a tool call's JSON arguments, for display
export function summarizeArgs(raw: string): string {
  try {
    const args = JSON.parse(raw);
    const main =
      args.command ??
      args.path ??
      args.skillName ??
      args.query ??
      args.url ??
      args.task ??
      Object.values(args)[0] ??
      "";
    const text = stripVTControlCharacters(String(main)).replace(/\s+/g, " ");
    const max = UI.toolSummaryChars;
    return text.length > max ? text.slice(0, max - 3) + "..." : text;
  } catch {
    return "";
  }
}

export function summarizeCompaction(
  { messages, tokensBefore, tokensAfter }: Compaction,
  contextWindow: number,
): { summary: string; detail: string } {
  const percent = (tokens: number) =>
    `${Math.round((tokens / contextWindow) * 100)}%`;
  return {
    summary: `Summarized ${messages} earlier ${messages === 1 ? "message" : "messages"}`,
    detail: `ctx ${percent(tokensBefore)} → ~${percent(tokensAfter)} (${formatTokens(tokensBefore)} → ~${formatTokens(tokensAfter)})`,
  };
}

// failed tool calls, denied calls, and bash commands with a non-zero exit code
export function isToolError(result: string): boolean {
  const data = resultObject(result);
  return (
    /^(Error|Not allowed)/.test(result) ||
    (typeof data?.exitCode === "number" && data.exitCode !== 0) ||
    data?.isError === true ||
    (typeof data?.stopReason === "string" && data.stopReason !== "stop")
  );
}

function resultObject(result: string): Record<string, unknown> | undefined {
  if (!result.startsWith("{")) return undefined;
  try {
    return JSON.parse(result);
  } catch {
    return undefined;
  }
}

export function summarizeResult(name: string, result?: string): ToolResult {
  if (result === undefined) return { ok: false, status: "Unfinished" };
  if (result.startsWith("Not allowed")) return { ok: false, status: "Denied" };
  if (result === "Error: cancelled by user")
    return { ok: false, status: "Cancelled" };
  if (result.startsWith("Error")) {
    const detail = stripVTControlCharacters(result)
      .split("\n")[0]!
      .replace(/^Error:\s*(?:tool "[^"]+" failed:\s*)?/, "");
    return { ok: false, detail: detail.slice(0, 160) };
  }

  const data = resultObject(result);
  const ok = !isToolError(result);
  if (name === "bash" && typeof data?.exitCode === "number") {
    const detail = `exit ${data.exitCode}`;
    return { ok, detail };
  }
  if (name === "read_file" && typeof data?.totalLines === "number") {
    const count = data.totalLines;
    return {
      ok,
      detail: `${count} ${count === 1 ? "line" : "lines"}${data.truncated ? " · partial read" : ""}`,
    };
  }
  if (name === "web_search" && Array.isArray(data?.results)) {
    const count = data.results.length;
    return { ok, detail: `${count} ${count === 1 ? "result" : "results"}` };
  }
  if (name === "subagent" && typeof data?.stopReason === "string" && !ok) {
    return data.stopReason === "interrupted"
      ? { ok, status: "Cancelled" }
      : { ok, detail: data.stopReason.replaceAll("_", " ") };
  }
  return { ok };
}
