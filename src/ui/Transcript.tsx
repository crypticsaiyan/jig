import {
  memo,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { stripVTControlCharacters } from "node:util";
import {
  Box,
  measureElement,
  renderToString,
  useBoxMetrics,
  useInput,
  type DOMElement,
} from "ink";
import { useKeepCursor } from "./cursor";
import { Expanded } from "./expanded";
import { ItemView } from "./ItemView";
import { mouseTarget, parseMouse } from "./mouse";
import { useTheme } from "./theme";
import type { Item } from "./types";
import { Dimmed, TranscriptText as Text } from "./TranscriptText";
import { selectedRows, type Cell } from "./selection";

type Selection = {
  lines: string[];
  anchor: Cell;
  end: Cell;
  offset: number;
};

function callsUnder(items: readonly Item[], index: number) {
  const parent = items[index]!;
  if (parent.kind !== "tool" || parent.name !== "subagent") return 0;
  let end = index + 1;
  for (; end < items.length; end++) {
    const item = items[end]!;
    if (item.kind !== "tool" || item.depth <= parent.depth) break;
  }
  return end - index - 1;
}

export const TranscriptItems = memo(function TranscriptItems({
  items,
  width,
  emphasis = "none",
  running = false,
  streaming = false,
}: {
  items: readonly Item[];
  width: number;
  emphasis?: "none" | "latest" | "approval";
  running?: boolean;
  streaming?: boolean;
}) {
  const latestPrompt = items.findLastIndex((item) => item.kind === "user");
  const latestReply = items.findLastIndex((item) => item.kind === "assistant");

  const { isOpen } = useContext(Expanded);
  let closedDepth = Infinity;

  return items.map((item, index) => {
    // a sub-agent's calls follow it, one level deeper
    if (item.kind !== "tool") closedDepth = Infinity;
    else if (item.depth > closedDepth) return null;
    else
      closedDepth =
        item.name === "subagent" && !isOpen(item.callId ?? String(item.id))
          ? item.depth
          : Infinity;
    const dimmed =
      emphasis === "approval" ||
      (emphasis === "latest" &&
        (index < latestPrompt ||
          (item.kind === "user" && (running || latestReply > index)) ||
          (item.kind === "assistant" && (streaming || index < latestReply)) ||
          ((item.kind === "compaction" || (item.kind === "tool" && item.ok)) &&
            (running || latestReply > index))));

    return (
      <Dimmed.Provider key={item.id} value={dimmed}>
        <ItemView item={item} width={width} calls={callsUnder(items, index)} />
      </Dimmed.Provider>
    );
  });
});

export function Transcript({
  items,
  width,
  fullscreen,
  approval,
  running,
  streaming,
  pickerOpen,
  previewing,
  mouseEnabled,
  onCopy,
  children,
}: {
  items: readonly Item[];
  width: number;
  fullscreen: boolean;
  approval: object | undefined;
  running: boolean;
  streaming: boolean;
  pickerOpen: boolean;
  previewing: boolean; // theme picker: show the transcript undimmed
  mouseEnabled: boolean;
  onCopy: (text: string) => void;
  children: ReactNode;
}) {
  useKeepCursor();
  const { accent } = useTheme();
  const viewport = useRef<DOMElement>(null);
  const content = useRef<DOMElement>(null);
  const scrollbar = useRef<DOMElement>(null);
  const dragOffset = useRef<number | undefined>(undefined);
  const selectionAnchor = useRef<Cell | undefined>(undefined);
  const selectionRef = useRef<Selection | undefined>(undefined);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [selection, setSelection] = useState<Selection>();
  const { height } = useBoxMetrics(viewport);
  const { height: contentHeight } = useBoxMetrics(content);
  const [position, setPosition] = useState<number | undefined>();
  const bottom = Math.max(0, contentHeight - height);
  const offset = Math.min(selection?.offset ?? position ?? bottom, bottom);
  const thumbHeight =
    bottom > 0
      ? Math.max(1, Math.floor((height * height) / contentHeight))
      : height;
  const track = height - thumbHeight;
  const thumbTop = bottom > 0 ? Math.round((offset / bottom) * track) : 0;
  const lastPrompt = items.findLast((item) => item.kind === "user")?.id;
  const contentWidth = Math.max(1, width - 1);
  const expansion = {
    isOpen: (id: string) => expanded.has(id),
    toggle: (id: string) => {
      setExpanded((previous) => {
        const next = new Set(previous);
        if (!next.delete(id)) next.add(id);
        return next;
      });
      // keep the clicked line in place, unless following live output
      if (!running) setPosition(offset);
    },
  };
  const transcript = (
    <Expanded.Provider value={expansion}>
      <TranscriptItems
        items={items}
        width={contentWidth}
        emphasis={
          offset < bottom
            ? "none"
            : approval || (pickerOpen && !previewing)
              ? "approval"
              : "latest"
        }
        running={running}
        streaming={streaming}
      />
      {children}
    </Expanded.Provider>
  );

  useEffect(() => {
    dragOffset.current = undefined;
    setPosition(undefined);
  }, [lastPrompt, approval]);

  useEffect(() => {
    selectionAnchor.current = undefined;
    selectionRef.current = undefined;
    setSelection(undefined);
  }, [width, height, mouseEnabled, pickerOpen, lastPrompt, approval]);

  function selectTo(end: Cell) {
    const anchor = selectionAnchor.current;
    if (!anchor) return;
    const previous = selectionRef.current;
    if (!previous && anchor.x === end.x && anchor.y === end.y) return;
    // Snapshot the visible rows and keep the scroll position fixed during the drag.
    const lines =
      previous?.lines ??
      stripVTControlCharacters(
        renderToString(
          <Box
            width={contentWidth}
            height={height}
            overflow="hidden"
            flexDirection="column"
          >
            <Box
              width={contentWidth}
              top={-offset}
              flexDirection="column"
              flexShrink={0}
            >
              {transcript}
            </Box>
          </Box>,
          { columns: contentWidth },
        ),
      ).split("\n");
    const next = { lines, anchor, end, offset: previous?.offset ?? offset };
    selectionRef.current = next;
    setSelection(next);
  }

  function clearSelection() {
    selectionAnchor.current = undefined;
    selectionRef.current = undefined;
    setSelection(undefined);
  }

  function viewportCell(point: Cell) {
    if (!viewport.current) return undefined;
    const bounds = measureElement(viewport.current);
    return {
      x: Math.max(0, Math.min(contentWidth - 1, point.x - bounds.x)),
      y: Math.max(0, Math.min(height - 1, point.y - bounds.y)),
    };
  }

  function finishSelection() {
    const active = selectionRef.current;
    clearSelection();
    if (
      !active ||
      (active.anchor.x === active.end.x && active.anchor.y === active.end.y)
    )
      return;
    const text = selectedRows(active.lines, active.anchor, active.end)
      .map((row) => row.text)
      .join("\n");
    if (text.trim()) onCopy(text);
  }

  function scrollBy(delta: number) {
    setPosition((previous) => {
      const current = Math.min(previous ?? bottom, bottom);
      const next = current + delta;
      return next >= bottom ? undefined : Math.max(0, next);
    });
  }

  useInput(
    (char, key) => {
      const mouse = parseMouse(char);
      if (mouse) {
        if (!mouseEnabled) return;
        if (mouse.action === "release") {
          const end = viewportCell(mouse);
          if (selectionRef.current && end) selectTo(end);
          finishSelection();
          dragOffset.current = undefined;
          return;
        }
        if (
          mouse.action === "wheel" &&
          mouse.button < 2 &&
          !selectionAnchor.current
        )
          scrollBy(mouse.button === 0 ? -3 : 3);
        if (mouse.action === "press" && mouse.button === 0) {
          clearSelection();
          const point = mouseTarget(viewport.current, mouse);
          selectionAnchor.current =
            point && point.x < contentWidth ? point : undefined;
        } else if (
          mouse.action === "drag" &&
          mouse.button === 0 &&
          selectionAnchor.current
        ) {
          const end = viewportCell(mouse);
          if (end) selectTo(end);
          return;
        }
        if (!scrollbar.current || track <= 0 || mouse.button !== 0) return;
        if (mouse.action === "press") {
          dragOffset.current = undefined;
          const point = mouseTarget(scrollbar.current, mouse);
          if (!point) return;
          const withinThumb =
            point.y >= thumbTop && point.y < thumbTop + thumbHeight;
          dragOffset.current = withinThumb
            ? point.y - thumbTop
            : Math.floor(thumbHeight / 2);
          if (withinThumb) return;
        } else if (mouse.action !== "drag") {
          return;
        }
        if (dragOffset.current === undefined) return;
        const y =
          mouse.y - measureElement(scrollbar.current).y - dragOffset.current;
        const next = Math.round((Math.max(0, y) * bottom) / track);
        setPosition(next >= bottom ? undefined : next);
        return;
      }
      if (key.eventType === "release") return;
      if (selectionAnchor.current) clearSelection();
      if (key.ctrl && (key.home || key.end)) {
        setPosition(key.home ? 0 : undefined);
        return;
      }
      if (!key.pageUp && !key.pageDown) return;
      scrollBy(Math.max(1, height - 2) * (key.pageUp ? -1 : 1));
    },
    { isActive: fullscreen && !pickerOpen },
  );

  if (!fullscreen) {
    return (
      <>
        <TranscriptItems items={items} width={width} />
        {children}
      </>
    );
  }

  return (
    <Box
      flexDirection="column"
      flexBasis={0}
      flexGrow={1}
      flexShrink={1}
      minHeight={0}
    >
      <Box
        ref={viewport}
        flexGrow={1}
        flexShrink={1}
        flexBasis={0}
        minHeight={0}
        overflow="hidden"
        flexDirection="column"
      >
        <Box
          ref={content}
          flexDirection="column"
          flexShrink={0}
          width={contentWidth}
          top={-offset}
        >
          {transcript}
        </Box>
        {selection &&
          selectedRows(selection.lines, selection.anchor, selection.end).map(
            ({ x, y, text }) =>
              text ? (
                <Box key={y} position="absolute" top={y} left={x}>
                  <Text inverse>{text}</Text>
                </Box>
              ) : null,
          )}
        {track > 0 && (
          <Box
            ref={scrollbar}
            position="absolute"
            right={0}
            top={0}
            width={1}
            height={height}
            flexDirection="column"
          >
            {Array.from({ length: height }, (_, i) =>
              i >= thumbTop && i < thumbTop + thumbHeight ? (
                <Text key={i} color={accent}>
                  ┃
                </Text>
              ) : (
                <Text key={i} dimColor>
                  │
                </Text>
              ),
            )}
          </Box>
        )}
      </Box>
    </Box>
  );
}
