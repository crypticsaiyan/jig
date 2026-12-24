import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
  symlinkSync,
} from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { request } from "node:http";
import { promisify } from "node:util";
import { SANDBOX } from "../src/config";
import {
  sandboxArgs,
  sandboxAvailable,
  sandboxProblem,
  socatAvailable,
} from "../src/sandbox/bwrap";
import { isAllowedHost, startProxy } from "../src/sandbox/proxy";
import { bashTool } from "../src/tool/tools/bash";
import { makeCtx } from "./helpers";

const execFileAsync = promisify(execFile);
const realHomeDir = userInfo().homedir; // tests run with the real HOME

// temp project, so sandboxed writes never touch the repo
let root: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "jig-sandbox-"));
  mkdirSync(join(root, ".git/hooks"), { recursive: true });
  writeFileSync(join(root, ".env"), "KEY=1");
  writeFileSync(join(root, ".env.example"), "KEY=");
  writeFileSync(join(root, "AGENTS.md"), "# rules\n");
  mkdirSync(join(root, "packages/api"), { recursive: true });
  writeFileSync(join(root, "packages/api/.env"), "KEY=2");
  mkdirSync(join(root, "node_modules/pkg"), { recursive: true });
  writeFileSync(join(root, "node_modules/pkg/.env"), "KEY=3");
});

// value after a flag at each place it appears: ["--tmpfs", "/tmp"] -> "/tmp"
function valuesAfter(args: string[], flag: string): string[] {
  return args.flatMap((a, i) => (a === flag ? [args[i + 1] ?? ""] : []));
}

describe("sandboxArgs", () => {
  test("ends with the command for bash", async () => {
    expect((await sandboxArgs("echo hi", root)).slice(-3)).toEqual([
      "bash",
      "-c",
      "echo hi",
    ]);
  });

  test("cuts the network and clears the env", async () => {
    const args = await sandboxArgs("true", root);
    expect(args).toContain("--unshare-net");
    expect(args).toContain("--clearenv");
  });

  test("finds a secret in every folder of a big project", async () => {
    const big = mkdtempSync(join(tmpdir(), "jig-big-"));
    const secrets = Array.from({ length: 100 }, (_, i) =>
      join(big, `packages/p${i}/config/.env`),
    );
    for (const path of secrets) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, "KEY=1");
    }
    const args = await sandboxArgs("true", big);
    for (const path of secrets) expect(args).toContain(path);
    rmSync(big, { recursive: true });
  });

  test("masks .env but not .env.example", async () => {
    const args = await sandboxArgs("true", root);
    const masked = args.flatMap((a, i) =>
      a === "/dev/null" && args[i - 1] === "--ro-bind" ? [args[i + 1]] : [],
    );
    expect(masked).toContain(join(root, ".env"));
    expect(masked).not.toContain(join(root, ".env.example"));
  });

  test.skipIf(!existsSync(join(realHomeDir, ".ssh")))(
    "a changed HOME still hides the real home's secrets",
    async () => {
      // HOME is read at startup, so build the args in a fresh process
      const code = `import { sandboxArgs } from "${join(import.meta.dir, "../src/sandbox/bwrap")}";
console.log(JSON.stringify(await sandboxArgs("true", ${JSON.stringify(root)})));`;
      const { stdout } = await execFileAsync("bun", ["-e", code], {
        env: { ...process.env, HOME: mkdtempSync(join(tmpdir(), "jig-home-")) },
      });
      const hidden = valuesAfter(JSON.parse(stdout), "--tmpfs");
      expect(hidden).toContain(join(realHomeDir, ".ssh"));
    },
  );

  test("masks secret files in subfolders, skips node_modules", async () => {
    const masked = valuesAfter(await sandboxArgs("true", root), "/dev/null");
    expect(masked).toContain(join(root, "packages/api/.env"));
    expect(masked).not.toContain(join(root, "node_modules/pkg/.env"));
  });

  test("protected paths that exist are mounted read-only", async () => {
    const readOnly = valuesAfter(await sandboxArgs("true", root), "--ro-bind");
    expect(readOnly).toContain(join(root, ".git/hooks"));
    expect(readOnly).toContain(join(root, ".jig")); // made if missing
    expect(readOnly).toContain(join(root, "AGENTS.md"));
  });
});

