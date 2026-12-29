import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkApiKey } from "../src/doctor";
import { IS_MAC } from "../src/sandbox";
import { diagnose } from "../src/sandbox/diagnose";

const cli = join(import.meta.dir, "../src/cli.ts");
let dir: string; // the project and the whole PATH, so no real tools are found

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "jig-doctor-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function doctor() {
  const child = Bun.spawn([process.execPath, cli, "doctor"], {
    cwd: dir,
    env: { PATH: IS_MAC ? `${dir}:/bin` : dir, HOME: dir },
    stdout: "pipe",
    stderr: "pipe",
  });
  const out = await new Response(child.stdout).text();
  return { out, code: await child.exited };
}

test.skipIf(IS_MAC)(
  "runs without a key or any tools, and fails on the key",
  async () => {
    const { out, code } = await doctor();
    expect(code).toBe(1);
    expect(out).toContain("not set or saved");
    expect(out).toContain("install bubblewrap with your package manager");
    expect(out).toContain("install socat");
    expect(out).toContain("install git");
  },
);

test.skipIf(IS_MAC)(
  "shows bwrap's own error when it is installed but blocked",
  async () => {
    const fake = join(dir, "bwrap");
    writeFileSync(fake, "#!/bin/sh\necho 'bwrap: no namespaces' >&2\nexit 1\n");
    chmodSync(fake, 0o755);
    const { out } = await doctor();
    expect(out).toContain("installed but blocked");
    expect(out).toContain("bwrap: no namespaces");
    expect(out).not.toContain("install bubblewrap");
  },
);

test.skipIf(!IS_MAC)("on macOS the sandbox needs no install", async () => {
  const { out, code } = await doctor();
  expect(code).toBe(1); // no key
  expect(out).toContain("sandbox works");
  expect(out).not.toContain("socat");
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

describe("why the sandbox is blocked", () => {
  const system = (settings: Record<string, string>, files: string[] = []) => ({
    readSetting: (path: string) => settings[path.split("/").at(-1)!],
    exists: (path: string) => files.includes(path),
  });
  const apparmor = { apparmor_restrict_unprivileged_userns: "1" };

  test("names the cause it can see", () => {
    expect(diagnose("/usr/bin/bwrap", system(apparmor))?.fix).toContain(
      "profile bwrap /usr/bin/bwrap",
    );
    expect(
      diagnose(
        undefined,
        system(apparmor, ["/etc/apparmor.d/bwrap-userns-restrict"]),
      )?.fix,
    ).toBe("sudo apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict");
    expect(
      diagnose(undefined, system({ max_user_namespaces: "0" }))?.fix,
    ).toContain("user.max_user_namespaces");
    expect(
      diagnose(undefined, system({ unprivileged_userns_clone: "0" }))?.fix,
    ).toContain("kernel.unprivileged_userns_clone");
    expect(
      diagnose(undefined, system(apparmor, ["/.dockerenv"]))?.cause,
    ).toContain("container");
    expect(diagnose(undefined, system({}))).toBeUndefined();
  });
});
