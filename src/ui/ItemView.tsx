import { useContext, type ReactNode } from "react";
import { Box } from "ink";
import { Banner } from "./Banner";
import type { Item } from "./types";
import type { ToolResult } from "./summarize";
import { Markdown } from "./Markdown";
import { accent, failure, success, userBackground, warning } from "./theme";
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
  const dimmed = useContext(Dimmed);
  return (
    <Box
      marginTop={1}
      paddingX={1}
      {...(background && !dimmed ? { backgroundColor: background } : {})}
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
  name,
  summary,
  ok,
  depth,
  detail,
  status,
  width,
}: Partial<ToolResult> & {
  name: string;
  summary: string;
  depth: number;
  width: number;
}) {
  const dimmed = useContext(Dimmed);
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

  return (
    <Box
      marginLeft={indent + 1}
      marginRight={1}
      flexDirection="column"
      borderStyle="single"
      borderTop={false}
      borderRight={false}
      borderBottom={false}
      borderColor={color}
      borderDimColor={dimmed}
      paddingX={1}
    >
      <Box gap={1}>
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
    </Box>
  );
}

export function ItemView({ item, width }: { item: Item; width: number }) {
  const dimmed = useContext(Dimmed);
  switch (item.kind) {
    case "banner":
      return (
        <Banner directory={item.directory} title={item.title} width={width} />
      );
    case "user":
      return (
        <MarkedMessage
          marker="›"
          color="cyanBright"
          background={userBackground}
        >
          <Text {...(dimmed ? {} : { color: "whiteBright" })}>
            {item.text.replaceAll("\t", "    ")}
          </Text>
        </MarkedMessage>
      );
    case "assistant":
      return (
        <AssistantReply>
          <Markdown text={item.text} width={Math.max(1, width - 4)} />
        </AssistantReply>
      );
    case "info":
    case "error":
      return (
        <MarkedMessage
          marker={item.kind === "error" ? "!" : "–"}
          color={item.kind === "error" ? failure : accent}
        >
          <Text>{item.text}</Text>
        </MarkedMessage>
      );
    case "tool":
      return <ToolLine {...item} width={width} />;
  }
}
