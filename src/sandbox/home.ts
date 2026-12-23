// what a sandboxed command sees of the home folder: only what is listed here

import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { SANDBOX } from "../config";

export function isWithin(parent: string, path: string): boolean {
  const rel = relative(parent, path);
  return rel !== ".." && !rel.startsWith(".." + sep);
}

export function realHomes(homes: string[]): string[] {
  const found = homes
    .filter((home) => isAbsolute(home) && existsSync(home))
    .map((home) => realpathSync(home));
  return [...new Set(found)].filter((home) => home !== "/");
}

// a worktree's or submodule's .git is a file naming the real git folder
function linkedGitDir(dotGit: string): string | undefined {
  try {
    const target = /^gitdir: (.+)$/m.exec(readFileSync(dotGit, "utf8"))?.[1];
    if (!target) return undefined;
    const gitDir = resolve(dirname(dotGit), target);
    const common = join(gitDir, "commondir");
    return existsSync(common)
      ? resolve(gitDir, readFileSync(common, "utf8").trim())
      : gitDir;
  } catch {
    return undefined;
  }
}

// the repo around a path, so git and monorepo packages keep working in a subfolder
export function repoAround(
  path: string,
  homes: string[],
): { top?: string; gitDir?: string } {
  for (let dir = path; ; dir = dirname(dir)) {
    // a dotfiles repo in home, or above it, must not bring all of home back
    if (homes.some((home) => isWithin(dir, home))) return {};
    const dotGit = join(dir, ".git");
    const stat = statSync(dotGit, { throwIfNoEntry: false });
    if (stat?.isDirectory()) return { top: dir };
    if (stat) {
      const gitDir = linkedGitDir(dotGit);
      return { top: dir, ...(gitDir && { gitDir }) };
    }
    if (dirname(dir) === dir) return {};
  }
}

// paths in home that an MCP command names, each with the code around it
export function namedPaths(paths: string[], homes: string[]): string[] {
  return paths
    .filter((path) => homes.some((home) => isWithin(home, path)))
    .map((path) => {
      const folder = statSync(path).isDirectory() ? path : dirname(path);
      const holdsHome = homes.some((home) => isWithin(folder, home));
      return repoAround(folder, homes).top ?? (holdsHome ? path : folder);
    });
}

export function toolchains(homes: string[]): string[] {
  return homes
    .flatMap((home) => SANDBOX.visibleHome.map((p) => join(home, p)))
    .filter((p) => existsSync(p));
}
