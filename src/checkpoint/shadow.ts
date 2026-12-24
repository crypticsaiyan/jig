// snapshots of the project and the current session in a private git repo, for /undo

import { createHash } from "node:crypto";
import { existsSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { CHECKPOINT } from "../config";
import { isWithin, realHomes } from "../sandbox/home";
import { exceptNestedRepos, git } from "../util/git";

// never snapshotted: dependencies, jig's folder (the session file is added by name),
// and secrets, so they aren't copied into the cache (the agent can't edit them anyway)
const EXCLUDE = [
  "node_modules/",
  ".jig/",
  ".env",
  ".env.*",
  "!.env.example",
  "!.env.sample",
  "!.env.template",
  "*.pem",
  "*.key",
  "id_rsa*",
  "id_ed25519*",
];

// outside the project: the user's repo never sees it, and the sandbox can't write it
function shadowDir(root: string): string {
  const key = createHash("sha1").update(realpathSync(root)).digest("hex");
  return join(homedir(), ".cache", "jig", "checkpoints", key.slice(0, 16));
}

// git on the shadow repo, with the project as its files; signing off
function shadow(
  root: string,
  args: string[],
  options: { check?: boolean; signal?: AbortSignal; input?: string } = {},
) {
  return git(
    [
      `--git-dir=${shadowDir(root)}`,
      `--work-tree=${root}`,
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    root,
    options,
  );
}

export async function canSnapshot(): Promise<boolean> {
  try {
    await git(["--version"], homedir());
    return true;
  } catch {
    return false; // git not installed
  }
}

async function ensureShadow(root: string) {
  const dir = shadowDir(root);
  if (existsSync(join(dir, "HEAD"))) return;
  await git(["init", "-q", "--bare", dir], root);
  writeFileSync(join(dir, "info", "exclude"), EXCLUDE.join("\n") + "\n");
}

// stages the project as it is now, plus this chat's session file only,
// so a restore never touches another chat's session
async function stageAll(
  root: string,
  sessionFile: string,
  signal?: AbortSignal,
) {
  const nested = await exceptNestedRepos((args) => shadow(root, args));
  await shadow(
    root,
    ["add", "-A", "--", ".", ...nested],
    signal ? { signal } : {},
  );
  await shadow(root, [
    "rm",
    "-r",
    "-q",
    "--cached",
    "--ignore-unmatch",
    ".jig",
  ]);
  if (existsSync(sessionFile))
    await shadow(root, ["add", "-f", "--", relative(root, sessionFile)]);
}

// home, or a folder above it: a snapshot would copy everything the user has,
// and /undo would roll back files that have nothing to do with jig
export function holdsHome(root: string): boolean {
  const real = realpathSync(root);
  return realHomes([homedir()]).some((home) => isWithin(real, home));
}

export class SnapshotTooSlow extends Error {}

// returns the snapshot's id
export async function snapshot(
  root: string,
  sessionFile: string,
  signal?: AbortSignal,
): Promise<string> {
  await ensureShadow(root);
  const timeout = AbortSignal.timeout(CHECKPOINT.timeoutMs);
  try {
    await stageAll(
      root,
      sessionFile,
      signal ? AbortSignal.any([signal, timeout]) : timeout,
    );
  } catch (error) {
    if (signal?.aborted) throw new Error("cancelled");
    if (timeout.aborted)
      throw new SnapshotTooSlow(
        `this folder is too big to snapshot in ${CHECKPOINT.timeoutMs / 1000}s, so /undo is off until you restart jig`,
      );
    throw error;
  }
  await shadow(root, [
    "-c",
    "user.name=jig",
    "-c",
    "user.email=jig@localhost",
    "commit",
    "-q",
    "--allow-empty",
    "--no-verify",
    "-m",
    "checkpoint",
  ]);
  return (await shadow(root, ["rev-parse", "HEAD"])).stdout.trim();
}

export type Restored = {
  files: string[]; // put back
  kept: string[]; // left alone: someone else changed them after "from"
};

// takes the changes between two snapshots back to "to", only in files still as "from" left them
export async function restore(
  root: string,
  { from, to }: { from: string; to: string },
  sessionFile: string,
): Promise<Restored> {
  await stageAll(root, sessionFile);
  const names = async (...ids: string[]) => {
    const { stdout } = await shadow(root, [
      "diff",
      "--name-only",
      "--no-renames",
      "-z",
      ...ids,
      "--",
      ".",
      ":(exclude).jig",
    ]);
    return stdout.split("\0").filter(Boolean);
  };
  const [changed, editedSince, different] = await Promise.all([
    names(from, to),
    names("--cached", from),
    names("--cached", to),
  ]);
  const edited = new Set(editedSince);
  const notBack = new Set(different);
  const files = changed.filter((file) => !edited.has(file));
  const kept = changed.filter((file) => edited.has(file) && notBack.has(file));
  // also deletes files that didn't exist at "to"
  if (files.length)
    await shadow(
      root,
      [
        "--literal-pathspecs",
        "restore",
        `--source=${to}`,
        "--staged",
        "--worktree",
        "--pathspec-from-file=-",
        "--pathspec-file-nul",
      ],
      { input: files.join("\0") },
    );
  return { files, kept };
}

// the session file as a snapshot holds it; none before the first turn
export async function savedSession(
  root: string,
  id: string,
  sessionFile: string,
): Promise<string | undefined> {
  const path = relative(root, sessionFile);
  const saved = await shadow(root, ["show", `${id}:${path}`], { check: false });
  return saved.code === 0 ? saved.stdout : undefined;
}