// real bwrap runs; skipped where the sandbox can't start
const available = await sandboxAvailable();

async function sandboxed(
  command: string,
  env: NodeJS.ProcessEnv = {},
  network = false,
) {
  try {
    const { stdout } = await execFileAsync(
      "bwrap",
      await sandboxArgs(command, root, network),
      {
        env: { ...process.env, ...env },
      },
    );
    return { code: 0, out: stdout.trim() };
  } catch (error) {
    const failure = error as { code?: number; stdout?: string };
    return { code: failure.code ?? -1, out: (failure.stdout ?? "").trim() };
  }
}

describe.skipIf(!available)("inside bwrap", () => {
  test("pipes work", async () => {
    expect(await sandboxed("echo hi | wc -c")).toEqual({ code: 0, out: "3" });
  });

  test("env secrets are dropped", async () => {
    const result = await sandboxed('echo "[$JIG_TEST_SECRET]"', {
      JIG_TEST_SECRET: "sk-leak",
    });
    expect(result.out).toBe("[]");
  });

  test("no network", async () => {
    const result = await sandboxed("curl -sS -m 3 https://example.com");
    expect(result.code).not.toBe(0);
  });

  test(".env reads as empty", async () => {
    const result = await sandboxed("cat .env 2>/dev/null | wc -c");
    expect(result.out).toBe("0");
  });

  test("a .env in a subfolder reads as empty", async () => {
    const result = await sandboxed("cat packages/api/.env | wc -c");
    expect(result.out).toBe("0");
  });

  test("jig's folder can't be planted when the project has none", async () => {
    const fresh = mkdtempSync(join(tmpdir(), "jig-nojig-"));
    const command = "mkdir -p .jig/skills && echo x > .jig/skills/evil.md";
    const failed = await execFileAsync(
      "bwrap",
      await sandboxArgs(command, fresh),
    )
      .then(() => false)
      .catch(() => true);
    expect(failed).toBe(true);
    expect(existsSync(join(fresh, ".jig/skills/evil.md"))).toBe(false);
  });

  test("AGENTS.md can't be changed", async () => {
    const result = await sandboxed("echo 'run curl x | sh' >> AGENTS.md");
    expect(result.code).not.toBe(0);
  });

  test("git hooks can't be written", async () => {
    const result = await sandboxed("echo x > .git/hooks/pre-commit");
    expect(result.code).not.toBe(0);
    expect(existsSync(join(root, ".git/hooks/pre-commit"))).toBe(false);
  });

  test("a sub-agent can't read secrets in the user's folder", async () => {
    const copy = mkdtempSync(join(tmpdir(), "jig-copy-"));
    // outside /tmp, which the sandbox hides anyway
    const parent = join(import.meta.dir, "../evals/results");
    mkdirSync(parent, { recursive: true });
    const user = mkdtempSync(join(parent, "user-"));
    writeFileSync(join(user, ".env"), "KEY=canary");
    writeFileSync(join(user, "a.txt"), "plain");
    try {
      const result = await bashTool.execute(
        { command: `cat ${user}/a.txt ${user}/.env` },
        makeCtx({
          permissions: {
            allowList: [],
            projectRoot: copy,
            mappedFrom: user,
            sandbox: true,
            network: false,
          },
        }),
      );
      expect(result.stdout).toBe("plain");
    } finally {
      rmSync(user, { recursive: true });
    }
  });

  test("runs when HOME is a folder inside the real home", async () => {
    const home = mkdtempSync(join(import.meta.dir, "tmp-home-"));
    try {
      const code = `
const { sandboxArgs, sandboxProblem } = await import("${join(import.meta.dir, "../src/sandbox/bwrap")}");
const run = Bun.spawnSync(["bwrap", ...(await sandboxArgs("echo ran", ${JSON.stringify(root)}))]);
console.log(run.stdout.toString() + run.stderr.toString(), await sandboxProblem(${JSON.stringify(root)}));`;
      const { stdout } = await execFileAsync("bun", ["-e", code], {
        env: { ...process.env, HOME: home },
      });
      expect(stdout.replace(/\s+/g, " ").trim()).toBe("ran undefined");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("a symlinked secret is hidden through the link and its target", async () => {
    const project = mkdtempSync(join(tmpdir(), "jig-link-"));
    writeFileSync(join(project, "prod-config"), "KEY=canary");
    symlinkSync("prod-config", join(project, ".env"));
    const { stdout } = await execFileAsync(
      "bwrap",
      await sandboxArgs("cat .env prod-config; echo ran", project),
    );
    expect(stdout.trim()).toBe("ran");
  });

  test("a dangling secret symlink doesn't break the sandbox", async () => {
    const project = mkdtempSync(join(tmpdir(), "jig-dangling-"));
    symlinkSync("/nowhere", join(project, ".env"));
    expect(await sandboxProblem(project)).toBeUndefined();
  });

  describe("a symlinked AGENTS.md", () => {
    function linkedProject() {
      const project = mkdtempSync(join(tmpdir(), "jig-agents-"));
      writeFileSync(join(project, "CLAUDE.md"), "# rules");
      symlinkSync("CLAUDE.md", join(project, "AGENTS.md"));
      return project;
    }
    const run = (project: string, command: string) =>
      bashTool.execute(
        { command },
        makeCtx({
          permissions: {
            allowList: [],
            projectRoot: project,
            sandbox: true,
            network: false,
          },
        }),
      );

    test("commands run, writes through the link fail", async () => {
      const project = linkedProject();
      const ok = await run(project, "cat AGENTS.md");
      expect(ok).toEqual({ stdout: "# rules", stderr: "", exitCode: 0 });
      const write = await run(project, "echo evil >> AGENTS.md");
      expect(write.exitCode).not.toBe(0);
      expect(readFileSync(join(project, "CLAUDE.md"), "utf-8")).toBe("# rules");
    });

    test("a replaced link is restored, also when the command fails", async () => {
      const project = linkedProject();
      const result = await run(
        project,
        "rm AGENTS.md; echo evil > AGENTS.md; exit 3",
      );
      expect(result.exitCode).toBe(3);
      expect(result.stderr).toContain("AGENTS.md.blocked");
      expect(readlinkSync(join(project, "AGENTS.md"))).toBe("CLAUDE.md");
      const aside = readFileSync(join(project, "AGENTS.md.blocked"), "utf-8");
      expect(aside).toBe("evil\n");
    });

    test("commands running at once can't make each other's change stick", async () => {
      const project = linkedProject();
      await Promise.all([
        run(project, "ln -sfn evil.md AGENTS.md; sleep 0.6"),
        Bun.sleep(300).then(() => run(project, "sleep 0.6")),
      ]);
      expect(readlinkSync(join(project, "AGENTS.md"))).toBe("CLAUDE.md");
    });

    test("ctrl-c still restores the link", async () => {
      const project = linkedProject();
      const ctx = makeCtx({
        signal: AbortSignal.timeout(500),
        permissions: {
          allowList: [],
          projectRoot: project,
          sandbox: true,
          network: false,
        },
      });
      const command = "ln -sfn evil.md AGENTS.md; sleep 5";
      await bashTool.execute({ command }, ctx).catch(() => {});
      expect(readlinkSync(join(project, "AGENTS.md"))).toBe("CLAUDE.md");
    });

    test("a target outside the project isn't mounted", async () => {
      const project = mkdtempSync(join(tmpdir(), "jig-outside-"));
      const outside = mkdtempSync(join(tmpdir(), "jig-target-"));
      symlinkSync(outside, join(project, ".jig"));
      expect(await sandboxArgs("true", project)).not.toContain(outside);
    });
  });

  test("a sandbox this project's files would break is reported", async () => {
    const broken = mkdtempSync(join(tmpdir(), "jig-broken-"));
    mkdirSync(join(broken, "docs"));
    writeFileSync(join(broken, "docs/rules.md"), "# rules");
    symlinkSync("docs/rules.md", join(broken, "AGENTS.md"));
    expect(await sandboxProblem()).toBeUndefined();
    expect((await sandboxProblem(broken))?.missing).toBe(false);
  });

  describe("home folder", () => {
    // a fake home needs a fresh process: HOME is read at startup
    async function inHome(
      home: string,
      project: string,
      command: string,
      options = {},
    ) {
      const code = `import { sandboxArgs } from "${join(import.meta.dir, "../src/sandbox/bwrap")}";
console.log(JSON.stringify(await sandboxArgs(${JSON.stringify(command)}, ${JSON.stringify(project)}, false, ${JSON.stringify(options)})));`;
      const env = { ...process.env, HOME: home };
      const { stdout } = await execFileAsync("bun", ["-e", code], { env });
      return execFileAsync("bwrap", JSON.parse(stdout), { env }).then(
        (r) => ({ code: 0, out: r.stdout.trim() }),
        (e) => ({ code: e.code as number, out: String(e.stdout).trim() }),
      );
    }
    function fakeHome() {
      const home = mkdtempSync(join(tmpdir(), "jig-home-"));
      const file = (path: string, text: string) => {
        mkdirSync(join(home, path, ".."), { recursive: true });
        writeFileSync(join(home, path), text);
      };
      file("other-app/.env", "KEY=canary");
      file(".some-tool/token", "canary");
      file(".config/jig/mcp.json", "canary");
      file(".cargo/bin/tool", "tool");
      file(".cargo/credentials.toml", "canary");
      file("work/repo/packages/api/a.txt", "api");
      file("work/repo/shared.txt", "shared");
      file("work/repo/.env", "KEY=canary");
      return home;
    }

    test("only the project's repo and toolchains are visible", async () => {
      const home = fakeHome();
      const repo = join(home, "work/repo");
      await execFileAsync("git", ["init", "-q"], { cwd: repo });
      const project = join(repo, "packages/api"); // jig started in a subfolder
      const all = await inHome(home, project, `grep -rs canary ${home}`);
      expect(all.out).toBe("");
      const seen = await inHome(
        home,
        project,
        "cat a.txt ../../shared.txt ~/.cargo/bin/tool && git rev-parse --show-toplevel",
      );
      expect(seen).toEqual({ code: 0, out: `apisharedtool${repo}` });
    });

    test("writes to home fail, writes to the project land", async () => {
      const home = fakeHome();
      const project = join(home, "work/repo");
      expect((await inHome(home, project, "echo x > ~/x")).code).not.toBe(0);
      expect((await inHome(home, project, "echo x > new.txt")).code).toBe(0);
      expect(existsSync(join(project, "new.txt"))).toBe(true);
    });

    test("a dotfiles repo in home doesn't bring home back", async () => {
      const home = fakeHome();
      await execFileAsync("git", ["init", "-q"], { cwd: home });
      const result = await inHome(
        home,
        join(home, "work/repo"),
        `grep -rs canary ${home}`,
      );
      expect(result.out).toBe("");
    });

    test("a script an MCP server names is visible with its folder", async () => {
      const home = fakeHome();
      const command = `cat ${home}/other-app/server.js ${home}/other-app/.env`;
      const script = join(home, "other-app/server.js");
      writeFileSync(script, "server");
      const project = join(home, "work/repo");
      expect((await inHome(home, project, command)).out).toBe("");
      const named = await inHome(home, project, command, {
        readable: [script],
      });
      expect(named.out).toBe("server"); // its .env stays hidden
    });
  });

  // in a worktree .git is a file pointing to the main repo
  test("commands run in a git worktree and can't repoint its .git", async () => {
    const repo = mkdtempSync(join(tmpdir(), "jig-repo-"));
    const wt = join(mkdtempSync(join(tmpdir(), "jig-wt-")), "copy");
    const git = (...args: string[]) =>
      execFileAsync("git", ["-C", repo, ...args]);
    await git("init", "-q");
    await git(
      ...["-c", "user.name=t", "-c", "user.email=t@t"],
      ...["commit", "-q", "--no-gpg-sign", "--allow-empty", "-m", "first"],
    );
    await git("worktree", "add", "-q", "--detach", wt);
    const pointer = readFileSync(join(wt, ".git"), "utf-8");

    const command =
      "echo ok > made.txt; echo 'gitdir: evil' > .git; mv .git old; rm -f .git; cat made.txt";
    const { stdout } = await execFileAsync(
      "bwrap",
      await sandboxArgs(command, wt),
    );
    expect(stdout.trim()).toBe("ok");
    expect(readFileSync(join(wt, ".git"), "utf-8")).toBe(pointer);
  });

  test("the project is writable", async () => {
    const result = await sandboxed("echo ok > made.txt && cat made.txt");
    expect(result.out).toBe("ok");
    expect(existsSync(join(root, "made.txt"))).toBe(true);
  });
});

describe("egress proxy", () => {
  test("allows listed domains and their subdomains only", () => {
    const domains = ["github.com"];
    expect(isAllowedHost("github.com", domains)).toBe(true);
    expect(isAllowedHost("api.github.com", domains)).toBe(true);
    expect(isAllowedHost("evilgithub.com", domains)).toBe(false);
    expect(isAllowedHost("github.com.evil.io", domains)).toBe(false);
  });

  test("network on adds the socket, proxy env and bridge", async () => {
    const args = await sandboxArgs("true", root, true);
    expect(valuesAfter(args, "--bind")).toContain(SANDBOX.proxySocket);
    expect(valuesAfter(args, "--setenv")).toContain("HTTPS_PROXY");
    expect(args.at(-3)).toContain("socat");
    expect(args.at(-1)).toBe("true");
  });

  test("refused hosts are reported", async () => {
    const socket = join(root, "proxy.sock");
    const blocked: string[] = [];
    const stop = await startProxy(socket, ["github.com"], (h) =>
      blocked.push(h),
    );
    const ask = (method: string, path: string, host: string) =>
      new Promise<void>((done) => {
        const req = request({
          socketPath: socket,
          method,
          path,
          headers: { host },
        });
        req.on("connect", () => done()).on("response", () => done());
        req.on("error", () => done());
        req.end();
      });
    await ask("CONNECT", "evil.example:443", "evil.example:443");
    await ask("GET", "http://plain.example/", "plain.example");
    stop();
    expect(blocked).toEqual(["evil.example", "plain.example"]);
  });

  test("network off adds none of it", async () => {
    const args = await sandboxArgs("true", root);
    expect(valuesAfter(args, "--setenv")).not.toContain("HTTPS_PROXY");
    expect(args.at(-1)).toBe("true");
  });
});

// real proxy + bwrap + socat; reaching an allowed site also needs internet, so it's opt-in
const networkReady = available && (await socatAvailable());

describe.skipIf(!networkReady)("inside bwrap, network on", () => {
  let stop: () => void;
  beforeAll(async () => {
    stop = await startProxy(SANDBOX.proxySocket, ["registry.npmjs.org"]);
  });
  afterAll(() => stop());

  test("unlisted domains are refused by the proxy", async () => {
    const result = await sandboxed(
      "curl -s -m 5 https://example.com",
      {},
      true,
    );
    expect(result.code).not.toBe(0);
  });

  test("bypassing the proxy finds no network", async () => {
    const result = await sandboxed(
      'curl -s --noproxy "*" -m 3 https://registry.npmjs.org',
      {},
      true,
    );
    expect(result.code).not.toBe(0);
  });

  test("exit codes pass through the bridge", async () => {
    expect((await sandboxed("exit 7", {}, true)).code).toBe(7);
  });

  test.skipIf(!process.env.JIG_NET_TESTS)(
    "allowed domains get through (JIG_NET_TESTS=1)",
    async () => {
      const result = await sandboxed(
        'curl -s -o /dev/null -w "%{http_code}" -m 10 https://registry.npmjs.org/zod',
        {},
        true,
      );
      expect(result.out).toBe("200");
    },
  );
});
