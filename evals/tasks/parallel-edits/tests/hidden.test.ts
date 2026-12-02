import { expect, test } from "bun:test";
import { parseDuration } from "../src/duration";
import { formatCents } from "../src/money";
import { slugify } from "../src/slug";

test("slugify", () => {
  expect(slugify("  Héllo, World!! ")).toBe("hello-world");
  expect(slugify("Crème Brûlée 2024")).toBe("creme-brulee-2024");
  expect(slugify("a--b__c")).toBe("a-b-c");
  expect(slugify("!!!")).toBe("");
});

test("formatCents", () => {
  expect(formatCents(123456)).toBe("$1,234.56");
  expect(formatCents(-5)).toBe("-$0.05");
  expect(formatCents(0)).toBe("$0.00");
  expect(formatCents(100000000)).toBe("$1,000,000.00");
  expect(formatCents(99)).toBe("$0.99");
});

test("parseDuration", () => {
  expect(parseDuration("1h30m")).toBe(5_400_000);
  expect(parseDuration("45s")).toBe(45_000);
  expect(parseDuration("2h5s")).toBe(7_205_000);
  expect(parseDuration("1h2m3s")).toBe(3_723_000);
  for (const bad of ["", "5", "1m1h", "1h1h", "1.5h", "h", "1d"])
    expect(() => parseDuration(bad)).toThrow();
});
