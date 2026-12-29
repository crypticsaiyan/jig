// macOS sandbox: a Seatbelt profile for sandbox-exec
// the last matching rule wins, so the order below matters

import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { SANDBOX } from "../config";
import { isWithin } from "./home";
import { protectedLinks } from "./links";
import { sandboxPlan, type SandboxOptions, type SandboxProblem } from "./plan";

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

// no Keychain, launchd, Apple events or LaunchServices: they act outside the sandbox
const SERVICES = [
  "com.apple.bsd.dirhelper",
  "com.apple.logd",
  "com.apple.system.logger",
  "com.apple.system.notification_center",
  "com.apple.system.opendirectoryd.libinfo",
  "com.apple.system.opendirectoryd.membership",
];

// only what tools need
const SYSCTLS = [
  "kern.argmax",
  "kern.boottime",
  "kern.hostname",
  "kern.iossupportversion",
  "kern.maxfiles",
  "kern.maxfilesperproc",
  "kern.maxproc",
  "kern.ngroups",
  "kern.osproductversion",
  "kern.osrelease",
  "kern.ostype",
  "kern.osvariant_status",
  "kern.osversion",
  "kern.secure_kernel",
  "kern.tcsm_available",
  "kern.usrstack64",
  "kern.version",
  "kern.willshutdown",
  "security.mac.lockdown_mode_state",
  "sysctl.proc_cputype",
  "sysctl.proc_translated",
  "vm.loadavg",
];
const SYSCTL_PREFIXES = ["hw.", "machdep.cpu."];

