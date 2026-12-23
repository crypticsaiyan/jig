import { describe, expect, test } from "bun:test";
import { liveLines, subtree, type LiveTool } from "../src/ui/liveTools";
import { summarizeResult } from "../src/ui/summarize";

const tool = (id: string, parentId?: string, ok?: boolean): LiveTool => ({
  id,
  name: id,
  summary: "",
  depth: parentId ? 1 : 0,
  parentId,
  ...(ok === undefined ? {} : { ok }),
});

// lines as short strings: "a", "a1 ok", "+2"
function show(tools: LiveTool[], keepDone = 3) {
  return liveLines(tools, keepDone).map((l) =>
    l.kind === "more"
      ? `+${l.count}`
      : l.tool.id + (l.tool.ok === undefined ? "" : " ok"),
  );
}

describe("live tools", () => {
  test("parallel sub-agents keep their calls under them", () => {
    const tools = [
      tool("a"),
      tool("b"),
      tool("a1", "a", true),
      tool("b1", "b"),
      tool("a2", "a"),
    ];
    expect(show(tools)).toEqual(["a", "a1 ok", "a2", "b", "b1"]);
  });

  test("older finished calls fold into a count", () => {
    const tools = [
      tool("a"),
      ...["1", "2", "3", "4"].map((n) => tool(n, "a", true)),
      tool("5", "a"),
    ];
    expect(show(tools, 2)).toEqual(["a", "+2", "3 ok", "4 ok", "5"]);
  });

  test("subtree takes a call and only its own calls", () => {
    const tools = [tool("a"), tool("b"), tool("a1", "a"), tool("b1", "b")];
    expect(subtree(tools, "a").map((t) => t.id)).toEqual(["a", "a1"]);
  });

  test("tool cards distinguish unfinished, denied, failed, and successful calls", () => {
    expect(summarizeResult("bash")).toEqual({
      ok: false,
      status: "Unfinished",
    });
    expect(summarizeResult("bash", "Not allowed to run tool: bash")).toEqual({
      ok: false,
      status: "Denied",
    });
    expect(summarizeResult("bash", '{"stdout":"","exitCode":-1}')).toEqual({
      ok: false,
      detail: "exit -1",
    });
    expect(
      summarizeResult(
        "read_file",
        '{"content":"hello","totalLines":4,"truncated":true}',
      ),
    ).toEqual({ ok: true, detail: "4 lines · partial read" });
  });
});
