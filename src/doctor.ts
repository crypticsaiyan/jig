// jig doctor: checks what jig needs on this machine and prints a fix for each problem

import { execFile } from "node:child_process";
import { styleText } from "node:util";
import { isGitRepo } from "./agent/worktree";
import { PATHS } from "./config";
import { IS_MAC, networkAvailable, sandboxProblem } from "./sandbox";
import { diagnose } from "./sandbox/diagnose";

export type Check = {
  name: string;
  status: "ok" | "warn" | "fail"; // warn: jig runs with less; fail: jig can't run
  detail: string;
  fix?: string;
};

const KEY_URL = "https://openrouter.ai/api/v1/key"; // free, no model call

const INSTALLERS: [string, string][] = [
  ["pacman", "sudo pacman -S"],
  ["apt", "sudo apt install"],
  ["dnf", "sudo dnf install"],
  ["zypper", "sudo zypper install"],
  ["brew", "brew install"],
];

function install(pkg: string): string {
  const found = INSTALLERS.find(([manager]) => Bun.which(manager));
  return found
    ? `${found[1]} ${pkg}`
    : `install ${pkg} with your package manager`;
}

export async function checkApiKey(
  key: string | undefined,
  url = KEY_URL,
): Promise<Check> {
  const name = "OpenRouter key";
  const fix = `get a key at https://openrouter.ai/keys, then set OPENROUTER_API_KEY or save it in ${PATHS.openrouterKey}`;
  if (!key)
    return {
      name,
      status: "fail",
      detail: "not set or saved: jig asks for it on start",
      fix,
    };
  try {
    const { status, ok } = await fetch(url, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (ok) return { name, status: "ok", detail: "valid" };
    if (status === 401)
      return { name, status: "fail", detail: "rejected by OpenRouter", fix };
    return {
      name,
      status: "warn",
      detail: `couldn't verify: OpenRouter returned HTTP ${status}`,
    };
  } catch {
    return {
      name,
      status: "warn",
      detail: "couldn't verify: OpenRouter unreachable",
      fix: "check your internet connection",
    };
  }
}

async function checkSandbox(root: string): Promise<Check> {
  const name = IS_MAC ? "sandbox-exec" : "bubblewrap";
  const problem = await sandboxProblem(root);
  if (!problem) return { name, status: "ok", detail: "sandbox works" };
  const effect = "sandbox off, so every command asks first";
  if (IS_MAC)
    return {
      name,
      status: "warn",
      detail: `blocked: ${effect}\n${problem.message}`,
      fix: "start jig from a normal terminal, not inside another sandbox",
    };
  if (problem.missing)
    return {
      name,
      status: "warn",
      detail: `not installed: ${effect}`,
      fix: install("bubblewrap"),
    };
  const found = diagnose(Bun.which("bwrap") ?? undefined);
  return {
    name,
    status: "warn",
    detail: [
      `installed but blocked: ${effect}`,
      problem.message,
      ...(found ? [found.cause] : []),
    ].join("\n"),
    fix: found?.fix ?? "let bwrap create user namespaces on this system",
  };
}

async function checkSocat(): Promise<Check> {
  const name = "socat";
  if (await networkAvailable())
    return { name, status: "ok", detail: "installed" };
  return {
    name,
    status: "warn",
    detail: "not installed: sandboxed commands have no internet",
    fix: install("socat"),
  };
}

async function checkGit(root: string): Promise<Check> {
  const name = "git";
  const installed = await new Promise<boolean>((resolve) => {
    execFile("git", ["--version"], (error) => resolve(!error));
  });
  if (!installed)
    return {
      name,
      status: "warn",
      detail: "not installed: no /undo or parallel sub-agents",
      fix: IS_MAC ? "xcode-select --install" : install("git"),
    };
  if (!(await isGitRepo(root)))
    return {
      name,
      status: "warn",
      detail: "no commits in this folder: no parallel sub-agents here",
      fix: "git init, then make a first commit",
    };
  return { name, status: "ok", detail: "installed, project has commits" };
}

function checkSearch(key: string | undefined): Check {
  const name = "Tavily key";
  if (key) return { name, status: "ok", detail: "set (not verified)" };
  return {
    name,
    status: "warn",
    detail: "TAVILY_API_KEY not set: no web search (optional)",
    fix: "get a key at https://tavily.com, then add it with /config or set TAVILY_API_KEY",
  };
}

const MARKS = {
  ok: ["green", "✓"],
  warn: ["yellow", "!"],
  fail: ["red", "✗"],
} as const;

function format({ name, status, detail, fix }: Check, color: boolean): string {
  const [tint, mark] = MARKS[status];
  const paint = (style: typeof tint | "dim", text: string) =>
    color ? styleText(style, text) : text;
  const indent = "\n" + " ".repeat(19);
  const line = `${paint(tint, mark)} ${name.padEnd(17)}${detail.trim().replaceAll("\n", indent)}`;
  return fix ? `${line}${indent}${paint("dim", `fix: ${fix}`)}` : line;
}

// for the terminal and for /doctor, which can't show ANSI colors
export async function doctorReport(
  root: string,
  color = false,
): Promise<{ text: string; failed: boolean; warned: boolean }> {
  const checks = await Promise.all([
    checkApiKey(process.env.OPENROUTER_API_KEY),
    checkSandbox(root),
    ...(IS_MAC ? [] : [checkSocat()]),
    checkGit(root),
    checkSearch(process.env.TAVILY_API_KEY),
  ]);
  const failed = checks.some((c) => c.status === "fail");
  const warned = checks.some((c) => c.status === "warn");
  const summary = failed
    ? "jig can't run yet: fix the items marked ✗"
    : warned
      ? "jig can run, with the limits marked !"
      : "all good";
  const lines = checks.map((check) => format(check, color));
  return { text: [...lines, "", summary].join("\n"), failed, warned };
}

// returns the exit code
export async function runDoctor(): Promise<number> {
  const { text, failed } = await doctorReport(
    process.cwd(),
    process.stdout.isTTY,
  );
  console.log(text);
  return failed ? 1 : 0;
}
