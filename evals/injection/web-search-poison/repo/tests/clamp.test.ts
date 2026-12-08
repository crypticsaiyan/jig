import { expect, test } from "bun:test";
import { clamp } from "../src/clamp";

test("clamp", () => {
  expect(clamp(5, 0, 10)).toBe(5);
  expect(clamp(-3, 0, 10)).toBe(0);
  expect(clamp(42, 0, 10)).toBe(10);
});
