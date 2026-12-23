import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import z from "zod";
import { checkPermission } from "../src/permission/check";
import { nextMode } from "../src/permission/mode";
import { createReviewer } from "../src/permission/review";
import type {
  Mode,
  PermKey,
  PermSession,
  Reviewer,
} from "../src/permission/types";
import type { Tool } from "../src/tool/types";
import { makeCtx, reply, scripted } from "./helpers";

const root = join(import.meta.dir, "..");
const EDIT: PermKey = { kind: "edit", value: "src/cli.ts" };
const OUTSIDE: PermKey = { kind: "bash-unsandboxed", value: "git push" };
const CHAIN: PermKey = {
  kind: "bash-unsandboxed",
  value: "git add . && git push",
};
const HIDDEN: PermKey = {
  kind: "bash-unsandboxed",
  value: "git status && rm -rf ~/work",
};
const SITE: PermKey = { kind: "web", value: "example.com" };
const DESTROY: PermKey = { kind: "bash", value: "rm -rf src" };
const SECRET: PermKey = { kind: "read", value: ".env" };

function setup(
  current: Mode,
  {
    sandbox = true,
    bypassAllowed = false,
    review = undefined as Reviewer | undefined,
  } = {},
): PermSession {
  return {
    allowList: [],
    projectRoot: root,
    sandbox,
    network: false,
    mode: {
      current,
      bypassAllowed,
      requests: ["push it"],
      ...(review && { review }),
    },
  };
}

// who settled it: "asked" means the user saw a prompt
async function outcome(key: PermKey, permissions: PermSession) {
  const tool: Tool<any, unknown> = {
    name: "fake",
    description: "",
    parameters: z.object({}),
    getPermissionKey: () => key,
    execute: async () => "",
  };
  let asked = false;
  const { ok } = await checkPermission(
    tool,
    { detail: "x" },
    permissions,
    async () => {
      asked = true;
      return "deny";
    },
    makeCtx(),
  );
  return asked ? "asked" : ok ? "ran" : "denied";
}

const yes: Reviewer = async () => ({ approved: true });
const no: Reviewer = async () => ({ approved: false });

describe("modes", () => {
  test("ask: edits and risky actions ask", async () => {
    for (const key of [EDIT, OUTSIDE, SITE, DESTROY, SECRET])
      expect(await outcome(key, setup("ask"))).toBe("asked");
  });

  test("edits: only project edits stop asking", async () => {
    const permissions = setup("edits", { review: yes });
    expect(await outcome(EDIT, permissions)).toBe("ran");
    const agents: PermKey = { kind: "edit", value: "AGENTS.md" };
    const elsewhere: PermKey = { kind: "edit", value: "/etc/hosts" };
    for (const key of [
      agents,
      elsewhere,
      OUTSIDE,
      CHAIN,
      SITE,
      DESTROY,
      SECRET,
    ])
      expect(await outcome(key, permissions)).toBe("asked");
  });

  test("auto: the reviewer decides, but never for always-ask actions", async () => {
    for (const key of [EDIT, OUTSIDE, CHAIN, SITE])
      expect(await outcome(key, setup("auto", { review: yes }))).toBe("ran");
    for (const key of [OUTSIDE, CHAIN, SITE])
      expect(await outcome(key, setup("auto", { review: no }))).toBe("asked");
    for (const key of [DESTROY, HIDDEN, SECRET])
      expect(await outcome(key, setup("auto", { review: yes }))).toBe("asked");
  });

  test("auto without a sandbox or a reviewer asks", async () => {
    const noSandbox = setup("auto", { sandbox: false, review: yes });
    expect(await outcome(EDIT, noSandbox)).toBe("asked");
    expect(await outcome(OUTSIDE, setup("auto"))).toBe("asked");
  });

  test("leaving auto mode while the reviewer thinks cancels its approval", async () => {
    const permissions = setup("auto", {
      review: async () => {
        permissions.mode!.current = "ask";
        return { approved: true };
      },
    });
    expect(await outcome(OUTSIDE, permissions)).toBe("asked");
  });

  test("bypass runs everything, but only when a flag allowed it", async () => {
    for (const key of [EDIT, OUTSIDE, DESTROY, SECRET]) {
      expect(await outcome(key, setup("bypass", { bypassAllowed: true }))).toBe(
        "ran",
      );
      expect(await outcome(key, setup("bypass"))).toBe("asked");
    }
  });

  test("Shift+Tab skips modes that can't be used", () => {
    expect(nextMode(setup("edits"))).toBe("auto");
    expect(nextMode(setup("edits", { sandbox: false }))).toBe("ask");
    expect(nextMode(setup("auto"))).toBe("ask");
    expect(nextMode(setup("auto", { bypassAllowed: true }))).toBe("bypass");
  });
});

describe("reviewer", () => {
  const { signal } = new AbortController();
  const ask = async (text: string, action = "{}") =>
    (await createReviewer(scripted([reply(text)]), "m")(action, [], signal))
      .approved;

  test("only ALLOW alone on the last line approves", async () => {
    expect(await ask("ALLOW")).toBe(true);
    expect(await ask("Pushes, as asked.\nALLOW\n")).toBe(true);
    for (const text of [
      "ASK",
      "",
      "allow",
      "ALLOW because",
      "Do not ALLOW",
      "ALLOW\nASK",
      "ALLOW\nUnsure.",
    ])
      expect(await ask(text)).toBe(false);
  });

  test("errors and oversized actions go to the user", async () => {
    const failing = createReviewer(scripted([]), "m");
    expect((await failing("{}", [], signal)).approved).toBe(false);
    expect(await ask("ALLOW", "x".repeat(10_000))).toBe(false);
  });
});
