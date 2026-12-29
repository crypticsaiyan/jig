// a sandboxed command must not get jig's own git, which runs outside, to run anything

import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  collectPatch,
  createWorktree,
  removeWorktree,
} from "../src/agent/worktree";
import { sandboxAvailable } from "../src/sandbox/bwrap";
import { exceptNestedRepos, git } from "../src/util/git";
import { bashTool } from "../src/tool/tools/bash";
import { checkPath } from "../src/permission/path";
import { makeCtx } from "./helpers";

const available = await sandboxAvailable();

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "jig-escape-"));
  const root = join(dir, "project");
  mkdirSync(root);
  sh(
    root,
    "git init -q -b main; git config user.email t@t; git config user.name t; echo x > a; git add a; git commit -qm init",
  );
  return { root, ran: join(dir, "ran") };
}

function sh(cwd: string, command: string) {
  const { exitCode, stderr } = Bun.spawnSync(["sh", "-ec", command], { cwd });
  if (exitCode !== 0) throw new Error(stderr.toString());
}

const run = (root: string, command: string) =>
  bashTool.execute(
    { command },
    makeCtx({
      permissions: {
        allowList: [],
        projectRoot: root,
        sandbox: true,
        network: false,
      },
    }),
  );

async function useWorktree(root: string) {
  const wt = await createWorktree(root, "test");
  await collectPatch(wt);
  await collectPatch(wt);
  await removeWorktree(root, wt);
}

test("the file tools ask before writing in any git folder", () => {
  for (const path of [".git/commondir", ".git/x", "sub/.git/config"])
    expect(checkPath(path, "/project", "write")).toBe("always-ask");
  expect(checkPath(".gitignore", "/tmp", "write")).toBe("allowed");
});

test("hooks in the project don't run for a sub-agent's copy", async () => {
  const { root, ran } = repo();
  sh(
    root,
    `git config core.hooksPath .husky; mkdir .husky; printf '#!/bin/sh\ntouch ${ran}\n' > .husky/post-checkout; chmod +x .husky/post-checkout`,
  );
  await useWorktree(root);
  expect(existsSync(ran)).toBe(false);
});

test("fsmonitor and filters in a nested repo don't run", async () => {
  const { root, ran } = repo();
  sh(
    root,
    `git init -q sub; cd sub; git config user.email t@t; git config user.name t
     echo 1 > f; echo 'f filter=x' > .gitattributes; git add .; git commit -qm s
     git config core.fsmonitor 'touch ${ran};false'; git config filter.x.clean 'touch ${ran}; cat'
     cd ..; git update-index --add --cacheinfo 160000,$(git -C sub rev-parse HEAD),sub
     echo 2 > sub/f; rm -f ${ran}`,
  );
  await useWorktree(root);
  expect(existsSync(ran)).toBe(false);
  // the exclusion is needed: a plain add does run the filter
  await git(["add", "-u"], root);
  expect(existsSync(ran)).toBe(true);
  expect(await exceptNestedRepos((args) => git(args, root))).toHaveLength(1);
});

describe.skipIf(!available)("from the sandbox", () => {
  test("the git folder can't be swapped, and git still works", async () => {
    const { root } = repo();
    const config = readFileSync(join(root, ".git/config"), "utf-8");
    await run(root, "mv .git old; cp -r old .git; echo '[x]' > .git/config");
    expect(readFileSync(join(root, ".git/config"), "utf-8")).toBe(config);
    expect(existsSync(join(root, "old/HEAD"))).toBe(false);
    const ok = await run(
      root,
      "echo y > b && git add b && git commit -qm two && git checkout -qb x && git stash list && git log --oneline | wc -l",
    );
    expect(ok).toMatchObject({ exitCode: 0, stdout: "2\n" });
  });

  test("commands run in a sub-agent's worktree", async () => {
    const { root } = repo();
    const wt = await createWorktree(root, "test");
    const result = await run(wt.path, "git status --short && echo ran");
    expect(result).toMatchObject({ exitCode: 0, stdout: "ran\n" });
    await removeWorktree(root, wt);
  });

  test("a planted commondir or config.worktree is moved aside", async () => {
    const { root } = repo();
    const { stderr } = await run(
      root,
      "echo ../evil > .git/commondir; echo '[x]' > .git/config.worktree",
    );
    expect(stderr).toContain(".git/commondir.blocked");
    expect(existsSync(join(root, ".git/commondir"))).toBe(false);
    expect(existsSync(join(root, ".git/config.worktree"))).toBe(false);
  });

  test("git passwords are hidden, git settings aren't", async () => {
    const home = mkdtempSync(join(tmpdir(), "jig-git-home-"));
    const { root } = repo();
    mkdirSync(join(home, ".config/git"), { recursive: true });
    writeFileSync(join(home, ".config/git/config"), "[user]\n\tname = Me\n");
    writeFileSync(join(home, ".config/git/credentials"), "canary");
    writeFileSync(join(home, ".git-credentials"), "canary");
    const command =
      "cat ~/.config/git/credentials ~/.git-credentials; git config --global user.name";
    const child = Bun.spawnSync(
      [
        "bun",
        "-e",
        `const { sandboxArgs } = await import("${join(import.meta.dir, "../src/sandbox/bwrap")}");
         const r = Bun.spawnSync(["bwrap", ...(await sandboxArgs(${JSON.stringify(command)}, ${JSON.stringify(root)}))]);
         console.log(r.stdout.toString());`,
      ],
      { env: { ...process.env, HOME: home } },
    );
    expect(child.stdout.toString().trim()).toBe("Me");
  });
});

test("a commondir planted by a running MCP server stops the sub-agent", async () => {
  const { root } = repo();
  mkdirSync(join(root, "sub"));
  sh(
    root,
    `cp -r .git ../evil; git config -f ../evil/config core.worktree ${tmpdir()}; echo ../../evil > .git/commondir`,
  );
  for (const folder of [root, join(root, "sub")])
    await expect(createWorktree(folder, "test")).rejects.toThrow("commondir");
});
