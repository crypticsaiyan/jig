import { describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const SRC = join(import.meta.dir, "../src");

// a project that is also the user's own git repo, with one commit
async function project(): Promise<{ root: string; home: string }> {
  const root = mkdtempSync(join(tmpdir(), "jig-cp-"));
  const home = mkdtempSync(join(tmpdir(), "jig-cp-home-"));
  writeFileSync(join(root, "a.txt"), "original a\n");
  writeFileSync(join(root, ".env"), "SECRET=1\n");
  writeFileSync(join(root, "b.txt"), "original b\n");
  mkdirSync(join(root, "node_modules"));
  writeFileSync(join(root, "node_modules/dep.js"), "dep\n");
  const git = (...args: string[]) => execFileAsync("git", args, { cwd: root });
  await git("init", "-q");
  await git("add", "a.txt", "b.txt");
  await git(
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@t",
    "commit",
    "-qm",
    "init",
  );
  return { root, home };
}

// session paths come from cwd and the shadow repo from HOME, so run in a fresh process
async function inProject(root: string, home: string, code: string) {
  const { stdout } = await execFileAsync("bun", ["-e", code], {
    cwd: root,
    env: { ...process.env, HOME: home },
  });
  return JSON.parse(stdout.trim().split("\n").at(-1)!);
}

const read = (root: string, file: string) =>
  readFileSync(join(root, file), "utf-8");

describe("checkpoints", () => {
  test("restore brings back edited, deleted and new files", async () => {
    const { root, home } = await project();
    const userGit = async (...args: string[]) =>
      (await execFileAsync("git", args, { cwd: root })).stdout;
    const statusBefore = await userGit("status", "--porcelain");

    const files = await inProject(
      root,
      home,
      `
import { rmSync, writeFileSync } from "node:fs";
import { restore, snapshot } from "${SRC}/checkpoint/shadow";
const session = ".jig/sessions/none.json";
const id = await snapshot(process.cwd(), session);
// what an agent turn might do, through bash or file tools
writeFileSync("a.txt", "changed a\\n");
rmSync("b.txt");
writeFileSync("c.txt", "new c\\n");
writeFileSync("node_modules/dep.js", "changed dep\\n");
const end = await snapshot(process.cwd(), session);
console.log(JSON.stringify((await restore(process.cwd(), { from: end, to: id }, session)).files));
`,
    );

    expect(files.sort()).toEqual(["a.txt", "b.txt", "c.txt"]);
    expect(read(root, "a.txt")).toBe("original a\n");
    expect(read(root, "b.txt")).toBe("original b\n");
    expect(existsSync(join(root, "c.txt"))).toBe(false);
    expect(read(root, "node_modules/dep.js")).toBe("changed dep\n"); // never snapshotted
    // secrets never reach the shadow repo
    const shadows = join(home, ".cache/jig/checkpoints");
    const [shadow] = readdirSync(shadows);
    const { stdout: stored } = await execFileAsync("git", [
      `--git-dir=${join(shadows, shadow!)}`,
      "ls-tree",
      "-r",
      "--name-only",
      "HEAD",
    ]);
    expect(stored.split("\n")).toContain("a.txt");
    expect(stored.split("\n")).not.toContain(".env");
    // the user's own repo saw nothing
    expect(await userGit("status", "--porcelain")).toBe(statusBefore);
    expect((await userGit("rev-list", "--count", "HEAD")).trim()).toBe("1");
    expect(await userGit("stash", "list")).toBe("");
  });

  test("undo and redo move files and conversation together", async () => {
    const { root, home } = await project();

    const steps = await inProject(
      root,
      home,
      `
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { snapshot } from "${SRC}/checkpoint/shadow";
import { redoTurn, undoTurn } from "${SRC}/checkpoint/undo";
import { createSession, saveSession, sessionPath } from "${SRC}/session/store";
const root = process.cwd();
const state = (n) => {
  const messages = Array.from({ length: n }, (_, i) => ({ type: "user", content: "turn " + (i + 1) }));
  return { messages, view: messages, summary: { type: "assistant", content: "" }, summarizedUpTo: -1, lastPromptTokens: 0 };
};
// two turns, each snapshotted first, like runTurn does
let s = createSession("");
for (const n of [1, 2]) {
  s.checkpoints = [...(s.checkpoints ?? []), await snapshot(root, sessionPath(s))];
  writeFileSync("a.txt", "turn " + n + "\\n");
  s.state = state(n);
  await saveSession(s);
}
const look = (r) => r && ({ a: readFileSync("a.txt", "utf-8"), messages: r.session.state?.messages.length ?? 0, files: r.files });
// a shell or editor sitting in the folder must keep seeing it: same folder, file always there
const folder = statSync(".jig/sessions").ino;
s.name = "Renamed chat";
s.model = "test/new-model";
const steps = [];
for (const step of ["undo", "undo", "undo", "redo", "redo", "redo"]) {
  const r = step === "undo" ? await undoTurn(s, root) : await redoTurn(s, root);
  steps.push(r ? look(r) : null);
  if (r) s = r.session;
  if (statSync(".jig/sessions").ino !== folder || !existsSync(sessionPath(s))) steps.push("session folder replaced");
  if (s.name !== "Renamed chat" || s.model !== "test/new-model") steps.push("session preferences rewound");
}
console.log(JSON.stringify(steps));
`,
    );

    expect(steps).toEqual([
      { a: "turn 1\n", messages: 1, files: ["a.txt"] },
      { a: "original a\n", messages: 0, files: ["a.txt"] },
      null, // nothing left to undo
      { a: "turn 1\n", messages: 1, files: ["a.txt"] },
      { a: "turn 2\n", messages: 2, files: ["a.txt"] },
      null, // nothing left to redo
    ]);
  });
  test("undo in one chat never touches another chat's session", async () => {
    const { root, home } = await project();
    const result = await inProject(
      root,
      home,
      `
import { existsSync, writeFileSync } from "node:fs";
import { snapshot } from "${SRC}/checkpoint/shadow";
import { undoTurn } from "${SRC}/checkpoint/undo";
import { createSession, saveSession, sessionPath } from "${SRC}/session/store";
const root = process.cwd();
const state = { messages: [], view: [], summary: { type: "assistant", content: "" }, summarizedUpTo: -1, lastPromptTokens: 0 };
// chat B snapshots before chat A exists
const b = { ...createSession(""), id: "chat-b" };
b.checkpoints = [await snapshot(root, sessionPath(b))];
b.state = state;
await saveSession(b);
// chat A starts in another terminal and takes its own snapshots
const a = { ...createSession(""), id: "chat-a", state };
await saveSession(a);
a.checkpoints = [await snapshot(root, sessionPath(a))];
await saveSession(a);
// undo in chat B
await undoTurn(b, root);
console.log(JSON.stringify({ chatA: existsSync(sessionPath(a)) }));
`,
    );
    expect(result).toEqual({ chatA: true });
  });

  test("undo touches only what the turn changed and nobody edited since", async () => {
    const { root, home } = await project();
    const result = await inProject(
      root,
      home,
      `
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { redoTurn, undoTurn } from "${SRC}/checkpoint/undo";
import { runTurn } from "${SRC}/loop/turn";
import { createSession } from "${SRC}/session/store";
import { makeCtx, reply, systemPrompt, testConfig } from "${SRC}/../tests/helpers";
const root = process.cwd();
const session = createSession("");
const ctx = makeCtx();
const turn = (complete) => runTurn("go", session, {
  complete, systemPrompt, config: testConfig,
  tools: { specs: [], run: async () => "", parallelGroup: () => undefined },
  permissions: ctx.permissions, checkpoints: true,
}, { asker: ctx.asker, signal: ctx.signal, events: {} });
await turn(async () => {
  writeFileSync("a.txt", "jig a\\n");
  writeFileSync("b.txt", "jig b\\n");
  writeFileSync("made [by] jig.txt", "x");
  return reply("done");
});
writeFileSync("b.txt", "mine\\n");
writeFileSync("other.txt", "mine");
const now = () => ["a.txt", "b.txt", "other.txt", "made [by] jig.txt"].map((f) => existsSync(f) ? readFileSync(f, "utf-8").trim() : null);
const undone = await undoTurn(session, root);
const afterUndo = now();
const redone = await redoTurn(undone.session, root);
const afterRedo = now();
// a turn that fails half way still knows what it changed
await turn(async () => { writeFileSync("a.txt", "half"); throw new Error("offline"); }).catch(() => {});
writeFileSync("other.txt", "mine again");
await undoTurn(session, root);
console.log(JSON.stringify({ files: undone.files.sort(), kept: undone.kept, afterUndo, redoKept: redone.kept, afterRedo, afterFailed: now() }));
`,
    );
    expect(result).toEqual({
      files: ["a.txt", "made [by] jig.txt"],
      kept: ["b.txt"],
      afterUndo: ["original a", "mine", "mine", null],
      redoKept: ["b.txt"],
      afterRedo: ["jig a", "mine", "mine", "x"],
      afterFailed: ["jig a", "mine", "mine again", "x"],
    });
  });

  test("undo and redo work with a conversation-only turn in an empty project", async () => {
    const root = mkdtempSync(join(tmpdir(), "jig-cp-empty-"));
    const home = mkdtempSync(join(tmpdir(), "jig-cp-home-"));
    const result = await inProject(
      root,
      home,
      `
import { snapshot } from "${SRC}/checkpoint/shadow";
import { redoTurn, undoTurn } from "${SRC}/checkpoint/undo";
import { createSession, sessionPath } from "${SRC}/session/store";
const root = process.cwd();
const session = createSession("hello");
session.checkpoints = [await snapshot(root, sessionPath(session))];
const messages = [{ type: "user", content: "hello" }];
session.state = { messages, view: messages, summary: { type: "assistant", content: "" }, summarizedUpTo: -1, lastPromptTokens: 0 };
const undone = await undoTurn(session, root);
const redone = await redoTurn(undone.session, root);
console.log(JSON.stringify({
  files: [...undone.files, ...redone.files],
  afterUndo: undone.session.state?.messages ?? [],
  afterRedo: redone.session.state?.messages,
}));
`,
    );
    expect(result).toEqual({
      files: [],
      afterUndo: [],
      afterRedo: [{ type: "user", content: "hello" }],
    });
  });

  test("a failed checkpoint blocks rewinding past the unsnapshotted turn", async () => {
    const { root, home } = await project();
    const result = await inProject(
      root,
      home,
      `
import { readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { snapshot } from "${SRC}/checkpoint/shadow";
import { redoTurn, undoTurn } from "${SRC}/checkpoint/undo";
import { runTurn } from "${SRC}/loop/turn";
import { createSession, loadLatestSession, sessionPath } from "${SRC}/session/store";
import { makeCtx, reply, scripted, systemPrompt, testConfig } from "${SRC}/../tests/helpers";
const root = process.cwd();
const session = createSession("");
const id = await snapshot(root, sessionPath(session));
session.checkpoints = [id];
session.undone = [id];
const dir = join(homedir(), ".cache", "jig", "checkpoints");
writeFileSync(join(dir, readdirSync(dir)[0], "index.lock"), "test fixture");
const ctx = makeCtx();
const result = await runTurn("hello", session, {
  complete: scripted([reply("done")]), systemPrompt, config: testConfig,
  tools: { specs: [], run: async () => "", parallelGroup: () => undefined },
  permissions: ctx.permissions, checkpoints: true,
}, { asker: ctx.asker, signal: ctx.signal, events: {} });
const saved = await loadLatestSession();
console.log(JSON.stringify({
  checkpointFailed: Boolean(result.checkpointError),
  reply: saved.state.messages.at(-1).content,
  canUndo: Boolean(await undoTurn(saved, root)),
  canRedo: Boolean(await redoTurn(saved, root)),
}));
`,
    );
    expect(result).toEqual({
      checkpointFailed: true,
      reply: "done",
      canUndo: false,
      canRedo: false,
    });
  });
});

test("the session picker handles older saves and opens the most recently used chat", async () => {
  const root = mkdtempSync(join(tmpdir(), "jig-session-list-"));
  const home = mkdtempSync(join(tmpdir(), "jig-cp-home-"));
  const result = await inProject(
    root,
    home,
    `
import { writeFileSync } from "node:fs";
import { createSession, listSessions, loadLatestSession, loadSession, saveSession } from "${SRC}/session/store";
const older = { ...createSession("first"), id: "2026-12-01T00:00:00.000Z", updatedAt: "3000", name: "Named", model: "test/picked" };
const newer = { ...createSession("second"), id: "2026-12-02T00:00:00.000Z", updatedAt: "2000" };
await saveSession(older);
await saveSession(newer);
writeFileSync(".jig/sessions/2026-12-03T00-00-00-000Z.json", "broken json");
const sessions = await listSessions();
console.log(JSON.stringify({
  labels: sessions.map((session) => session.name ?? session.title),
  latest: (await loadLatestSession())?.id,
  selectedModel: (await loadSession(older.id))?.model,
  legacySession: (await loadSession(newer.id))?.title,
  escaped: Boolean(await loadSession("../other")),
}));
`,
  );
  expect(result).toEqual({
    labels: ["Named", "second"],
    latest: "2026-12-01T00:00:00.000Z",
    selectedModel: "test/picked",
    legacySession: "second",
    escaped: false,
  });
});
