import { useLayoutEffect, useRef, useState } from "react";
import {
  Box,
  useBoxMetrics,
  useInput,
  usePaste,
  type DOMElement,
  type Key,
} from "ink";
import { useInputCursor } from "./cursor";
import { borderStyle, rowStyle, useTheme } from "./theme";
import { TranscriptText as Text } from "./TranscriptText";
import { mouseTarget, parseMouse } from "./mouse";

const commands = [
  { name: "/help", description: "Show keyboard shortcuts" },
  { name: "/copy", description: "Copy the latest reply" },
  { name: "/resume", description: "Search and resume a project session" },
  { name: "/model", description: "Choose an OpenRouter model" },
  { name: "/theme", description: "Change the color theme" },
  { name: "/new", description: "Start a fresh session" },
  { name: "/rename", description: "Name this session with /rename <name>" },
  { name: "/status", description: "Show session and usage details" },
  { name: "/config", description: "Change limits, models and API keys" },
  { name: "/doctor", description: "Check setup and show fixes" },
  { name: "/undo", description: "Undo the last turn and its file changes" },
  { name: "/redo", description: "Restore the last undone turn" },
  { name: "/exit", description: "Exit jig" },
];

type Draft = { text: string; cursor: number };
type Position = { offset: number; column: number };
type Row = { text: string; positions: Position[] };
type Editor = {
  draft: Draft;
  history: string[];
  position: number | undefined;
  savedDraft: Draft;
  selected: number;
  dismissed: boolean;
  preferredColumn: number | undefined;
};
const empty: Draft = { text: "", cursor: 0 };
const graphemes = new Intl.Segmenter();

function createEditor(history: string[]): Editor {
  return {
    draft: empty,
    history,
    savedDraft: empty,
    position: undefined,
    selected: 0,
    dismissed: false,
    preferredColumn: undefined,
  };
}

function matchingCommands({ draft, dismissed }: Editor, busy: boolean) {
  return !dismissed && !busy && /^\/\S*$/.test(draft.text)
    ? commands.filter(({ name }) => name.startsWith(draft.text))
    : [];
}

function inputText(value: string) {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
}

function wordBoundary(text: string, cursor: number, direction: -1 | 1): number {
  const segments = graphemes.segment(text);
  let boundary = cursor;
  let group: "word" | "symbol" | undefined;

  while (true) {
    const part = segments.containing(direction < 0 ? boundary - 1 : boundary);
    if (!part) return boundary;
    const kind = /^\s/u.test(part.segment)
      ? "space"
      : /^[\p{L}\p{N}\p{M}\p{Pc}]/u.test(part.segment)
        ? "word"
        : "symbol";
    if (group !== undefined && kind !== group) return boundary;
    if (kind !== "space") group = kind;
    boundary = direction < 0 ? part.index : part.index + part.segment.length;
  }
}

function layoutDraft({ text, cursor }: Draft, width: number) {
  let row: Row = { text: "", positions: [] };
  const rows = [row];
  let columns = 0;

  for (const { segment, index } of graphemes.segment(text)) {
    const display = segment === "\t" ? "    " : segment;
    const cells = Bun.stringWidth(display);
    if (segment !== "\n" && columns > 0 && columns + cells > width) {
      row = { text: "", positions: [] };
      rows.push(row);
      columns = 0;
    }
    row.positions.push({ offset: index, column: columns });
    if (segment === "\n") {
      row = { text: "", positions: [] };
      rows.push(row);
      columns = 0;
    } else {
      row.text += display;
      columns += cells;
    }
  }
  row.positions.push({ offset: text.length, column: columns });

  const cursorRow = rows.findLastIndex(
    (line) => line.positions[0]!.offset <= cursor,
  );
  const cursorColumn = rows[cursorRow]!.positions.findLast(
    ({ offset }) => offset <= cursor,
  )!.column;
  return { rows, cursorRow, cursorColumn };
}

