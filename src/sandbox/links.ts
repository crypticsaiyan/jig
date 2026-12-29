// protected paths that are symlinks (AGENTS.md -> CLAUDE.md): bwrap can't mount over a link,
// so the target is mounted read-only and the link itself is checked after each command

import {
  existsSync,
  lstatSync,
  readlinkSync,
  realpathSync,
  renameSync,
  symlinkSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { PROTECTED } from "../permission/policy";
import { isWithin } from "./home";

type Link = { path: string; to: string; folder: string };

function lookUp(path: string) {
  try {
    return lstatSync(path, { throwIfNoEntry: false });
  } catch (error) {
    // .git/hooks where .git is a file (a worktree)
    if ((error as NodeJS.ErrnoException).code === "ENOTDIR") return undefined;
    throw error;
  }
}

function exists(path: string): boolean {
  return lookUp(path) !== undefined;
}

function isLink(path: string): boolean {
  return lookUp(path)?.isSymbolicLink() ?? false;
}

export function protectedLinks(projectRoot: string): Link[] {
  return [".git", ...PROTECTED]
    .map((p) => join(projectRoot, p))
    .filter(isLink)
    .map((path) => ({
      path,
      to: readlinkSync(path),
      folder: realpathSync(dirname(path)),
    }));
}

// what to mount read-only for a protected path. undefined: nothing, the target is
// outside the project, where it's read-only already and mounting could unhide it
export function mountTarget(
  path: string,
  projectRoot: string,
): string | undefined {
  if (!isLink(path)) return path;
  const root = realpathSync(projectRoot);
  const target = realpathSync(path);
  const direct = resolve(realpathSync(dirname(path)), readlinkSync(path));
  const inside = isWithin(root, target);
  // a folder or second link on the way could be swapped without touching this link
  if (direct !== target || (inside && dirname(target) !== root))
    throw new Error(
      `${relative(projectRoot, path)} is a symlink the sandbox can't protect; point it straight at a file or folder in the project root`,
    );
  return inside ? target : undefined;
}

function isUnchanged({ path, to }: Link): boolean {
  return isLink(path) && readlinkSync(path) === to;
}

function freeName(path: string): string {
  for (let n = 1; ; n++) {
    const name = `${path}.blocked${n === 1 ? "" : `-${n}`}`;
    if (!exists(name)) return name;
  }
}

function restore({ path, to, folder }: Link, projectRoot: string): string {
  const name = relative(projectRoot, path);
  try {
    // the parent may now be a link leading out of the project
    if (!existsSync(folder) || realpathSync(dirname(path)) !== folder)
      throw new Error("its folder was replaced");
    let moved = "";
    if (exists(path)) {
      const aside = freeName(path);
      renameSync(path, aside);
      moved = `; the replacement is in ${relative(projectRoot, aside)}`;
    }
    symlinkSync(to, path);
    return `[jig: the command changed the protected symlink ${name}, so it was restored${moved}]`;
  } catch (error) {
    return `[jig: the command changed the protected symlink ${name} and it couldn't be restored: ${(error as Error).message}. Check it before the next session]`;
  }
}

// .git/commondir makes git read hooks and config from another folder. only a worktree's
// git folder has one, never .git itself
// looked up by hand: a redirected git could also lie about where the project's top is
export function gitRedirect(root: string): string | undefined {
  for (let dir = root; ; dir = dirname(dir)) {
    if (exists(join(dir, ".git"))) {
      const path = join(dir, ".git", "commondir");
      return exists(path) ? path : undefined;
    }
    if (dirname(dir) === dir) return undefined;
  }
}

// git files that can't be mounted read-only because they don't exist yet
function planted(projectRoot: string): string[] {
  return ["commondir", "config.worktree"]
    .map((name) => join(projectRoot, ".git", name))
    .filter(exists);
}

function setAside(path: string, projectRoot: string): string {
  const aside = freeName(path);
  renameSync(path, aside);
  return `[jig: the command created ${relative(projectRoot, path)}, which can make git run other programs, so it was renamed to ${relative(projectRoot, aside)}]`;
}

// commands running at once share one snapshot, so none records another's change
const guards = new Map<
  string,
  { links: Link[]; gitFiles: string[]; running: number }
>();

// call before a command; the returned function restores changed links and returns warnings
export function guardLinks(projectRoot: string): () => string[] {
  const guard = guards.get(projectRoot) ?? {
    links: protectedLinks(projectRoot),
    gitFiles: planted(projectRoot),
    running: 0,
  };
  guard.running++;
  guards.set(projectRoot, guard);
  return () => {
    if (--guard.running === 0) guards.delete(projectRoot);
    return [
      ...guard.links
        .filter((link) => !isUnchanged(link))
        .map((link) => restore(link, projectRoot)),
      ...planted(projectRoot)
        .filter((path) => !guard.gitFiles.includes(path))
        .map((path) => setAside(path, projectRoot)),
    ];
  };
}
