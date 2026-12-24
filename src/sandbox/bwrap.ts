// bubblewrap argv for running one bash command in a sandbox:
// filesystem read-only, project and /tmp writable, home, secrets and env hidden, no network

import { execFile, execFileSync } from "node:child_process";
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

// hide a path
function mask(path: string): string[] {
  return statSync(path).isDirectory()
    ? ["--tmpfs", path] // creates empty dir at path
    : ["--ro-bind", "/dev/null", path]; // binds the file path to /dev/null
}

// proxy's socket file appears this inside the sandbox
const PROXY_SOCKET_INSIDE = "/tmp/jig-proxy.sock";

// socat: 127.0.0.1:JIG_PROXY_PORT -> /tmp/jig....
// then we wait (max 1s) for the port to accept
const BRIDGE = `
socat "TCP-LISTEN:$JIG_PROXY_PORT,bind=127.0.0.1,fork,reuseaddr" "UNIX-CONNECT:$JIG_PROXY_SOCKET" 2>/dev/null &
timeout 1 bash -c 'until (exec 3<>/dev/tcp/127.0.0.1/$JIG_PROXY_PORT); do sleep 0.02; done' 2>/dev/null
exec bash -c "$1"
`;

function networkFlags(proxySocket: string): string[][] {
  const proxyUrl = `http://127.0.0.1:${SANDBOX.proxyPort}`;
  const env = {
    HTTPS_PROXY: proxyUrl,
    HTTP_PROXY: proxyUrl,
    https_proxy: proxyUrl,
    http_proxy: proxyUrl,
    BUN_INSTALL_CACHE_DIR: "/tmp/cache/bun",
    npm_config_cache: "/tmp/cache/npm",
    XDG_CACHE_HOME: "/tmp/cache",
    // read by BRIDGE
    JIG_PROXY_PORT: String(SANDBOX.proxyPort),
    JIG_PROXY_SOCKET: PROXY_SOCKET_INSIDE,
  };
  return [
    ["--bind", proxySocket, PROXY_SOCKET_INSIDE],
    ...Object.entries(env).map(([name, value]) => ["--setenv", name, value]),
  ];
}

// home from the user database
function realHome(): string | undefined {
  try {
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

export type SandboxOptions = {
  proxySocket?: string; // a proxy with its own allowed domains (MCP servers)
  env?: Record<string, string>; // added after the env is cleared
  cacheDir?: string; // kept between runs, mounted at /tmp/cache
  mappedFrom?: string | undefined; // sub-agent: the user's folder, mounted read-only
  readable?: string[]; // paths an MCP server's own command names
};

export async function sandboxArgs(
  command: string,
  projectRoot: string,
  network = false,
  options: SandboxOptions = {},
): Promise<string[]> {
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
  // a mount can't be renamed, so .git can't be swapped for one with another config
  const pinned = lstatSync(dotGit, { throwIfNoEntry: false })?.isDirectory()
    ? ["--bind", dotGit, dotGit]
    : [];

  const keptEnv = SANDBOX.keepEnv.flatMap((name) => {
    const value = process.env[name];
    return value === undefined ? [] : [["--setenv", name, value]];
  });

  const flags = [
    ["--ro-bind", "/", "/"], // whole filesystem, read-only
    ["--dev", "/dev"],
    ["--proc", "/proc"],
    ["--tmpfs", "/tmp"], // private, writable, thrown away after
    ...hiddenHomes.map((home) => ["--tmpfs", home]),
    ...readable.map((p) => ["--ro-bind", p, p]),
    ["--bind", projectRoot, projectRoot], // project writable
    pinned,
    ...protectedPaths.map((p) => ["--ro-bind", p, p]),
    ...[...secretsInHome, ...secretsInProject].map(mask),
    // so a write to home fails instead of vanishing with the command
    ...hiddenHomes.map((home) => ["--remount-ro", home]),
    ["--unshare-net"], // no network
    ["--unshare-pid"],
    ["--die-with-parent"],
    ["--new-session"], // blocks typing into the parent terminal
    ["--clearenv"], // drop jig's env
    ...keptEnv,
    ...(network
      ? networkFlags(options.proxySocket ?? SANDBOX.proxySocket)
      : []), // after --tmpfs /tmp and --clearenv, or they would wipe it
    ...Object.entries(options.env ?? {}).map(([name, value]) => [
      "--setenv",
      name,
      value,
    ]),
    ...(options.cacheDir ? [["--bind", options.cacheDir, "/tmp/cache"]] : []),
    ["--chdir", projectRoot],
  ];
  // "bridge" fills $0, so the command lands in $1
  const run = network
    ? ["bash", "-c", BRIDGE, "bridge", command]
    : ["bash", "-c", command];
  return [...flags.flat(), ...run];
}

export type SandboxProblem = { missing: boolean; message: string };

function tryBwrap(args: string[]): Promise<SandboxProblem | undefined> {
  return new Promise((resolve) => {
    execFile("bwrap", args, (error, _stdout, stderr) =>
      resolve(
        error
          ? {
              missing: error.code === "ENOENT",
              message: stderr.trim() || error.message,
            }
          : undefined,
      ),
    );
  });
}

// bwrap can be installed but blocked (e.g. AppArmor userns rules), or fail only on
// this project's mounts, so try both. undefined: the sandbox works
export async function sandboxProblem(
  projectRoot?: string,
): Promise<SandboxProblem | undefined> {
  const problem = await tryBwrap([
    "--ro-bind",
    "/",
    "/",
    "--unshare-net",
    "true",
  ]);
  // listing a whole home folder's secrets takes too long at startup
  if (problem || !projectRoot || isWithin(projectRoot, homedir()))
    return problem;
  try {
    return await tryBwrap(await sandboxArgs("true", projectRoot));
  } catch (error) {
    return { missing: false, message: String(error) };
  }
}

export async function sandboxAvailable(): Promise<boolean> {
  return !(await sandboxProblem());
}

// socat bridges the sandbox's loopback port to the proxy's socket file
export function socatAvailable(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile("socat", ["-V"], (error) => resolve(!error));
  });
}
