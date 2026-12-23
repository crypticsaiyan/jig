import { useEffect, useRef, useState } from "react";
import { Box, useInput, usePaste, type DOMElement } from "ink";
import { mouseTarget, parseMouse } from "./mouse";
import { borderStyle, rowStyle, useTheme } from "./theme";
import { TranscriptText as Text } from "./TranscriptText";

export type PickerOption = {
  id: string;
  title: string;
  detail: string;
  search?: string;
  swatches?: string[]; // colors shown as dots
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
  initialId,
  options,
  error,
  width,
  height,
  onSelect,
  onHighlight,
  onClose,
}: {
  title: string;
  initialQuery: string;
  initialId?: string | undefined;
  options: PickerOption[] | undefined;
  error: string | undefined;
  width: number;
  height: number;
  onSelect: (id: string) => void;
  onHighlight?: ((id: string | undefined) => void) | undefined;
  onClose: () => void;
}) {
  const theme = useTheme();
  const [state, setState] = useState(() => ({
    query: initialQuery,
    selected: Math.max(
      0,
      matching(options ?? [], initialQuery).findIndex(
        ({ id }) => id === initialId,
      ),
    ),
  }));
  const stateRef = useRef(state);
  const list = useRef<DOMElement>(null);
  const matches = matching(options ?? [], state.query);
  const framed = height >= 9;
  const limit = Math.max(1, Math.min(7, height - 8));
  const first = Math.max(0, state.selected - limit + 1);

  const highlighted = matches[state.selected]?.id;
  useEffect(() => onHighlight?.(highlighted), [highlighted]);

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
      {...borderStyle(theme)}
    >
      {height >= 5 && (
        <Text bold color={theme.accent}>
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
        <Text color={theme.failure} wrap="truncate-end">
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
              <Box key={option.id} gap={1} {...rowStyle(theme, selected)}>
                <Box flexGrow={1} minWidth={0}>
                  <Text wrap="truncate-end">
                    <Text color={theme.accent}>{selected ? "› " : "  "}</Text>
                    <Text inverse={!theme.paint && selected}>
                      {option.title}
                    </Text>
                  </Text>
                </Box>
                {option.swatches && width >= 40 && (
                  <Box flexShrink={0}>
                    {option.swatches.map((color, i) => (
                      <Text key={i} color={color}>
                        {"● "}
                      </Text>
                    ))}
                  </Box>
                )}
                {width >= 55 && (
                  <Box maxWidth={Math.floor(width * 0.48)} flexShrink={0}>
                    <Text
                      dimColor={!theme.paint || !selected}
                      wrap="truncate-end"
                    >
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
