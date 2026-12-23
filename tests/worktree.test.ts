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
  applyChanges,
  createWorktree,
  isGitRepo,
  removeWorktree,
} from "../src/agent/worktree";

function sh(cmd: string[], cwd: string): string {
  const result = Bun.spawnSync(cmd, { cwd });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString();
}

// a throwaway repo with one commit: f.txt (5 lines) and g.txt
function repo(): string {
  const root = mkdtempSync(join(tmpdir(), "jig-wt-test-"));
  sh(["git", "init", "-q", "-b", "main"], root);
  sh(["git", "config", "user.email", "t@t"], root);
  sh(["git", "config", "user.name", "t"], root);
  writeFileSync(join(root, "f.txt"), "a\nb\nc\nd\ne\n");
  writeFileSync(join(root, "g.txt"), "g\n");
  sh(["git", "add", "."], root);
  sh(["git", "commit", "-qm", "init"], root);
  return root;
}

const read = (dir: string, file: string) =>
  readFileSync(join(dir, file), "utf-8");
const edit = (dir: string, file: string, from: string, to: string) =>
  writeFileSync(
    join(dir, file),
    read(dir, file).replace(from, () => to),
  );

describe("worktree", () => {
  test("needs a git repo with a commit", async () => {
    expect(await isGitRepo(repo())).toBe(true);
    expect(await isGitRepo(mkdtempSync(join(tmpdir(), "jig-nogit-")))).toBe(
      false,
    );
  });

  test("git can't start: not a repo, no crash", async () => {
    // same spawn error (ENOENT) as git not installed
    expect(await isGitRepo(join(tmpdir(), "jig-missing-dir"))).toBe(false);
  });

  test("starts from the user's current state, uncommitted edits included", async () => {
    const root = repo();
    edit(root, "f.txt", "a\n", "A-user\n");
    mkdirSync(join(root, "node_modules"));
    const wt = await createWorktree(root, "t");
    expect(read(wt.path, "f.txt")).toStartWith("A-user\n");
    expect(existsSync(join(wt.path, "node_modules"))).toBe(true); // linked for tests
    expect(sh(["git", "status", "--short"], root)).toBe(" M f.txt\n"); // user's folder untouched
  });

  test("new files the user hasn't added are in the copy, and edits to them come back", async () => {
    const root = repo();
    writeFileSync(join(root, ".gitignore"), "ignored.txt\n");
    writeFileSync(join(root, "ignored.txt"), "x");
    writeFileSync(join(root, ".env"), "KEY=canary");
    writeFileSync(join(root, "big.bin"), Buffer.alloc(1024 * 1024 + 1));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src/new file é.ts"), "one\ntwo\n");
    writeFileSync(join(root, "same.txt"), "same\n");
    writeFileSync(join(root, "staged.txt"), "staged\n");
    sh(["git", "add", "staged.txt"], root);
    const status = () => sh(["git", "status", "--short", "-uall"], root);
    const before = status();

    const wt = await createWorktree(root, "t");
    expect(status()).toBe(before);
    expect(read(wt.path, "same.txt")).toBe("same\n");
    expect(read(wt.path, "staged.txt")).toBe("staged\n");
    for (const file of ["ignored.txt", ".env", "big.bin"])
      expect([file, existsSync(join(wt.path, file))]).toEqual([file, false]);

    edit(wt.path, "src/new file é.ts", "two", "agent");
    const result = await applyChanges(root, wt);
    expect(result.conflicts).toEqual([]);
    expect(result.applied).toEqual(["src/new file é.ts"]);
    expect(read(root, "src/new file é.ts")).toBe("one\nagent\n");
    expect(status()).toBe(before); // still untracked, nothing staged
  });

  test("agent changes land in the user's folder, nothing staged", async () => {
    const root = repo();
    mkdirSync(join(root, "node_modules"));
    const wt = await createWorktree(root, "t");
    edit(wt.path, "f.txt", "e\n", "E-agent\n");
    writeFileSync(join(wt.path, "new.txt"), "new\n");
    edit(root, "f.txt", "a\n", "A-user\n"); // user keeps working meanwhile, elsewhere in the file

    const result = await applyChanges(root, wt);
    expect(result.conflicts).toEqual([]);
    expect(result.applied.sort()).toEqual(["f.txt", "new.txt"]);
    expect(read(root, "f.txt")).toBe("A-user\nb\nc\nd\nE-agent\n");
    expect(read(root, "new.txt")).toBe("new\n");
    expect(sh(["git", "diff", "--cached", "--name-only"], root)).toBe("");
  });

  test("same line changed on both sides: conflict markers, other files still applied", async () => {
    const root = repo();
    const wt = await createWorktree(root, "t");
    edit(wt.path, "f.txt", "e\n", "E-agent\n");
    edit(wt.path, "g.txt", "g\n", "G-agent\n");
    edit(root, "f.txt", "e\n", "E-user\n");

    const result = await applyChanges(root, wt);
    expect(result.conflicts).toEqual(["f.txt"]);
    expect(result.applied).toEqual(["g.txt"]);
    expect(read(root, "f.txt")).toContain("<<<<<<<");
    expect(read(root, "f.txt")).toContain("E-user");
    expect(read(root, "f.txt")).toContain("E-agent");
    expect(read(root, "g.txt")).toBe("G-agent\n");
  });

  test("jig started in a subfolder: the agent gets the same subfolder", async () => {
    const top = repo();
    mkdirSync(join(top, "app"));
    writeFileSync(join(top, "app/main.ts"), "old\n");
    sh(["git", "add", "."], top);
    sh(["git", "commit", "-qm", "app"], top);
    const root = join(top, "app"); // jig's project folder

    const wt = await createWorktree(root, "t");
    expect(read(wt.path, "main.ts")).toBe("old\n");
    writeFileSync(join(wt.path, "notes.txt"), "from agent\n");

    const result = await applyChanges(root, wt);
    expect(result.applied).toEqual(["app/notes.txt"]);
    expect(read(root, "notes.txt")).toBe("from agent\n");
    expect(existsSync(join(top, "notes.txt"))).toBe(false);
  });

  test("no changes: nothing applied", async () => {
    const root = repo();
    const wt = await createWorktree(root, "t");
    expect(await applyChanges(root, wt)).toEqual({
      applied: [],
      conflicts: [],
    });
  });

  test("several at once, then removed", async () => {
    const root = repo();
    const wts = await Promise.all(
      [1, 2, 3].map((n) => createWorktree(root, `p${n}`)),
    );
    await Promise.all(
      wts.map((wt, i) => {
        writeFileSync(join(wt.path, `agent${i}.txt`), `${i}\n`);
        return applyChanges(root, wt);
      }),
    );
    for (const i of [0, 1, 2])
      expect(read(root, `agent${i}.txt`)).toBe(`${i}\n`);

    await Promise.all(wts.map((wt) => removeWorktree(root, wt)));
    for (const wt of wts) expect(existsSync(wt.path)).toBe(false);
    expect(
      sh(["git", "worktree", "list"], root).trim().split("\n"),
    ).toHaveLength(1);
  });
});
