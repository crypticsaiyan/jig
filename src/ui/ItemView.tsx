import { useContext, type ReactNode } from "react";
import { Box } from "ink";
import { Banner } from "./Banner";
import type { Item } from "./types";
import type { ToolResult } from "./summarize";
import { MiniMascot, TinyMascot, useMascotFits } from "./Mascot";
import { SubagentLine } from "./SubagentLine";
import { Markdown } from "./Markdown";
import { fade, userStyle, useTheme } from "./theme";
import { Dimmed, TranscriptText as Text } from "./TranscriptText";

const toolLabels = new Map([
  ["bash", "Shell"],
  ["read_file", "Read file"],
  ["write_file", "Write file"],
  ["str_replace", "Edit file"],
  ["load_skill", "Load skill"],
  ["web_search", "Search web"],
  ["web_fetch", "Fetch page"],
  ["subagent", "Subagent"],
  ["compact", "Compact context"],
]);

function MarkedMessage({
  marker,
  color,
  background,
  children,
}: {
  marker: string;
  color?: string;
  background?: string;
  children: ReactNode;
}) {
  return (
    <Box
      marginTop={1}
      paddingX={1}
      {...(background ? { backgroundColor: background } : {})}
    >
      <Box flexShrink={0} width={2}>
        <Text bold {...(color ? { color } : {})}>
          {marker}
        </Text>
      </Box>
      <Box flexDirection="column" flexGrow={1} minWidth={0}>
        {children}
      </Box>
    </Box>
  );
}

export function AssistantReply({ children }: { children: ReactNode }) {
  return <MarkedMessage marker="•">{children}</MarkedMessage>;
}

export function ToolLine({
  id,
  name,
  summary,
  ok,
  depth,
  detail,
  status,
  calls = 0,
  width,
}: Partial<ToolResult> & {
  id: string;
  name: string;
  summary: string;
  depth: number;
  calls?: number; // made by this sub-agent
  width: number;
}) {
  const dimmed = useContext(Dimmed);
  const theme = useTheme();
  const { accent, failure, success, warning, paint } = theme;
  const color = status
    ? warning
    : ok === undefined
      ? accent
      : ok
        ? success
        : failure;
  const label =
    status ?? (ok === undefined ? "Running" : ok ? "Done" : "Failed");
  const indent = Math.min(depth * 2, Math.max(0, Math.min(width - 24, 8)));
  const toolName = toolLabels.get(name) ?? name;
  const fits = useMascotFits(width - indent);

  return (
    <Box
      marginLeft={indent + 1}
      marginRight={1}
      flexDirection="column"
      borderStyle="single"
      borderTop={false}
      borderRight={false}
      borderBottom={false}
      borderColor={dimmed ? fade(theme, color) : color}
      borderDimColor={dimmed && !paint}
      {...(paint ? { borderBackgroundColor: paint.background } : {})}
      paddingX={1}
    >
      {name === "subagent" ? (
        <SubagentLine
          {...{ id, summary, ok, status, detail, calls, label, color }}
          width={width - indent}
        />
      ) : (
        <>
          <Box gap={1}>
            {name === "compact" && fits && (
              <TinyMascot mood={ok ? "idle" : "dance"} color={color} />
            )}
            <Box flexGrow={1} minWidth={0}>
              <Text wrap="truncate-end" bold>
                {toolName}
              </Text>
            </Box>
            <Text color={color} bold>
              {label}
            </Text>
          </Box>
          {summary && <Text wrap="truncate-end">{summary}</Text>}
          {detail && (
            <Text dimColor wrap="truncate-end">
              {detail}
            </Text>
          )}
        </>
      )}
    </Box>
  );
}

export function ItemView({
  item,
  width,
  calls,
}: {
  item: Item;
  width: number;
  calls?: number;
}) {
  const theme = useTheme();
  const { accent, failure } = theme;
  const fits = useMascotFits(width);
  switch (item.kind) {
    case "banner":
      return (
        <Banner directory={item.directory} title={item.title} width={width} />
      );
    case "user": {
      const user = userStyle(theme);
      return (
        // prompts never fade: they mark where each turn starts
        <Dimmed.Provider value={false}>
          <MarkedMessage
            marker="›"
            color={user?.marker ?? accent}
            {...(user ? { background: user.background } : {})}
          >
            <Text {...(user ? { color: user.text } : {})}>
              {item.text.replaceAll("\t", "    ")}
            </Text>
          </MarkedMessage>
        </Dimmed.Provider>
      );
    }
    case "assistant":
      return (
        <AssistantReply>
          <Markdown text={item.text} width={Math.max(1, width - 4)} />
        </AssistantReply>
      );
    case "error":
      if (fits)
        return (
          <Box marginTop={1} paddingX={1} gap={1}>
            <MiniMascot mood="oops" color={failure} />
            <Box flexGrow={1} minWidth={0}>
              <Text>{item.text}</Text>
            </Box>
          </Box>
        );
    // falls through
    case "info":
      return (
        <MarkedMessage
          marker={item.kind === "error" ? "!" : "–"}
          color={item.kind === "error" ? failure : accent}
        >
          <Text>{item.text}</Text>
        </MarkedMessage>
      );
    case "tool":
      return (
        <ToolLine
          {...item}
          id={item.callId ?? String(item.id)}
          {...(calls !== undefined && { calls })}
          width={width}
        />
      );
  }
}
