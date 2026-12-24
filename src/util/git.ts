// runs git, for worktrees and checkpoints

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { TOOLS } from "../config";

const execFileAsync = promisify(execFile);

type ExecFailure = Error & {
  code?: number | string;
  stdout?: string;
  stderr?: string;
};

// config a sandboxed command may have planted runs programs; jig's own git never does.
// passed on to nested repos too
const SAFE = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];

// throws on failure unless check is false (exit code is then the answer)
export async function git(
  args: string[],
  cwd: string,
  {
    input,
    check = true,
    env,
    signal,
  }: {
    input?: string;
    check?: boolean;
    env?: Record<string, string>;
    signal?: AbortSignal;
  } = {},
): Promise<{ stdout: string; stderr: string; code: number }> {
  let result: { stdout: string; stderr: string; code: number };
  try {
    const running = execFileAsync("git", [...SAFE, ...args], {
      cwd,
      ...(env && { env: { ...process.env, ...env } }),
      maxBuffer: TOOLS.bashMaxBufferBytes,
      ...(signal && { signal }),
    });
    running.child.stdin?.end(input); // patch for git apply, else just closed
    const { stdout, stderr } = await running;
    result = { stdout, stderr, code: 0 };
  } catch (error) {
    const failure = error as ExecFailure;
    if (typeof failure.code !== "number") throw error; // git itself couldn't run
    result = {
      stdout: failure.stdout ?? "",
      stderr: failure.stderr ?? "",
      code: failure.code,
    };
  }
  if (check && result.code !== 0)
    throw new Error(
      `git ${args.find((a) => !a.startsWith("-"))} failed: ${result.stderr.trim()}`,
    );
  return result;
}

// leaves nested repos out of "git add": to compare them, git runs filters from their own config
export async function exceptNestedRepos(
  run: (args: string[]) => Promise<{ stdout: string }>,
): Promise<string[]> {
  const { stdout } = await run(["ls-files", "--stage", "-z"]);
  return stdout
    .split("\0")
    .filter((line) => line.startsWith("160000 "))
    .map(
      (line) => `:(top,exclude,literal)${line.slice(line.indexOf("\t") + 1)}`,
    );
}
