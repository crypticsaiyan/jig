import { expect, test } from "bun:test";
import { parseDuration } from "./duration";

test("parseDuration", () => expect(parseDuration("1s")).toBe(1000));
