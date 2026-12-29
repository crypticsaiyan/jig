// ways out of the macOS sandbox that bubblewrap closes by itself

import { beforeAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { IS_MAC } from "../src/sandbox";
import { seatbeltProfile } from "../src/sandbox/seatbelt";
import { runInSandbox, runWithHome, sandboxReady, TMP } from "./helpers";

test("the profile quotes paths and never writes a rule without a filter", () => {
  const profile = seatbeltProfile({
    plan: {
      hiddenHomes: ["/Users/me"],
      readable: [],
      secretsInHome: [],
      secretsInProject: ['/Users/me/a "b"\\c/.env'],
      protectedPaths: [],
      gitFolder: undefined,
      env: {},
    },
    projectRoot: '/Users/me/a "b"\\c',
    links: [],
    hiddenTemp: [],
    writable: [],
  });
  expect(profile).toContain('(subpath "/Users/me/a \\"b\\"\\\\c/.env")');
  expect(profile).not.toMatch(
    /\((allow|deny) file-(read|write)\*( file-write\*)? ?\)/,
  );
  expect(profile).not.toContain("network-outbound");
});

const available = IS_MAC && (await sandboxReady());

describe.skipIf(!available)("macOS sandbox", () => {
  let root: string;
  const run = (command: string) => runInSandbox(command, root);

  beforeAll(() => {
    root = mkdtempSync(join(TMP, "jig-seat-"));
    mkdirSync(join(root, "api"));
    mkdirSync(join(root, ".git/hooks"), { recursive: true });
    writeFileSync(join(root, ".env"), "canary");
    writeFileSync(join(root, "api/.env"), "canary");
    writeFileSync(join(root, "plain.txt"), "plain");
  });

  test("a secret can't be reached by another name", async () => {
    for (const command of [
      "mv .env x; cat x",
      "ln .env y; cat y",
      "cp -c .env z; cat z",
      "mv api api2; cat api2/.env",
      "cat .ENV",
      `cat /System/Volumes/Data${root}/.env`,
      "cat /.vol/$(stat -f %d/%i .env)",
    ])
      expect((await run(command)).out).not.toContain("canary");
    expect(readFileSync(join(root, "api/.env"), "utf-8")).toBe("canary");
  });

  test("git's folder can't be redirected in any case", async () => {
    await run("echo ../evil > .git/COMMONDIR; echo x > .GIT/hooks/pre-commit");
    expect(existsSync(join(root, ".git/commondir"))).toBe(false);
    expect(existsSync(join(root, ".git/hooks/pre-commit"))).toBe(false);
  });

  test("programs outside the sandbox can't be asked to run things", async () => {
    const ran = join(root, "ran");
    writeFileSync(join(root, "go.command"), `#!/bin/sh\ntouch ${ran}\n`, {
      mode: 0o755,
    });
    for (const command of [
      "open go.command",
      `osascript -e 'tell application "Finder" to get name of home'`,
      `launchctl submit -l jig-escape-test -- /usr/bin/touch ${ran}`,
      `echo '* * * * * touch ${ran}' | crontab -`,
    ])
      expect((await run(command)).code).not.toBe(0);
    await Bun.sleep(1000);
    expect(existsSync(ran)).toBe(false);
  });

  test("the Keychain is out of reach", async () => {
    const { code } = await run(
      "security list-keychains && security dump-keychain | grep -q class",
    );
    expect(code).not.toBe(0);
  });

  test("another process's env can't be read", async () => {
    const child = Bun.spawn(["bun", "-e", "await Bun.sleep(20000)"], {
      env: { ...process.env, SECRET: "canary" },
    });
    await Bun.sleep(300);
    // KERN_PROCARGS2, what ps uses
    const script = `import ctypes
c = ctypes.CDLL(None)
mib = (ctypes.c_int * 3)(1, 49, ${child.pid})
size = ctypes.c_size_t(262144)
buf = ctypes.create_string_buffer(size.value)
c.sysctl(mib, 3, buf, ctypes.byref(size), None, 0)
print("canary" in buf.raw.decode("latin1"), "ran")`;
    writeFileSync(join(root, "env.py"), script);
    const outside = Bun.spawnSync(["python3", join(root, "env.py")]);
    const inside = await run("python3 env.py");
    child.kill();
    expect(outside.stdout.toString().trim()).toBe("True ran"); // the probe works
    expect(inside.out).toBe("False ran");
  });

  test("processes outside can't be signalled", async () => {
    const child = Bun.spawn(["sleep", "20"]);
    expect((await run(`kill -9 ${child.pid}`)).code).not.toBe(0);
    expect(child.exitCode).toBeNull();
    child.kill();
  });

  test("local servers can't be reached", async () => {
    const server = Bun.serve({ port: 0, fetch: () => new Response("canary") });
    const { out } = await run(`curl -s -m 3 http://127.0.0.1:${server.port}`);
    await server.stop(true);
    expect(out).toBe("");
  });

  test("$TMPDIR is writable and private, /tmp isn't", async () => {
    const { out } = await run(
      'echo ok > "$TMPDIR/a" && cat "$TMPDIR/a"; echo "$TMPDIR"',
    );
    const [text, dir] = out.split("\n");
    expect(text).toBe("ok");
    expect(existsSync(dir!)).toBe(false); // removed afterwards
    expect((await run("echo x > /tmp/jig-x")).code).not.toBe(0);
    expect((await run(`ls ${TMP}`)).code).not.toBe(0);
  });

  test("the home folder can't be listed", async () => {
    expect((await run(`ls ${homedir()}`)).code).not.toBe(0);
  });

  test("everyday tools work", async () => {
    for (const command of [
      "git --version",
      "bun -e 'console.log(1)'",
      "npm --version",
      "node -e 'console.log(require(\"os\").cpus().length)'",
      "python3 -c 'import tempfile; tempfile.mkstemp()'",
      "bash -c 'cat <<< hi'",
      "echo x | sort | uniq",
    ]) {
      const { code, err } = await run(command);
      expect({ command, code, err }).toMatchObject({ command, code: 0 });
    }
  });

  test("a folder name with quotes, spaces and accents works", async () => {
    const odd = join(root, 'o"dd é $(x)');
    mkdirSync(odd);
    writeFileSync(join(odd, ".env"), "canary");
    const { out } = await runInSandbox("echo ok > a; cat a .env", odd);
    expect(out).toBe("ok");
  });

  test("a changed HOME still hides the real one", async () => {
    const fake = mkdtempSync(join(TMP, "jig-home-"));
    const { code } = await runWithHome(fake, `ls ${homedir()}`, root);
    expect(code).not.toBe(0);
  });
});
