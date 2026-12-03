// snapshots of the project and the current session in a private git repo, for /undo

import { createHash } from "node:crypto";
import { existsSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { git } from "../util/git";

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

// git on the shadow repo, with the project as its files; user hooks and signing off
function shadow(root: string, args: string[]) {
  return git(
    [
      `--git-dir=${shadowDir(root)}`,
      `--work-tree=${root}`,
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    root,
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
async function stageAll(root: string, sessionFile: string) {
  await shadow(root, ["add", "-A", "--", "."]);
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

// returns the snapshot's id
export async function snapshot(
  root: string,
  sessionFile: string,
): Promise<string> {
  await ensureShadow(root);
  await stageAll(root, sessionFile);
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

// puts the project and the session file back as they were; returns the project files that changed
export async function restore(
  root: string,
  id: string,
  sessionFile: string,
): Promise<string[]> {
  await stageAll(root, sessionFile);
  const { stdout } = await shadow(root, [
    "diff",
    "--cached",
    "--name-only",
    "--no-renames",
    id,
  ]);
  // also deletes files that didn't exist at the snapshot
  await shadow(root, [
    "restore",
    `--source=${id}`,
    "--staged",
    "--worktree",
    "--",
    ".",
  ]);
  const session = relative(root, sessionFile);
  return stdout.split("\n").filter((f) => f && f !== session);
}
