import { useContext, useRef } from "react";
import { Box, useInput, type DOMElement } from "ink";
import { Expanded } from "./expanded";
import { TinyMascot, useMascotFits } from "./Mascot";
import { mouseTarget, parseMouse } from "./mouse";
import type { ToolResult } from "./summarize";
import { TranscriptText as Text } from "./TranscriptText";

export function SubagentLine({
  id,
  summary,
  ok,
  status,
  detail,
  calls,
  label,
  color,
  width,
}: Pick<ToolResult, "status" | "detail"> & {
  id: string;
  ok: boolean | undefined; // unset while running
  summary: string;
  calls: number;
  label: string;
  color: string;
  width: number;
}) {
  const { isOpen, toggle } = useContext(Expanded);
  const open = isOpen(id);
  const fits = useMascotFits(width);
  const header = useRef<DOMElement>(null);
  const pressed = useRef(false);
  useInput(
    (char) => {
      const mouse = parseMouse(char);
      if (!mouse) return;
      const inside =
        mouse.button === 0 && Boolean(mouseTarget(header.current, mouse));
      if (mouse.action === "release" && pressed.current && inside) toggle?.(id);
      // a drag selects text, so it isn't a click
      pressed.current = mouse.action === "press" && inside;
    },
    { isActive: Boolean(toggle) },
  );

  const mood = status || ok ? "idle" : ok === undefined ? "dance" : "oops";
  const note = detail ?? (calls ? `${calls} tool${calls > 1 ? "s" : ""}` : "");

  return (
    <Box flexDirection="column">
      <Box ref={header} gap={1}>
        {fits && <TinyMascot mood={mood} color={color} />}
        <Box flexShrink={0}>
          <Text bold>
            {toggle ? (open ? "▾ " : "▸ ") : ""}
            Subagent
          </Text>
        </Box>
        <Box flexGrow={1} flexBasis={0} minWidth={0}>
          {!open && (
            <Text dimColor wrap="truncate-end">
              {summary}
            </Text>
          )}
        </Box>
        {fits && note && !open && (
          <Box flexShrink={0}>
            <Text dimColor>{note}</Text>
          </Box>
        )}
        <Box flexShrink={0}>
          <Text color={color} bold>
            {label}
          </Text>
        </Box>
      </Box>
      {open && summary && <Text>{summary}</Text>}
      {open && detail && <Text dimColor>{detail}</Text>}
    </Box>
  );
}
