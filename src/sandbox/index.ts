// picks the sandbox for this system: bubblewrap on Linux, Seatbelt on macOS

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { bwrapProblem, sandboxArgs, socatAvailable } from "./bwrap";
import { execGroup, killGroup } from "./group";
import type { SandboxOptions, SandboxProblem } from "./plan";
import { startPortProxy, startProxy } from "./proxy";
import { seatbeltProblem, seatbeltRun } from "./seatbelt";

const execFileAsync = promisify(execFile);

export const IS_MAC = process.platform === "darwin";

// undefined: the sandbox works
export function sandboxProblem(
  projectRoot?: string,
): Promise<SandboxProblem | undefined> {
  return IS_MAC ? seatbeltProblem(projectRoot) : bwrapProblem(projectRoot);
}

export async function sandboxAvailable(): Promise<boolean> {
  return !(await sandboxProblem());
}

// only bubblewrap needs a helper to reach the proxy
export async function networkAvailable(): Promise<boolean> {
  return IS_MAC || (await socatAvailable());
}

type RunOptions = {
  network?: boolean;
  signal?: AbortSignal;
  timeout?: number; // 0: none
  maxBuffer?: number;
};

// runs one command to its end; fails like execFile
export async function runSandboxed(
  command: string,
  projectRoot: string,
  {
    network = false,
    signal = new AbortController().signal,
    timeout = 0,
    maxBuffer = 1024 * 1024,
  }: RunOptions = {},
  sandbox: SandboxOptions = {},
): Promise<{ stdout: string; stderr: string }> {
  const limits = { signal, timeout, maxBuffer };
  if (IS_MAC) {
    const { file, args, env, cwd, cleanup } = await seatbeltRun(
      command,
      projectRoot,
      network,
      sandbox,
    );
    return execGroup(file, args, { ...limits, env, cwd }).finally(cleanup);
  }
  const running = execFileAsync(
    "bwrap",
    await sandboxArgs(command, projectRoot, network, sandbox),
    { ...limits, cwd: projectRoot },
  );
  const { child } = running;
  child.stdin?.end(); // nothing to read: commands waiting for input end now
  try {
    return await running;
  } finally {
    // ctrl-c rejects before the process is gone
    if (child.pid && child.exitCode === null && child.signalCode === null)
      await new Promise((done) => child.once("exit", done));
  }
}

// starts a long-running command (an MCP server)
export async function spawnSandboxed(
  command: string,
  projectRoot: string,
  network: boolean,
  options: SandboxOptions,
): Promise<{ proc: ChildProcess; stop?: () => void }> {
  if (!IS_MAC) {
    const args = await sandboxArgs(command, projectRoot, network, options);
    return { proc: spawn("bwrap", args, { stdio: "pipe" }) };
  }
  const { file, args, env, cwd, cleanup } = await seatbeltRun(
    command,
    projectRoot,
    network,
    options,
  );
  const proc = spawn(file, args, { env, cwd, stdio: "pipe", detached: true });
  const stop = () => {
    killGroup(proc);
    cleanup();
  };
  proc.once("exit", stop);
  return { proc, stop };
}

// the proxy sandboxed commands use; pass `options` on to the sandbox
export async function openProxy(
  socketPath: string,
  domains: string[],
  onBlocked?: (host: string) => void,
): Promise<{
  options: Pick<SandboxOptions, "proxySocket" | "proxyPort">;
  stop: () => void;
}> {
  if (IS_MAC) {
    const { port, stop } = await startPortProxy(domains, onBlocked);
    return { options: { proxyPort: port }, stop };
  }
  const stop = await startProxy(socketPath, domains, onBlocked);
  return { options: { proxySocket: socketPath }, stop };
}