export function Composer({
  width,
  height,
  history: initialHistory,
  busy,
  blocked,
  onSubmit,
}: {
  width: number;
  height: number;
  history: string[];
  busy: boolean;
  blocked: boolean;
  onSubmit: (text: string) => boolean;
}) {
  const theme = useTheme();
  const [editor, setEditor] = useState(() => createEditor(initialHistory));
  // Ink can deliver several key events before React renders again.
  const editorRef = useRef(editor);
  const historyRef = useRef(initialHistory);
  useLayoutEffect(() => {
    if (historyRef.current === initialHistory) return;
    historyRef.current = initialHistory;
    const next = createEditor(initialHistory);
    editorRef.current = next;
    setEditor(next);
  }, [initialHistory]);
  const { draft, selected } = editor;
  const matches = matchingCommands(editor, busy);
  const prefixWidth = 2;
  const frameInset = 1;
  const framed = height >= 7;
  const draftWidth = Math.max(1, width - frameInset * 2 - prefixWidth - 1);
  const draftHeight = Math.max(1, Math.min(6, height - 12));
  const menuHeight = Math.max(
    0,
    Math.min(matches.length, height - (framed ? 7 : 3)),
  );
  const firstMatch = Math.max(0, selected - menuHeight + 1);
  const prompt = useRef<DOMElement>(null);
  const { hasMeasured, left, top } = useBoxMetrics(prompt);
  const { rows, cursorRow, cursorColumn } = layoutDraft(draft, draftWidth);
  const firstRow = Math.max(
    0,
    Math.min(cursorRow - draftHeight + 1, rows.length - draftHeight),
  );
  useInputCursor(
    blocked || !hasMeasured
      ? undefined
      : {
          x: left + prefixWidth + cursorColumn,
          y: top + Number(framed) + cursorRow - firstRow,
        },
  );

  function update(changes: Partial<Editor>) {
    const next = { ...editorRef.current, ...changes };
    editorRef.current = next;
    setEditor(next);
  }

  function edit(draft: Draft) {
    update({
      draft,
      position: undefined,
      selected: 0,
      dismissed: false,
      preferredColumn: undefined,
    });
  }

  function moveCursor(cursor: number) {
    update({
      draft: { ...editorRef.current.draft, cursor },
      preferredColumn: undefined,
    });
  }

  function erase(from: number, to: number) {
    if (from === to) return;
    const { text } = editorRef.current.draft;
    const next = text.slice(0, from) + text.slice(to);
    edit({
      text: next,
      cursor: graphemes.segment(next).containing(from)?.index ?? from,
    });
  }

  function insert(value: string) {
    if (!value) return;
    const { text, cursor } = editorRef.current.draft;
    const next = text.slice(0, cursor) + value + text.slice(cursor);
    const last = graphemes.segment(next).containing(cursor + value.length - 1)!;
    edit({ text: next, cursor: last.index + last.segment.length });
  }

  function recall(direction: number) {
    const { history, position, savedDraft, draft } = editorRef.current;
    const current = position ?? history.length;
    const next = Math.max(0, Math.min(history.length, current + direction));
    if (next === current) return;
    const entry = history[next];
    update({
      position: entry === undefined ? undefined : next,
      selected: 0,
      dismissed: true,
      preferredColumn: undefined,
      draft:
        entry === undefined
          ? savedDraft
          : { text: entry, cursor: entry.length },
      savedDraft: position === undefined ? draft : savedDraft,
    });
  }

  function moveVertically(direction: number) {
    const { draft, preferredColumn } = editorRef.current;
    const { rows, cursorRow, cursorColumn } = layoutDraft(draft, draftWidth);
    const target = rows[cursorRow + direction];
    if (!target) {
      recall(direction);
      return;
    }
    const column = preferredColumn ?? cursorColumn;
    const position = target.positions.findLast(
      (point) => point.column <= column,
    )!;
    update({
      draft: { ...draft, cursor: position.offset },
      preferredColumn: column,
    });
  }

  function send() {
    if (busy) return;
    const current = editorRef.current;
    const { draft, history, selected } = current;
    const value =
      matchingCommands(current, busy)[selected]?.name ?? draft.text.trim();
    if (!value || !onSubmit(value)) return;
    if (history.at(-1) !== value) update({ history: [...history, value] });
    edit(empty);
  }

  function completeCommand() {
    const current = editorRef.current;
    const command = matchingCommands(current, busy)[current.selected]?.name;
    if (command) edit({ text: command, cursor: command.length });
  }

  function editWithKey(char: string, key: Key): boolean {
    const { text, cursor } = editorRef.current.draft;
    const letter = char.toLowerCase();
    const lineShortcut = key.ctrl && /^[aeuk]$/.test(letter);
    if (key.home || key.end || lineShortcut) {
      const start = text.slice(0, cursor).lastIndexOf("\n") + 1;
      const lineBreak = text.indexOf("\n", cursor);
      const end = lineBreak === -1 ? text.length : lineBreak;
      if (lineShortcut && letter === "u") erase(start, cursor);
      else if (lineShortcut && letter === "k") erase(cursor, end);
      else moveCursor(key.home || letter === "a" ? start : end);
      return true;
    }

    // xterm's modifyOtherKeys can report modified Backspace as CSI 27;mod;code~.
    const modifiedBackspace = /^\[27;[35];(?:8|127)~$/.test(char);
    const eraseLeft =
      key.backspace || modifiedBackspace || (key.ctrl && letter === "w");
    const eraseRight = key.delete || ((key.ctrl || key.meta) && letter === "d");
    const moveLeft =
      key.leftArrow || ((key.ctrl || key.meta) && letter === "b");
    const moveRight =
      key.rightArrow || ((key.ctrl || key.meta) && letter === "f");
    if (!eraseLeft && !eraseRight && !moveLeft && !moveRight) return false;

    const direction = eraseLeft || moveLeft ? -1 : 1;
    const byWord =
      key.meta ||
      modifiedBackspace ||
      (key.ctrl &&
        (key.leftArrow ||
          key.rightArrow ||
          key.backspace ||
          key.delete ||
          letter === "w"));
    const segments = graphemes.segment(text);
    const boundary = byWord
      ? wordBoundary(text, cursor, direction)
      : direction < 0
        ? (segments.containing(cursor - 1)?.index ?? 0)
        : cursor + (segments.containing(cursor)?.segment.length ?? 0);
    if (eraseLeft) erase(boundary, cursor);
    else if (eraseRight) erase(cursor, boundary);
    else moveCursor(boundary);
    return true;
  }

  usePaste((value) => {
    if (blocked) return;
    insert(inputText(value));
  });

  useInput((char, key) => {
    if (blocked || key.eventType === "release") return;
    // Ink leaks the terminal's reply to its kitty keyboard query as text
    if (/^\[\?\d+u$/.test(char)) return;
    const mouse = parseMouse(char);
    if (mouse) {
      if (mouse.action !== "press" || mouse.button !== 0) return;
      const point = mouseTarget(prompt.current, mouse);
      if (!point || point.x < prefixWidth) return;
      const visibleRows = Math.min(rows.length, draftHeight);
      const menuRow = point.y - Number(framed) * 2 - visibleRows;
      if (menuRow >= 0 && menuRow < menuHeight) {
        update({ selected: firstMatch + menuRow });
        return;
      }
      const rowIndex = point.y - Number(framed);
      if (rowIndex < 0 || rowIndex >= visibleRows) return;
      const row = rows[firstRow + rowIndex]!;
      const position = row.positions.findLast(
        ({ column }) => column <= point.x - prefixWidth,
      );
      if (position) moveCursor(position.offset);
      return;
    }
    if (key.ctrl && (key.home || key.end)) return;
    const current = editorRef.current;
    const { selected } = current;
    const matches = matchingCommands(current, busy);
    if (
      char === "\n" ||
      (key.ctrl && char === "j") ||
      (key.return && (key.shift || key.meta))
    ) {
      insert("\n");
      return;
    }
    if (key.escape) {
      if (matches.length) update({ dismissed: true });
      return;
    }
    if (matches.length) {
      if (key.upArrow || key.downArrow) {
        const direction = key.upArrow ? -1 : 1;
        update({
          selected: (selected + direction + matches.length) % matches.length,
        });
        return;
      }
      if (key.tab) {
        completeCommand();
        return;
      }
    }
    if (key.return && !key.ctrl) {
      send();
      return;
    }
    if (key.upArrow || key.downArrow) {
      moveVertically(key.upArrow ? -1 : 1);
      return;
    }
    if (key.ctrl && (char === "p" || char === "n")) {
      recall(char === "p" ? -1 : 1);
      return;
    }
    if (editWithKey(char, key)) return;
    if (!key.ctrl && !key.meta && !key.tab && char) {
      // Ink can bundle text and legacy control keys into one event.
      const enter = char.endsWith("\r");
      const typed = enter ? char.slice(0, -1) : char;
      if (/[\r\n]/.test(typed)) {
        insert(inputText(char));
        return;
      }
      for (const part of typed.split(
        /([\x01\x02\x04\x05\x06\t\x0b\x15\x17])/,
      )) {
        const code = part.charCodeAt(0);
        if (part === "\t") completeCommand();
        else if (part.length === 1 && code < 32)
          editWithKey(String.fromCharCode(code + 96), { ...key, ctrl: true });
        else insert(inputText(part));
      }
      if (enter) send();
    }
  });

  if (blocked) return null;

  return (
    <Box
      ref={prompt}
      flexDirection="column"
      flexShrink={0}
      marginTop={framed ? 1 : 0}
      marginX={frameInset}
    >
      <Box
        {...(framed ? { borderStyle: "single" as const } : {})}
        borderLeft={false}
        borderRight={false}
        {...borderStyle(theme)}
      >
        <Box width={prefixWidth} flexShrink={0}>
          <Text color={theme.accent} bold>
            ›
          </Text>
        </Box>
        <Box flexDirection="column" flexGrow={1} minWidth={0}>
          {!draft.text ? (
            <Text dimColor wrap="truncate-end">
              {busy ? "Draft a follow-up…" : 'Try "explain this project"'}
            </Text>
          ) : (
            rows.slice(firstRow, firstRow + draftHeight).map((row, index) => (
              <Text key={index} wrap="truncate-end">
                {row.text || "\u00a0"}
              </Text>
            ))
          )}
        </Box>
      </Box>
      {menuHeight > 0 && (
        <Box flexDirection="column" paddingLeft={prefixWidth}>
          {matches
            .slice(firstMatch, firstMatch + menuHeight)
            .map(({ name, description }, offset) => {
              const index = firstMatch + offset;
              return (
                <Box key={name} {...rowStyle(theme, index === selected)}>
                  <Box width={11} flexShrink={0}>
                    <Text bold={index === selected}>
                      <Text color={theme.accent}>
                        {index === selected ? "› " : "  "}
                      </Text>
                      <Text inverse={!theme.paint && index === selected}>
                        {name}
                      </Text>
                    </Text>
                  </Box>
                  {width >= 27 && (
                    <Text
                      dimColor={!theme.paint || index !== selected}
                      wrap="truncate-end"
                    >
                      {description}
                    </Text>
                  )}
                </Box>
              );
            })}
        </Box>
      )}
    </Box>
  );
}
