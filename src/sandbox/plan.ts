// what a sandboxed command may see and change; bwrap.ts and seatbelt.ts enforce it

import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  statSync,
} from "node:fs";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { SANDBOX } from "../config";
import {
  isWithin,
  namedPaths,
  realHomes,
  repoAround,
  toolchains,
} from "./home";
import { mountTarget } from "./links";
import { isSensitive } from "../permission/path";
import { PROTECTED } from "../permission/policy";

// home from the user database
function realHome(): string | undefined {
  try {
    if (process.platform === "darwin")
      return (
        execFileSync("/usr/bin/id", ["-P"], { encoding: "utf-8" }).split(
          ":",
        )[8] || undefined
      );
    const uid = String(process.getuid?.());
    const entry = execFileSync("getent", ["passwd", uid], {
      encoding: "utf-8",
    });
    return entry.split(":")[5] || undefined;
  } catch {
    return undefined;
  }
}
const REAL_HOME = realHome();

// big, and never hold the project's own secrets
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".venv",
  "venv",
  "__pycache__",
  "target",
  "dist",
  "build",
  ".next",
  ".cache",
]);

// bwrap can't mount over a symlink, so hide what it points to; dangling ones hide nothing
function realPaths(paths: string[]): string[] {
  return [...new Set(paths.filter(existsSync).map((p) => realpathSync(p)))];
}

const PARALLEL_READS = 64;

async function listFolder(dir: string) {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (error) {
    // skipping a folder jig could read later would leave its secrets visible
    const { code } = error as NodeJS.ErrnoException;
    if (code === "EMFILE" || code === "ENFILE") throw error;
    return []; // unreadable folder
  }
}

// secret files at any depth (packages/api/.env too); symlinked folders aren't followed
async function findSecrets(dirs: string[]): Promise<string[]> {
  const found: string[] = [];
  const waiting = [...dirs];
  while (waiting.length > 0) {
    const batch = waiting.splice(-PARALLEL_READS);
    const listed = await Promise.all(batch.map(listFolder));
    listed.forEach((entries, i) => {
      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (!SKIP_DIRS.has(entry.name))
            waiting.push(join(batch[i]!, entry.name));
        } else if (isSensitive(entry.name))
          found.push(join(batch[i]!, entry.name)); // join only matches: it's slow
      }
    });
  }
  return found;
}

function isDirectory(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

// only existing paths mount read-only, so make missing protected folders first
const PROTECTED_DIRS = [".jig", ".git/hooks"];
function makeProtectedDirs(projectRoot: string) {
  for (const dir of PROTECTED_DIRS.map((d) => join(projectRoot, d)))
    if (!existsSync(dir) && isDirectory(dirname(dir))) mkdirSync(dir);
}

export type SandboxProblem = { missing: boolean; message: string };

export type SandboxOptions = {
  proxySocket?: string; // a proxy with its own allowed domains (MCP servers)
  proxyPort?: number; // same, on macOS
  env?: Record<string, string>; // added after the env is cleared
  cacheDir?: string; // kept between runs, mounted at /tmp/cache
  mappedFrom?: string | undefined; // sub-agent: the user's folder, mounted read-only
  readable?: string[]; // paths an MCP server's own command names
};

export async function sandboxPlan(
  projectRoot: string,
  options: SandboxOptions = {},
) {
  // $HOME and the real home differ if HOME was changed
  const homes = realHomes([homedir(), REAL_HOME ?? homedir()]);
  const secretsInHome = realPaths(
    homes.flatMap((home) => SANDBOX.maskedHome.map((p) => join(home, p))),
  );

  const folders = options.mappedFrom
    ? [projectRoot, options.mappedFrom]
    : [projectRoot];
  const repos = folders.map((dir) => repoAround(dir, homes));
  const named = namedPaths(options.readable ?? [], homes);
  const readable = [
    ...toolchains(homes),
    ...named,
    ...repos.flatMap(({ top, gitDir }) => [top, gitDir]),
    options.mappedFrom,
  ].filter((p) => p !== undefined);
  // a home inside the project (jig started in ~ or above) can't be hidden
  // outer first: mounting over a home hidden earlier would break its remount below
  const hiddenHomes = homes
    .filter((home) => !isWithin(projectRoot, home))
    .sort((a, b) => a.length - b.length);

  const searched = [...folders.map((dir, i) => repos[i]?.top ?? dir), ...named];
  const namedOnPurpose = realPaths(options.readable ?? []);
  const secretsInProject = realPaths(await findSecrets(searched)).filter(
    (p) => !namedOnPurpose.includes(p),
  );

  makeProtectedDirs(projectRoot);
  const protectedPaths = PROTECTED.map((p) => join(projectRoot, p))
    .filter((p) => existsSync(p))
    .map((p) => mountTarget(p, projectRoot))
    .filter((p) => p !== undefined);
  // in a worktree .git is a file; repointing it would make jig's own git run planted config
  const dotGit = join(projectRoot, ".git");
  if (existsSync(dotGit) && !isDirectory(dotGit)) protectedPaths.push(dotGit);
  const gitFolder = lstatSync(dotGit, { throwIfNoEntry: false })?.isDirectory()
    ? dotGit
    : undefined;

  const env = Object.fromEntries(
    SANDBOX.keepEnv.flatMap((name) => {
      const value = process.env[name];
      return value === undefined ? [] : [[name, value]];
    }),
  );

  return {
    hiddenHomes,
    readable,
    secretsInHome,
    secretsInProject,
    protectedPaths,
    gitFolder,
    env,
  };
}
