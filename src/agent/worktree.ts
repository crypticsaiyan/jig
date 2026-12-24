// a private git worktree for a writing sub-agent, and applying its changes back

import { existsSync, lstatSync, mkdtempSync, symlinkSync } from "node:fs";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { isSensitive } from "../permission/path";
import { gitRedirect } from "../sandbox/links";
import { exceptNestedRepos, git } from "../util/git";

const MAX_UNTRACKED_BYTES = 1024 * 1024; // videos and dumps would be copied per sub-agent

export type Worktree = {
  path: string; // where the agent works (same subfolder as the user's project)
  top: string; // the copy's top folder, where git runs
  base: string; // starting commit, incl. uncommitted edits
};

export type ApplyResult = {
  applied: string[]; // files changed
  conflicts: string[];
};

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

// new files the user hasn't added to git yet
async function untrackedFiles(top: string): Promise<string[]> {
  const { stdout } = await git(
    ["ls-files", "--others", "--exclude-standard", "-z"],
    top,
  );
  return stdout.split("\0").filter((file) => {
    if (!file || file.endsWith("/")) return false; // "dir/" is a nested repo
    if (/(^|\/)(node_modules|\.jig)\//.test(file) || isSensitive(file))
      return false;
    const stat = lstatSync(join(top, file), { throwIfNoEntry: false });
    return stat !== undefined && stat.size <= MAX_UNTRACKED_BYTES;
  });
}

// the user's current files as a commit, built in a separate index so theirs is untouched
async function snapshot(root: string): Promise<string> {
  const rev = async (...args: string[]) =>
    (await git(["rev-parse", ...args], root)).stdout.trim();
  const redirect = gitRedirect(root);
  if (redirect)
    throw new Error(
      `${redirect} points git at another config; delete it if you didn't create it`,
    );
  const top = await rev("--show-toplevel");
  const userIndex = await rev("--path-format=absolute", "--git-path", "index");
  const files = await untrackedFiles(top);

  const dir = mkdtempSync(join(tmpdir(), "jig-index-"));
  const env = {
    GIT_INDEX_FILE: join(dir, "index"),
    GIT_AUTHOR_NAME: "jig",
    GIT_AUTHOR_EMAIL: "jig@localhost",
    GIT_COMMITTER_NAME: "jig",
    GIT_COMMITTER_EMAIL: "jig@localhost",
  };
  try {
    if (existsSync(userIndex)) await copyFile(userIndex, env.GIT_INDEX_FILE);
    const nested = await exceptNestedRepos((args) => git(args, top, { env }));
    await git(["add", "-u", "--", ".", ...nested], top, { env });
    if (files.length)
      await git(["update-index", "--add", "-z", "--stdin"], top, {
        env,
        input: files.join("\0") + "\0",
      });
    const tree = (await git(["write-tree"], top, { env })).stdout.trim();
    return (
      await git(
        ["commit-tree", tree, "-p", "HEAD", "-m", "jig snapshot"],
        top,
        {
          env,
        },
      )
    ).stdout.trim();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function createWorktree(root: string, name: string): Promise<Worktree> {
  return locked(async () => {
    const base = await snapshot(root);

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
  const nested = await exceptNestedRepos((args) => git(args, wt.top));
  await git(
    ["add", "-A", "--", ".", ":(exclude,glob)**/node_modules", ...nested],
    wt.top,
  );
  return (await git(["diff", "--cached", "--binary", wt.base], wt.top)).stdout;
}

// changed files: A added, M modified, D deleted
async function changedFiles(wt: Worktree): Promise<[string, string][]> {
  const { stdout } = await git(
    ["diff", "--cached", "--name-status", "--no-renames", "-z", wt.base],
    wt.top,
  );
  const fields = stdout.split("\0"); // status, file, status, file, ...
  const files: [string, string][] = [];
  for (let i = 0; i + 1 < fields.length; i += 2)
    files.push([fields[i]!, fields[i + 1]!]);
  return files;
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
