// a private git worktree for a writing sub-agent, and applying its changes back

import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, symlinkSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { TOOLS } from "../config";

export type Worktree = {
  path: string; // where the agent works (same subfolder as the user's project)
  top: string; // the copy's top folder, where git runs
  base: string; // starting commit, incl. uncommitted edits
};

export type ApplyResult = {
  applied: string[]; // files changed
  conflicts: string[];
};

const execFileAsync = promisify(execFile);

type ExecFailure = Error & {
  code?: number | string;
  stdout?: string;
  stderr?: string;
};

// throws on failure unless check is false (exit code is then the answer)
async function git(
  args: string[],
  cwd: string,
  { input, check = true }: { input?: string; check?: boolean } = {},
): Promise<{ stdout: string; stderr: string; code: number }> {
  let result: { stdout: string; stderr: string; code: number };
  try {
    const running = execFileAsync("git", args, {
      cwd,
      maxBuffer: TOOLS.bashMaxBufferBytes,
    });
    running.child.stdin?.end(input); // patch for git apply, else just closed
    const { stdout, stderr } = await running;
    result = { stdout, stderr, code: 0 };
  } catch (error) {
    const failure = error as ExecFailure;
    if (typeof failure.code !== "number") throw error; // git itself couldn't run
    result = {
      stdout: failure.stdout ?? "",
      stderr: failure.stderr ?? "",
      code: failure.code,
    };
  }
  if (check && result.code !== 0)
    throw new Error(`git ${args[0]} failed: ${result.stderr.trim()}`);
  return result;
}

// git allows one operation per repo at a time
let queue: Promise<unknown> = Promise.resolve();
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

export async function isGitRepo(root: string): Promise<boolean> {
  try {
    const result = await git(["rev-parse", "--verify", "HEAD"], root, {
      check: false,
    });
    return result.code === 0; // needs a commit to start from
  } catch {
    return false; // git not installed
  }
}

export function createWorktree(root: string, name: string): Promise<Worktree> {
  return locked(async () => {
    // snapshot of uncommitted edits as a commit; empty if none
    const snapshot = (await git(["stash", "create"], root)).stdout.trim();
    const base =
      snapshot || (await git(["rev-parse", "HEAD"], root)).stdout.trim();

    const top = mkdtempSync(join(tmpdir(), `jig-wt-${name}-`));
    await git(["worktree", "add", "--detach", top, base], root);
    // jig may run in a subfolder of the repo: same subfolder in the copy
    const prefix = (
      await git(["rev-parse", "--show-prefix"], root)
    ).stdout.trim();
    const path = resolve(top, prefix);

    // share dependencies so tests run
    const deps = join(root, "node_modules");
    if (existsSync(deps)) symlinkSync(deps, join(path, "node_modules"));
    return { path, top, base };
  });
}

// the agent's changes as a patch
export async function collectPatch(wt: Worktree): Promise<string> {
  await git(["add", "-A", "--", ".", ":(exclude,glob)**/node_modules"], wt.top);
  return (await git(["diff", "--cached", "--binary", wt.base], wt.top)).stdout;
}

// changed files: A added, M modified, D deleted
async function changedFiles(wt: Worktree): Promise<[string, string][]> {
  const { stdout: out } = await git(
    ["diff", "--cached", "--name-status", "--no-renames", wt.base],
    wt.top,
  );
  return out
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t") as [string, string]);
}

// three-way merge of one file: base, user's, agent's
async function mergeOne(
  root: string,
  wt: Worktree,
  status: string,
  file: string,
): Promise<boolean> {
  const mine = join(root, file);
  const theirs = join(wt.top, file);
  if (status === "A") {
    if (existsSync(mine)) return false; // both sides created it
    await mkdir(dirname(mine), { recursive: true });
    await writeFile(mine, await readFile(theirs));
    return true;
  }
  const base = await git(["show", `${wt.base}:${file}`], root, {
    check: false,
  });
  if (base.code !== 0 || !existsSync(mine)) return false;
  if (status === "D") {
    if ((await readFile(mine, "utf-8")) !== base.stdout) return false; // user changed it
    await rm(mine);
    return true;
  }
  const baseCopy = join(dirname(theirs), `.jig-base-${Date.now()}`);
  await writeFile(baseCopy, base.stdout);
  // exit code = number of conflicts
  const merged = await git(["merge-file", mine, baseCopy, theirs], root, {
    check: false,
  });
  await rm(baseCopy, { force: true });
  return merged.code === 0;
}

export function applyChanges(root: string, wt: Worktree): Promise<ApplyResult> {
  return locked(async () => {
    // patch paths are relative to the repo's top, so apply from there
    root = (await git(["rev-parse", "--show-toplevel"], root)).stdout.trim();
    const patch = await collectPatch(wt);
    const files = await changedFiles(wt);
    if (!patch.trim()) return { applied: [], conflicts: [] };

    // usual case: no overlapping edits
    const clean = await git(["apply", "--whitespace=nowarn", "-"], root, {
      input: patch,
      check: false,
    });
    if (clean.code === 0)
      return { applied: files.map(([, file]) => file), conflicts: [] };

    // else file by file, so the rest still lands
    const result: ApplyResult = { applied: [], conflicts: [] };
    for (const [status, file] of files) {
      const ok = await mergeOne(root, wt, status, file);
      (ok ? result.applied : result.conflicts).push(file);
    }
    return result;
  });
}

export function removeWorktree(root: string, wt: Worktree): Promise<void> {
  return locked(async () => {
    // fine if already gone
    await git(["worktree", "remove", "--force", wt.top], root, {
      check: false,
    });
    await git(["worktree", "prune"], root, { check: false });
  });
}
