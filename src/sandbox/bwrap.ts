// bubblewrap argv for running one bash command in a sandbox:
// filesystem read-only, project and /tmp writable, home, secrets and env hidden, no network

import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { SANDBOX } from "../config";
import { isWithin } from "./home";
import { sandboxPlan, type SandboxOptions, type SandboxProblem } from "./plan";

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

export async function sandboxArgs(
  command: string,
  projectRoot: string,
  network = false,
  options: SandboxOptions = {},
): Promise<string[]> {
  const {
    hiddenHomes,
    readable,
    secretsInHome,
    secretsInProject,
    protectedPaths,
    gitFolder,
    env,
  } = await sandboxPlan(projectRoot, options);
  // a mount can't be renamed, so .git can't be swapped for one with another config
  const pinned = gitFolder ? ["--bind", gitFolder, gitFolder] : [];
  const keptEnv = Object.entries(env).map((entry) => ["--setenv", ...entry]);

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
export async function bwrapProblem(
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

// socat bridges the sandbox's loopback port to the proxy's socket file
export function socatAvailable(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile("socat", ["-V"], (error) => resolve(!error));
  });
}
