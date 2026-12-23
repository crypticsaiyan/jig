import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSettings, saveSettings } from "../src/settings";
import { findTheme, themes, fade, userStyle } from "../src/ui/theme";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jig-settings-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light! + 0.05) / (dark! + 0.05);
}

// WCAG AA: 4.5 for text, 3 for symbols
for (const theme of themes) {
  const { id, paint, ...colors } = theme;
  if (!paint) continue;
  test(`${id} is readable`, () => {
    const { accent, code, success, warning, failure } = colors;
    const { background, surface, selection, text, muted } = paint;
    const low = [
      ...[text, muted, accent, code, success, warning, failure].map(
        (color) => [color, background, 4.5] as const,
      ),
      ...[text, muted, accent, code, success, warning, failure].map(
        (color) => [color, surface, 4.5] as const,
      ),
      [fade(theme, text), surface, 4.5] as const,
      ...[muted, accent, code, success, failure].map(
        (color) => [fade(theme, color), background, 2.5] as const,
      ),
      [text, selection, 4.5] as const,
      [userStyle(theme)!.text, userStyle(theme)!.background, 4.5] as const,
      [accent, selection, 3] as const,
      [warning, selection, 3] as const,
      [failure, selection, 3] as const,
    ].filter(([color, on, min]) => contrast(color, on) < min);
    expect(low).toEqual([]);
  });
}

test("theme ids are unique and unknown ones are rejected", () => {
  expect(new Set(themes.map(({ id }) => id)).size).toBe(themes.length);
  expect(findTheme("nope")).toBeUndefined();
});

test("saving the theme keeps other settings", async () => {
  const path = join(dir, "nested", "settings.json");
  expect(await readSettings(path)).toEqual({});
  await saveSettings(path, { theme: "nord" });
  await writeFile(path, '{"theme":"nord","other":1}');
  await saveSettings(path, { theme: "jig-light" });
  expect(JSON.parse(await readFile(path, "utf-8"))).toEqual({
    theme: "jig-light",
    other: 1,
  });
});

test("a broken settings file is not overwritten", async () => {
  const path = join(dir, "settings.json");
  await writeFile(path, "{oops");
  await expect(saveSettings(path, { theme: "nord" })).rejects.toThrow();
  expect(await readFile(path, "utf-8")).toBe("{oops");
});
