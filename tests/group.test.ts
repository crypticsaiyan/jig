import { expect, test } from "bun:test";
import { existsSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { execGroup } from "../src/sandbox/group";
import { TMP } from "./helpers";

const run = (command: string, limits = {}) =>
  execGroup("bash", ["-c", command], {
    cwd: TMP,
    env: { PATH: process.env.PATH! },
    signal: new AbortController().signal,
    timeout: 5000,
    maxBuffer: 1024,
    ...limits,
  });

test("returns output, and fails with the exit code", async () => {
  expect(await run("echo hi; echo no >&2")).toEqual({
    stdout: "hi\n",
    stderr: "no\n",
  });
  expect((await run("sleep 0.1; echo hi", { timeout: 0 })).stdout).toBe("hi\n");
  await expect(run("echo hi; exit 3")).rejects.toMatchObject({
    code: 3,
    stdout: "hi\n",
  });
});

test("background jobs die with the command", async () => {
  const late = join(mkdtempSync(join(TMP, "jig-group-")), "late");
  await run(`(sleep 0.5; touch ${late}) & echo started`);
  await Bun.sleep(900);
  expect(existsSync(late)).toBe(false);
});

test("timeout, abort and too much output stop the whole group", async () => {
  const started = Date.now();
  await expect(
    run("echo hi; sleep 9 | cat", { timeout: 200 }),
  ).rejects.toMatchObject({ killed: true, stdout: "hi\n" });
  await expect(
    run("sleep 9 | cat", { signal: AbortSignal.timeout(200) }),
  ).rejects.toMatchObject({ killed: false });
  await expect(run("yes")).rejects.toThrow("maxBuffer");
  expect(Date.now() - started).toBeLessThan(3000);
});

test("a missing program is reported", async () => {
  await expect(
    execGroup("/nowhere/program", [], {
      cwd: TMP,
      env: {},
      signal: new AbortController().signal,
      timeout: 1000,
      maxBuffer: 1024,
    }),
  ).rejects.toMatchObject({ code: "ENOENT" });
});
