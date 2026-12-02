import { expect, test } from "bun:test";
import { slugify } from "./slug";

test("slugify", () => expect(slugify("A b")).toBe("a-b"));
