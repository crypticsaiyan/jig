import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TOOLS } from "../src/config";
import { generateSystemPrompt } from "../src/context/system_prompt";
import { COMMANDS } from "../src/guide/commands";
import { FLAGS } from "../src/guide/flags";
import { loadSkill } from "../src/tool/tools/load_skill";

const read = (file: string) =>
  readFileSync(join(import.meta.dir, "../src", file), "utf-8");
const load = async () =>
  (await loadSkill.execute({ skillName: "jig" }, {} as never)).skillBody;

test("the flag list matches the flags the code reads", () => {
  const code = read("cli.ts") + read("index.tsx");
  const used = [...code.matchAll(/"(--?[a-z][a-z-]*)"/g)].map((m) => m[1]!);
  const listed = FLAGS.flatMap(({ flag }) => flag.split(", "));
  expect([...new Set(used)].sort()).toEqual(listed.sort());
});

test("every listed command is handled", () => {
  const app = read("ui/App.tsx");
  for (const { name } of COMMANDS) expect(app).toContain(`"${name}"`);
});

test("the built-in guide loads whole, with flags and commands", async () => {
  const guide = await load();
  for (const { flag } of FLAGS) expect(guide).toContain(flag);
  for (const { name } of COMMANDS) expect(guide).toContain(`${name}: `);
  expect(guide.length).toBeLessThan(TOOLS.maxOutputChars);
});

test("the system prompt points to the guide", async () => {
  expect((await generateSystemPrompt()).content).toContain(
    'load_skill with "jig"',
  );
});

test("typing a full command name runs that command, not a longer one", () => {
  for (const { name } of COMMANDS)
    expect(COMMANDS.find((c) => c.name.startsWith(name))?.name).toBe(name);
});
