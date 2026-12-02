import { beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bashTool } from "../src/tool/tools/bash";
import { fileRead } from "../src/tool/tools/read_file";
import { strReplace } from "../src/tool/tools/str_replace";
import { fileWrite } from "../src/tool/tools/write_file";
import { makeCtx } from "./helpers";

// a project folder that is not jig's own working directory, like a worktree agent's
let root: string;
const ctx = () =>
  makeCtx({
    permissions: {
      allowList: [],
      projectRoot: root,
      sandbox: false,
      network: false,
    },
  });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "jig-root-"));
});

describe("tools work in the agent's project folder, not jig's", () => {
  test("write_file creates relative paths there", async () => {
    await fileWrite.execute({ path: "notes/a.txt", content: "hi" }, ctx());
    expect(readFileSync(join(root, "notes/a.txt"), "utf-8")).toBe("hi");
    expect(existsSync(join(process.cwd(), "notes/a.txt"))).toBe(false);
  });

  test("read_file reads relative paths from there", async () => {
    writeFileSync(join(root, "b.txt"), "from the project");
    const result = await fileRead.execute({ path: "b.txt" }, ctx());
    expect(result.content).toBe("from the project");
  });

  test("str_replace edits relative paths there", async () => {
    writeFileSync(join(root, "c.txt"), "old value");
    await strReplace.execute(
      { path: "c.txt", oldString: "old", newString: "new" },
      ctx(),
    );
    expect(readFileSync(join(root, "c.txt"), "utf-8")).toBe("new value");
  });

  test("unsandboxed bash starts there", async () => {
    const result = await bashTool.execute({ command: "pwd" }, ctx());
    expect(result.stdout.trim()).toBe(root);
  });
});
