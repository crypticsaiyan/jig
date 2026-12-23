import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Box,
  Text,
  measureElement,
  useBoxMetrics,
  useInput,
  type DOMElement,
} from "ink";
import { ItemView } from "./ItemView";
import { mouseTarget, parseMouse } from "./mouse";
import { accent } from "./theme";
import type { Item } from "./types";
import { Dimmed } from "./TranscriptText";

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

  return items.map((item, index) => {
    const dimmed =
      emphasis === "approval" ||
      (emphasis === "latest" &&
        (index < latestPrompt ||
          (item.kind === "user" && (running || latestReply > index)) ||
          (item.kind === "assistant" && (streaming || index < latestReply)) ||
          (item.kind === "tool" &&
            item.ok &&
            (running || latestReply > index))));

    return (
      <Dimmed.Provider key={item.id} value={dimmed}>
        <ItemView item={item} width={width} />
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
  children,
}: {
  items: readonly Item[];
  width: number;
  fullscreen: boolean;
  approval: object | undefined;
  running: boolean;
  streaming: boolean;
  pickerOpen: boolean;
  children: ReactNode;
}) {
  const viewport = useRef<DOMElement>(null);
  const content = useRef<DOMElement>(null);
  const scrollbar = useRef<DOMElement>(null);
  const dragOffset = useRef<number | undefined>(undefined);
  const { height } = useBoxMetrics(viewport);
  const { height: contentHeight } = useBoxMetrics(content);
  const [position, setPosition] = useState<number | undefined>();
  const bottom = Math.max(0, contentHeight - height);
  const offset = Math.min(position ?? bottom, bottom);
  const thumbHeight =
    bottom > 0
      ? Math.max(1, Math.floor((height * height) / contentHeight))
      : height;
  const track = height - thumbHeight;
  const thumbTop = bottom > 0 ? Math.round((offset / bottom) * track) : 0;
  const lastPrompt = items.findLast((item) => item.kind === "user")?.id;
  const contentWidth = Math.max(1, width - 1);
  const transcript = (
    <>
      <TranscriptItems
        items={items}
        width={contentWidth}
        emphasis={
          offset < bottom
            ? "none"
            : approval || pickerOpen
              ? "approval"
              : "latest"
        }
        running={running}
        streaming={streaming}
      />
      {children}
    </>
  );

  useEffect(() => {
    dragOffset.current = undefined;
    setPosition(undefined);
  }, [lastPrompt, approval]);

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
        if (mouse.action === "release") dragOffset.current = undefined;
        if (mouse.action === "wheel" && mouse.button < 2)
          scrollBy(mouse.button === 0 ? -3 : 3);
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
