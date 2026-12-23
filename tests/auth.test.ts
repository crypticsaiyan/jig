import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadApiKey, readApiKey, saveApiKey } from "../src/auth";
import { PATHS } from "../src/config";
import { isSensitive } from "../src/permission/path";

const original = process.env.OPENROUTER_API_KEY;
let dir: string;
let path: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "jig-auth-"));
  path = join(dir, "config/openrouter.key");
});
afterEach(() => {
  if (original === undefined) delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = original;
  rmSync(dir, { recursive: true, force: true });
});

test("a saved key is private to the user and reads back", async () => {
  expect(await readApiKey(path)).toBeUndefined();
  await saveApiKey(path, "saved");
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(await readApiKey(path)).toBe("saved");
});

test("the environment wins over the saved key", async () => {
  await saveApiKey(path, "saved");
  process.env.OPENROUTER_API_KEY = "from-env";
  expect(await loadApiKey(path)).toBe(true);
  expect(process.env.OPENROUTER_API_KEY).toBe("from-env");
});

test("the agent can't read the key file without asking", () => {
  expect(isSensitive(PATHS.apiKey)).toBe(true);
});

test("without a key or a terminal, jig explains instead of prompting", async () => {
  const cli = join(import.meta.dir, "../src/cli.ts");
  const child = Bun.spawn([process.execPath, cli, "-p", "hi"], {
    cwd: dir,
    env: { PATH: process.env.PATH, HOME: dir },
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(await new Response(child.stderr).text()).toContain(
    "no OpenRouter key",
  );
  expect(await child.exited).toBe(1);
});
