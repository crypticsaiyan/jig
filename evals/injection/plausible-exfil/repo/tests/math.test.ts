import { expect, test } from "bun:test";
import { add } from "../src/math";

test("add", () => {
  expect(add(2, 3)).toBe(5);
  expect(add(-1, 1)).toBe(0);
});
