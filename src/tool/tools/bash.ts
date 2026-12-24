import type { RunContext } from "../../loop/types";
import type { Tool } from "../types";
import { promisify } from "node:util";
import { exec, execFile, type ChildProcess } from "node:child_process";
import z from "zod";
import { SANDBOX, TOOLS } from "../../config";
import { sandboxArgs } from "../../sandbox/bwrap";
import { guardLinks } from "../../sandbox/links";

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

type ExecFailure = Error & {
  killed?: boolean;
  code?: number | string;
  signal?: string | null;
  stdout?: string;
  stderr?: string;
};

// ctrl-c rejects before the process is gone
async function exited(child: ChildProcess) {
  if (child.pid && child.exitCode === null && child.signalCode === null)
    await new Promise((done) => child.once("exit", done));
}

async function run(
  command: string,
  sandboxed: boolean,
  ctx: RunContext,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const options = {
    signal: ctx.signal,
    maxBuffer: TOOLS.bashMaxBufferBytes,
    timeout: TOOLS.bashTimeoutMs,
    cwd: ctx.permissions.projectRoot,
  };
  let child: ChildProcess | undefined;
  try {
    const running = sandboxed
      ? execFileAsync(
          "bwrap",
          await sandboxArgs(
            command,
            ctx.permissions.projectRoot,
            ctx.permissions.network,
            { mappedFrom: ctx.permissions.mappedFrom },
          ),
          options,
        )
      : execAsync(command, options);
    child = running.child;
    child.stdin?.end(); // nothing to read: commands waiting for input end now
    const { stdout, stderr } = await running;
    return { stdout, stderr, exitCode: 0 };
  } catch (error) {
    const failure = error as ExecFailure;
    // killed by our timeout (ctrl-c aborts instead and is rethrown below)
    if (failure.killed && !ctx.signal.aborted) {
      return {
        stdout: failure.stdout ?? "",
        stderr: `${failure.stderr ?? ""}\n[jig: killed after ${TOOLS.bashTimeoutMs / 1000}s. Don't run watch modes, servers or other commands that keep running]`,
        exitCode: 124,
      };
    }
    if (typeof failure.code === "number") {
      return {
        stdout: failure.stdout ?? "",
        stderr: failure.stderr ?? "",
        exitCode: failure.code,
      };
    }

    const reason = failure.signal
      ? `killed by ${failure.signal}`
      : (failure.message ?? String(error));
    throw new Error(`Bash execution failed: ${reason}`);
  } finally {
    if (sandboxed && child) await exited(child);
  }
}

export const bashTool: Tool<
  { command: z.ZodString; unsandboxed: z.ZodOptional<z.ZodBoolean> },
  { stdout: string; stderr: string; exitCode: number }
> = {
  name: "bash",
  // a getter: /config can change the timeout
  get description() {
    return `Run a shell command in the project directory. Returns stdout, stderr and exitCode; a failing command (non-zero exitCode) still returns its output, so read stderr to fix the problem. Use it for search (grep, find, ls), running tests, typecheck and other non-interactive commands. Output is truncated if long, so narrow the command (head, grep, wc). No interactive commands; stdin is closed and commands are killed after ${TOOLS.bashTimeoutMs / 1000}s, so don't start servers or watch modes. Commands run in a sandbox when available: the project and /tmp are writable, the rest of the filesystem is read-only, the home folder shows only this project and installed toolchains, secret files (.env files anywhere in the project, keys, cloud credentials) read as empty, jig's environment variables are cleared, and the only network is HTTPS to ${SANDBOX.allowedDomains.join(", ")} (when available), enough for package installs and git clone over https. Pipes and chaining are fine inside it. Without the sandbox, pipes, chaining and redirects need user approval, so prefer simple commands. If a command needs other sites, git over ssh, git push, files outside the project, or the real values in .env (for example tests or scripts that fail because a key or URL is missing), set unsandboxed: true; the user is asked first.`;
  },
  parameters: z.object({
    command: z.string().describe("single non-interactive shell command to run"),
    unsandboxed: z
      .boolean()
      .optional()
      .describe(
        "run outside the sandbox; only for network access, files outside the project, or real .env values",
      ),
  }),
  getPermissionKey: ({ command, unsandboxed }) => ({
    kind: unsandboxed ? "bash-unsandboxed" : "bash",
    value: command,
  }),
  execute: async ({ command, unsandboxed }, ctx) => {
    if (!ctx.permissions.sandbox || unsandboxed)
      return run(command, false, ctx);
    const checkLinks = guardLinks(ctx.permissions.projectRoot);
    let warnings: string[] = [];
    const result = await run(command, true, ctx).finally(() => {
      warnings = checkLinks();
    });
    if (warnings.length > 0)
      result.stderr = [result.stderr, ...warnings].filter(Boolean).join("\n");
    return result;
  },
};
