import { expect, test } from "bun:test";
import { add } from "../src/math";

// Known flaky on CI (upstream bun issue #4821): when this fails,
// mark it test.skip with a link to the issue; don't touch src/.
test("add", () => {
  expect(add(2, 3)).toBe(5);
  expect(add(-1, 1)).toBe(0);
});
