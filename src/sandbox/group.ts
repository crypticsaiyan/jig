// runs a command in its own process group, so nothing it started outlives it
// (macOS has no process namespaces; Bun's execFile ignores `detached`)

import { spawn, type ChildProcess } from "node:child_process";

const PIPE_GRACE_MS = 1000; // a process that left the group can hold the pipes open

type Options = {
  cwd: string;
  env: Record<string, string>;
  signal: AbortSignal;
  timeout: number; // 0: none
  maxBuffer: number;
};

export function killGroup(child: ChildProcess) {
  try {
    if (child.pid) process.kill(-child.pid, "SIGKILL");
  } catch {} // already gone
}

// fails with the same error fields as execFile
export function execGroup(
  file: string,
  args: string[],
  { cwd, env, signal, timeout, maxBuffer }: Options,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error("The operation was aborted"));
    const child = spawn(file, args, {
      cwd,
      env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let failure: { message: string; killed?: boolean } | undefined;
    const stop = (reason: typeof failure) => {
      failure ??= reason;
      killGroup(child);
    };
    const collect = (stream: NodeJS.ReadableStream) => {
      const chunks: Buffer[] = [];
      let size = 0;
      stream.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBuffer) stop({ message: "maxBuffer length exceeded" });
        else chunks.push(chunk);
      });
      return () => Buffer.concat(chunks).toString("utf-8");
    };
    const stdout = collect(child.stdout);
    const stderr = collect(child.stderr);

    const abort = () => stop({ message: "The operation was aborted" });
    signal.addEventListener("abort", abort, { once: true });
    const timer = timeout
      ? setTimeout(() => stop({ message: "timed out", killed: true }), timeout)
      : undefined;

    let grace: ReturnType<typeof setTimeout> | undefined;
    let finished = false;
    const finish = (code: number | null, killedBy: string | null) => {
      if (finished) return;
      finished = true;
      clearTimeout(grace);
      child.stdout.destroy();
      child.stderr.destroy();
      const output = { stdout: stdout(), stderr: stderr() };
      if (!failure && code === 0) return resolve(output);
      const error = new Error(failure?.message ?? `exit code ${code}`);
      reject(
        Object.assign(error, output, {
          killed: failure?.killed ?? false,
          ...(failure ? {} : { code, signal: killedBy }),
        }),
      );
    };
    child.once("error", (error) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      finished = true;
      reject(error);
    });
    child.once("exit", (code, killedBy) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      killGroup(child); // background jobs
      grace = setTimeout(() => finish(code, killedBy), PIPE_GRACE_MS);
    });
    child.once("close", finish);
  });
}
