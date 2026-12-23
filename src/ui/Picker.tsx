import { useRef, useState } from "react";
import { Box, Text, useInput, usePaste, type DOMElement } from "ink";
import { mouseTarget, parseMouse } from "./mouse";
import { accent, failure } from "./theme";

export type PickerOption = {
  id: string;
  title: string;
  detail: string;
  search?: string;
};

function matching(options: PickerOption[], query: string): PickerOption[] {
  const words = query.toLowerCase().trim().split(/\s+/);
  return options.filter(({ id, title, search }) => {
    const label = `${id} ${title} ${search ?? ""}`.toLowerCase();
    return words.every((word) => label.includes(word));
  });
}

export function Picker({
  title,
  initialQuery,
  options,
  error,
  width,
  height,
  onSelect,
  onClose,
}: {
  title: string;
  initialQuery: string;
  options: PickerOption[] | undefined;
  error: string | undefined;
  width: number;
  height: number;
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const [state, setState] = useState({ query: initialQuery, selected: 0 });
  const stateRef = useRef(state);
  const list = useRef<DOMElement>(null);
  const matches = matching(options ?? [], state.query);
  const framed = height >= 9;
  const limit = Math.max(1, Math.min(7, height - 8));
  const first = Math.max(0, state.selected - limit + 1);

  function update(query: string, selected: number) {
    const next = { query, selected };
    stateRef.current = next;
    setState(next);
  }

  function append(value: string) {
    const text = value.replace(/[\x00-\x1f\x7f-\x9f]+/g, " ");
    if (text) update(stateRef.current.query + text, 0);
  }

  function move(step: number) {
    const { query, selected } = stateRef.current;
    const last = matching(options ?? [], query).length - 1;
    update(query, Math.max(0, Math.min(last, selected + step)));
  }

  function choose() {
    const { query, selected } = stateRef.current;
    const choice = matching(options ?? [], query)[selected];
    if (choice) onSelect(choice.id);
  }

  usePaste(append);

  useInput((char, key) => {
    if (key.eventType === "release") return;
    const mouse = parseMouse(char);
    if (mouse) {
      const point = mouseTarget(list.current, mouse);
      if (!point) return;
      if (mouse.action === "wheel" && mouse.button < 2)
        move(mouse.button === 0 ? -3 : 3);
      if (mouse.action === "press" && mouse.button === 0) {
        if (matches[first + point.y])
          update(stateRef.current.query, first + point.y);
      }
      return;
    }
    if (key.escape || (key.ctrl && char === "c")) {
      onClose();
    } else if (key.upArrow || key.downArrow || key.pageUp || key.pageDown) {
      move(
        (key.upArrow || key.pageUp ? -1 : 1) *
          (key.pageUp || key.pageDown ? limit : 1),
      );
    } else if (key.return && !key.meta && !key.ctrl && !key.shift) {
      choose();
    } else if (key.backspace) {
      const points = Array.from(stateRef.current.query);
      update(points.slice(0, -1).join(""), 0);
    } else if (key.ctrl && char === "u") {
      update("", 0);
    } else if (char && !key.ctrl && !key.meta && !key.tab && !key.return) {
      if (char.endsWith("\r") && !/[\r\n]/.test(char.slice(0, -1))) {
        append(char.slice(0, -1));
        choose();
      } else {
        append(char);
      }
    }
  });

  return (
    <Box
      flexDirection="column"
      marginX={1}
      flexShrink={0}
      {...(framed ? { borderStyle: "single" as const } : {})}
      borderLeft={false}
      borderRight={false}
      borderDimColor
    >
      {height >= 5 && (
        <Text bold color={accent}>
          {title}
        </Text>
      )}
      <Text wrap="truncate-end">
        {state.query ? (
          <>
            {state.query}
            <Text inverse>{"\u00a0"}</Text>
          </>
        ) : (
          <Text dimColor>Type to search…</Text>
        )}
      </Text>
      {error ? (
        <Text color={failure} wrap="truncate-end">
          {error}
        </Text>
      ) : !options ? (
        <Text dimColor>Loading…</Text>
      ) : !matches.length ? (
        <Text dimColor>{options.length ? "No matches" : "No entries"}</Text>
      ) : (
        <Box ref={list} flexDirection="column">
          {matches.slice(first, first + limit).map((option, index) => {
            const selected = first + index === state.selected;
            return (
              <Box key={option.id} gap={1}>
                <Box flexGrow={1} minWidth={0}>
                  <Text wrap="truncate-end">
                    <Text color={accent}>{selected ? "› " : "  "}</Text>
                    <Text inverse={selected}>{option.title}</Text>
                  </Text>
                </Box>
                {width >= 55 && (
                  <Box maxWidth={Math.floor(width * 0.48)} flexShrink={0}>
                    <Text dimColor wrap="truncate-end">
                      {option.detail}
                    </Text>
                  </Box>
                )}
              </Box>
            );
          })}
        </Box>
      )}
      {framed && (
        <Text dimColor wrap="truncate-end">
          ↑↓ select · Enter confirm · Esc close
        </Text>
      )}
    </Box>
  );
}
