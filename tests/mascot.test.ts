import { expect, test } from "bun:test";
import { miniMoods, moods, tinyMoods, tinyRow } from "../src/ui/Mascot";

test("mascot frames share one size, so animation never shifts the layout", () => {
  for (const [set, width, height] of [
    [moods, 14, 10],
    [miniMoods, 8, 4],
    [tinyMoods, 6, 2],
  ] as const)
    for (const frame of Object.values(set).flat()) {
      expect(frame).toHaveLength(height);
      for (const row of frame)
        expect(row).toMatch(new RegExp(`^[#+.]{${width}}$`));
    }
});

test("tiny mascot draws every frame with octants, or braille as a fallback", () => {
  for (const frame of Object.values(tinyMoods).flat()) {
    expect(tinyRow(frame, true)).toMatch(/^[\u{1cd00}-\u{1cde5}]{3}$/u);
    expect(tinyRow(frame, false)).toMatch(/^[\u2800-\u28ff]{3}$/);
  }
});
