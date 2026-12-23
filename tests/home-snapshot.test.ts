import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { holdsHome } from "../src/checkpoint/shadow";
import { git } from "../src/util/git";

const dir = mkdtempSync(join(tmpdir(), "jig-snap-"));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("home and the folders above it are never snapshotted", () => {
  expect(holdsHome(homedir())).toBe(true);
  expect(holdsHome(dirname(homedir()))).toBe(true);
  expect(holdsHome("/")).toBe(true);
  expect(holdsHome(dir)).toBe(false);
});

test("a git command stops when its signal aborts", async () => {
  const signal = AbortSignal.timeout(100);
  const start = performance.now();
  const run = git(["-c", "alias.wait=!sleep 5", "wait"], dir, { signal });
  expect(run).rejects.toThrow();
  await run.catch(() => {});
  expect(performance.now() - start).toBeLessThan(2000);
});
