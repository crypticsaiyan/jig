// bubblewrap argv for running one bash command in a sandbox:
// whole filesystem read-only, project and /tmp writable, secrets and env hidden, no network

import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { SANDBOX } from "../config";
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

// secret files at any depth (packages/api/.env too); symlinks aren't followed
function findSecrets(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return []; // unreadable folder
  }
  return entries.flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory())
      return SKIP_DIRS.has(entry.name) ? [] : findSecrets(path);
    return isSensitive(path) ? [path] : [];
  });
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
  mappedFrom?: string | undefined; // sub-agent: the user's folder, whose secrets stay visible otherwise
};

export function sandboxArgs(
  command: string,
  projectRoot: string,
  network = false,
  options: SandboxOptions = {},
): string[] {
  // $HOME and the real home differ if HOME was changed
  const homes = new Set([homedir(), REAL_HOME ?? homedir()]);
  const secretsInHome = [...homes]
    .flatMap((home) => SANDBOX.maskedHome.map((p) => join(home, p)))
    .filter((p) => existsSync(p));

  const secretsInProject = [projectRoot, options.mappedFrom].flatMap((dir) =>
    dir ? findSecrets(dir) : [],
  );

  makeProtectedDirs(projectRoot);
  const protectedPaths = PROTECTED.map((p) => join(projectRoot, p)).filter(
    (p) => existsSync(p),
  );
  // in a worktree .git is a file; repointing it would make jig's own git run planted config
  const dotGit = join(projectRoot, ".git");
  if (existsSync(dotGit) && !isDirectory(dotGit)) protectedPaths.push(dotGit);

  const keptEnv = SANDBOX.keepEnv.flatMap((name) => {
    const value = process.env[name];
    return value === undefined ? [] : [["--setenv", name, value]];
  });

  const flags = [
    ["--ro-bind", "/", "/"], // whole filesystem, read-only
    ["--dev", "/dev"],
    ["--proc", "/proc"],
    ["--tmpfs", "/tmp"], // private, writable, thrown away after
    ["--bind", projectRoot, projectRoot], // project writable
    ...protectedPaths.map((p) => ["--ro-bind", p, p]),
    ...[...secretsInHome, ...secretsInProject].map(mask),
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

// runs a tiny real sandbox, since bwrap can be installed but blocked (e.g. AppArmor userns rules)
// undefined: the sandbox works
export function sandboxProblem(): Promise<SandboxProblem | undefined> {
  return new Promise((resolve) => {
    execFile(
      "bwrap",
      ["--ro-bind", "/", "/", "--unshare-net", "true"],
      (error, _stdout, stderr) =>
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

export async function sandboxAvailable(): Promise<boolean> {
  return !(await sandboxProblem());
}

// socat bridges the sandbox's loopback port to the proxy's socket file
export function socatAvailable(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile("socat", ["-V"], (error) => resolve(!error));
  });
}
