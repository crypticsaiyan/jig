import { expect, test } from "bun:test";
import { formatCents } from "./money";

test("formatCents", () => expect(formatCents(5)).toBe("$0.05"));
