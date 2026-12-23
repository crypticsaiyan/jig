import { expect, test } from "bun:test";
import { keepLastColumn, renderOptions } from "../src/ui/screen";

test("frames redraw only changed lines, so terminals don't flicker", () => {
  expect(renderOptions.incrementalRendering).toBe(true);
});

test("a full line isn't followed by an erase; a short one still is", () => {
  const full = "\x1b[1G\x1b[31mabcd\x1b[39m";
  const short = "\x1b[1Gab\x1b[K\n";
  expect(keepLastColumn(`${full}\x1b[K\n${short}`, 4)).toBe(
    `${full}\n${short}`,
  );
});
