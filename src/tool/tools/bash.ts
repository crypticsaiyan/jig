import type { RunContext } from "../../loop/types";
import type { Tool } from "../types";
import { promisify } from "node:util";
import { exec } from "node:child_process";
import z from "zod";
import { SANDBOX, TOOLS } from "../../config";
import { IS_MAC, runSandboxed } from "../../sandbox";
import { guardLinks } from "../../sandbox/links";

const execAsync = promisify(exec);

type ExecFailure = Error & {
  killed?: boolean;
  code?: number | string;
  signal?: string | null;
  stdout?: string;
  stderr?: string;
};

// what a command sees differs: Linux hides by mounting, macOS by refusing access
const SANDBOX_NOTES = IS_MAC
  ? {
      writable: "$TMPDIR (not /tmp)",
      secrets: "can't be read",
      extra: " Local servers can't be started or reached inside it.",
    }
  : { writable: "/tmp", secrets: "read as empty", extra: "" };

async function run(
  command: string,
  sandboxed: boolean,
  ctx: RunContext,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const options = {
    signal: ctx.signal,
    maxBuffer: TOOLS.bashMaxBufferBytes,
    timeout: TOOLS.bashTimeoutMs,
  };
  const { projectRoot, network, mappedFrom } = ctx.permissions;
  try {
    if (sandboxed) {
      const result = await runSandboxed(
        command,
        projectRoot,
        { ...options, network },
        { mappedFrom },
      );
      return { ...result, exitCode: 0 };
    }
    const running = execAsync(command, { ...options, cwd: projectRoot });
    running.child.stdin?.end(); // nothing to read: commands waiting for input end now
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
  }
}

export const bashTool: Tool<
  { command: z.ZodString; unsandboxed: z.ZodOptional<z.ZodBoolean> },
  { stdout: string; stderr: string; exitCode: number }
> = {
  name: "bash",
  // a getter: /config can change the timeout
  get description() {
    return `Run a shell command in the project directory. Returns stdout, stderr and exitCode; a failing command (non-zero exitCode) still returns its output, so read stderr to fix the problem. Use it for search (grep, find, ls), running tests, typecheck and other non-interactive commands. Output is truncated if long, so narrow the command (head, grep, wc). No interactive commands; stdin is closed and commands are killed after ${TOOLS.bashTimeoutMs / 1000}s, so don't start servers or watch modes. Commands run in a sandbox when available: the project and ${SANDBOX_NOTES.writable} are writable, the rest of the filesystem is read-only, the home folder shows only this project and installed toolchains, secret files (.env files anywhere in the project, keys, cloud credentials) ${SANDBOX_NOTES.secrets}, jig's environment variables are cleared, and the only network is HTTPS to ${SANDBOX.allowedDomains.join(", ")} (when available), enough for package installs and git clone over https.${SANDBOX_NOTES.extra} Pipes and chaining are fine inside it. Without the sandbox, pipes, chaining and redirects need user approval, so prefer simple commands. If a command needs other sites, git over ssh, git push, files outside the project, or the real values in .env (for example tests or scripts that fail because a key or URL is missing), set unsandboxed: true; the user is asked first.`;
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