const quote = (s: string) =>
  `"${s.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
const literal = (path: string) => `(literal ${quote(path)})`;
const subpath = (path: string) => `(subpath ${quote(path)})`;

// a rule without filters would match everything
function rule(action: string, filters: string[]): string[] {
  return filters.length > 0 ? [`(${action} ${filters.join(" ")})`] : [];
}

// Seatbelt compares real paths: /tmp is /private/tmp. a link itself is kept
function realParent(path: string): string {
  return join(realpathSync(dirname(path)), basename(path));
}

function parents(path: string): string[] {
  const parent = dirname(path);
  return parent === path ? [] : [parent, ...parents(parent)];
}

const unique = (paths: string[]) => [...new Set(paths)];

// (deny default) leaves process-info open, and it shows other processes' env
const BASE = `(version 1)
(deny default)
(allow process-exec* process-fork)
(allow signal (target same-sandbox))
(deny process-info*)
(allow process-info* (target self))
(allow sysctl-read ${[
  ...SYSCTLS.map((name) => `(sysctl-name "${name}")`),
  ...SYSCTL_PREFIXES.map((name) => `(sysctl-name-prefix "${name}")`),
].join(" ")})
(allow mach-lookup ${SERVICES.map((name) => `(global-name "${name}")`).join(" ")})
(allow ipc-posix-sem)
(allow file-read* file-map-executable)
(allow file-write* (literal "/dev/null") (literal "/dev/zero") (literal "/dev/dtracehelper") (literal "/dev/stdout") (literal "/dev/stderr") (subpath "/dev/fd"))
(allow file-ioctl (literal "/dev/dtracehelper"))
(deny file-read* (regex #"^/dev/tty"))`; // the user's terminal

type ProfileInput = {
  plan: Awaited<ReturnType<typeof sandboxPlan>>;
  projectRoot: string;
  links: string[]; // protected paths that are symlinks
  hiddenTemp: string[];
  writable: string[]; // besides the project
  port?: number | undefined; // the proxy's
};

// all paths must be real
export function seatbeltProfile({
  plan,
  projectRoot,
  links,
  hiddenTemp,
  writable,
  port,
}: ProfileInput): string {
  const readable = unique(plan.readable);
  const opened = [...readable, projectRoot, ...writable];
  const secrets = unique([...plan.secretsInHome, ...plan.secretsInProject]);
  const locked = unique([...plan.protectedPaths, ...links]);
  // renaming a folder above would move a locked path out from under its rule
  const pinned = unique(
    [
      ...locked,
      ...secrets,
      ...(plan.gitFolder ? [join(plan.gitFolder, "x")] : []),
    ]
      .flatMap(parents)
      .filter((path) => isWithin(projectRoot, path)),
  );
  return [
    BASE,
    ...rule("deny file-read* file-write*", [
      ...unique([...hiddenTemp, ...plan.hiddenHomes]).map(subpath),
    ]),
    // tools walk down to a path, so the folders above can be looked up, not listed
    ...rule(
      "allow file-read-metadata",
      unique([...plan.hiddenHomes, ...opened.flatMap(parents)]).map(literal),
    ),
    ...rule("allow file-read*", readable.map(subpath)),
    ...rule(
      "allow file-read* file-write*",
      [projectRoot, ...writable].map(subpath),
    ),
    ...rule("deny file-write*", locked.map(subpath)),
    ...rule("deny file-write-unlink", pinned.map(literal)),
    // these don't exist yet; any case, since macOS ignores it
    ...(plan.gitFolder
      ? [
          `(deny file-write* (require-all ${subpath(plan.gitFolder)} (regex #"/\\.[gG][iI][tT]/([cC][oO][mM][mM][oO][nN][dD][iI][rR]|[cC][oO][nN][fF][iI][gG]\\.[wW][oO][rR][kK][tT][rR][eE][eE])$")))`,
        ]
      : []),
    ...rule("deny file-read* file-write*", secrets.map(subpath)),
    ...(port === undefined
      ? []
      : [
          `(allow network-outbound (remote ip "localhost:${port}"))`,
          `(allow mach-lookup (global-name "com.apple.SystemConfiguration.configd"))`,
        ]),
  ].join("\n");
}

export type SeatbeltRun = {
  file: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
  cleanup: () => void; // removes the command's temp folder
};

export async function seatbeltRun(
  command: string,
  root: string,
  network = false,
  options: SandboxOptions = {},
): Promise<SeatbeltRun> {
  const projectRoot = realpathSync(root);
  const plan = await sandboxPlan(projectRoot, {
    ...options,
    mappedFrom: options.mappedFrom && realpathSync(options.mappedFrom),
    readable: (options.readable ?? []).map((path) => realpathSync(path)),
  });
  const temp = realpathSync(tmpdir());
  const own = mkdtempSync(join(temp, "jig-cmd-"));
  const cleanup = () => {
    try {
      rmSync(own, { recursive: true, force: true });
    } catch {} // read-only leftovers; macOS clears its temp folder itself
  };
  try {
    const cache = options.cacheDir
      ? realpathSync(options.cacheDir)
      : join(own, "cache");
    mkdirSync(cache, { recursive: true });
    const port = network ? (options.proxyPort ?? SANDBOX.proxyPort) : undefined;
    const profile = seatbeltProfile({
      plan,
      projectRoot,
      links: protectedLinks(projectRoot).map(({ path }) => realParent(path)),
      hiddenTemp: unique([realpathSync("/tmp"), temp]),
      writable: [own, cache],
      port,
    });
    const proxyUrl = `http://127.0.0.1:${port}`;
    const env = {
      ...plan.env,
      TMPDIR: own,
      XDG_CACHE_HOME: cache,
      BUN_INSTALL_CACHE_DIR: join(cache, "bun"),
      npm_config_cache: join(cache, "npm"),
      BUN_OPTIONS: "--no-env-file", // bun quits when it may not read .env
      GOCACHE: join(cache, "go-build"), // go ignores XDG_CACHE_HOME here
      ...(port === undefined
        ? {}
        : {
            HTTPS_PROXY: proxyUrl,
            HTTP_PROXY: proxyUrl,
            https_proxy: proxyUrl,
            http_proxy: proxyUrl,
          }),
      ...options.env,
    };
    return {
      file: SANDBOX_EXEC,
      args: ["-p", profile, "bash", "-c", command],
      env,
      cwd: projectRoot,
      cleanup,
    };
  } catch (error) {
    cleanup();
    throw error;
  }
}

function trySandbox(
  args: string[],
  options: { env?: Record<string, string>; cwd?: string } = {},
): Promise<SandboxProblem | undefined> {
  return new Promise((resolve) => {
    execFile(SANDBOX_EXEC, args, options, (error, _stdout, stderr) =>
      resolve(
        error
          ? {
              missing: error.code === "ENOENT",
              message: String(stderr).trim() || error.message,
            }
          : undefined,
      ),
    );
  });
}

export async function seatbeltProblem(
  projectRoot?: string,
): Promise<SandboxProblem | undefined> {
  const problem = await trySandbox(["-p", BASE, "/usr/bin/true"]);
  // listing a whole home folder's secrets takes too long at startup
  if (problem || !projectRoot || isWithin(projectRoot, homedir()))
    return problem;
  try {
    const { args, env, cwd, cleanup } = await seatbeltRun("true", projectRoot);
    return await trySandbox(args, { env, cwd }).finally(cleanup);
  } catch (error) {
    return { missing: false, message: String(error) };
  }
}
