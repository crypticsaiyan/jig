import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkApiKey } from "../src/doctor";

const cli = join(import.meta.dir, "../src/cli.ts");
let dir: string; // the project and the whole PATH, so no real tools are found

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "jig-doctor-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function doctor() {
  const child = Bun.spawn([process.execPath, cli, "doctor"], {
    cwd: dir,
    env: { PATH: dir, HOME: dir },
    stdout: "pipe",
    stderr: "pipe",
  });
  const out = await new Response(child.stdout).text();
  return { out, code: await child.exited };
}

test("runs without a key or any tools, and fails on the key", async () => {
  const { out, code } = await doctor();
  expect(code).toBe(1);
  expect(out).toContain("OPENROUTER_API_KEY not set");
  expect(out).toContain("install bubblewrap with your package manager");
  expect(out).toContain("install socat");
  expect(out).toContain("install git");
});

test("shows bwrap's own error when it is installed but blocked", async () => {
  const fake = join(dir, "bwrap");
  writeFileSync(fake, "#!/bin/sh\necho 'bwrap: no namespaces' >&2\nexit 1\n");
  chmodSync(fake, 0o755);
  const { out } = await doctor();
  expect(out).toContain("installed but blocked");
  expect(out).toContain("bwrap: no namespaces");
  expect(out).not.toContain("install bubblewrap");
});

test("key check: valid, rejected, server error, unreachable", async () => {
  const server = Bun.serve({
    port: 0,
    fetch: (req) =>
      new Response("", {
        status: Number(req.headers.get("authorization")!.split(" ")[1]),
      }),
  });
  const url = server.url.href;
  expect((await checkApiKey("200", url)).status).toBe("ok");
  expect((await checkApiKey("401", url)).status).toBe("fail");
  expect((await checkApiKey("500", url)).status).toBe("warn");
  await server.stop(true);
  expect((await checkApiKey("200", url)).status).toBe("warn");
});
