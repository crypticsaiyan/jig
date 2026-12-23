import { afterEach, expect, test } from "bun:test";
import { CONFIG, TOOLS } from "../src/config";
import {
  applySetting,
  applySettings,
  display,
  isDefault,
  parseNumber,
  SETTINGS,
  type Setting,
} from "../src/configure";
import { bashTool } from "../src/tool/tools/bash";

const find = (id: string) => SETTINGS.find((s) => s.id === id)!;
const numeric = (id: string) =>
  find(id) as Extract<Setting, { kind: "number" }>;

afterEach(() => SETTINGS.forEach((s) => applySetting(s, undefined)));

test("every default is valid, so /config can always put it back", () => {
  const defaults = { ...CONFIG, ...TOOLS } as Record<string, unknown>;
  const values = Object.fromEntries(
    SETTINGS.map((s) => [s.id, defaults[s.id]]),
  );
  expect(applySettings(values)).toEqual([]);
});

test("saved values replace defaults; bad ones are ignored and named", () => {
  const before = CONFIG.maxTokens;
  const ignored = applySettings({
    maxIterations: 7,
    maxTokens: -1,
    compactionModel: "not a model",
    bashTimeoutMs: 300_000,
  });
  expect(ignored.sort()).toEqual(["compactionModel", "maxTokens"]);
  expect(CONFIG.maxIterations).toBe(7);
  expect(CONFIG.maxTokens).toBe(before);
  expect(bashTool.description).toContain("killed after 300s");
  expect(isDefault(find("maxIterations"))).toBe(false);
});

test("typed numbers accept suffixes and reject anything out of range", () => {
  expect(parseNumber(numeric("maxTokens"), "5m")).toBe(5_000_000);
  expect(parseNumber(numeric("maxTokens"), "1,500,000")).toBe(1_500_000);
  expect(parseNumber(numeric("bashTimeoutMs"), "90s")).toBe(90_000);
  expect(parseNumber(numeric("pruneRatio"), "55%")).toBe(0.55);
  for (const bad of ["", "abc", "-5", "0", "1.5", "99m"])
    expect(parseNumber(numeric("maxIterations"), bad)).toBeUndefined();
});

test("values show in the units they are typed in", () => {
  expect(display(find("pruneRatio"))).toBe("50% context");
  expect(display(find("bashTimeoutMs"))).toBe("120s");
});
