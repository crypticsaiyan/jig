import { Box, useAnimation } from "ink";
import { UI } from "../config";
import { AssistantReply, ToolLine } from "./ItemView";
import { liveLines, type LiveTool } from "./liveTools";
import { accent } from "./theme";
import { Dimmed, TranscriptText as Text } from "./TranscriptText";

const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export function Activity({
  text,
  reasoning,
  tools,
  waiting,
  width,
  height,
}: {
  text: string;
  reasoning: string;
  tools: LiveTool[];
  waiting: boolean;
  width: number;
  height: number;
}) {
  const { frame, time } = useAnimation({
    interval: 100,
    isActive: !waiting && !tools.length,
  });
  const lines = liveLines(tools, UI.liveDoneChildren);
  const visibleTools = Math.max(2, Math.floor(height / 3));
  const hiddenTools = Math.max(0, lines.length - visibleTools);
  const previewRows = Math.max(2, Math.min(height - 10, 8));
  const previewChars = previewRows * Math.max(12, width - 4);
  const preview = text
    .slice(-previewChars)
    .split("\n")
    .slice(-previewRows)
    .join("\n");

  return (
    <Dimmed.Provider value={waiting}>
      <Box flexDirection="column" marginTop={1}>
        {text ? (
          <AssistantReply>
            <Text>
              {text.length > preview.length ? `…${preview}` : preview}
            </Text>
          </AssistantReply>
        ) : null}
        {hiddenTools > 0 && <Text dimColor>{hiddenTools} more tool lines</Text>}
        {lines.slice(hiddenTools).map((line, index) =>
          line.kind === "more" ? (
            <Box
              key={`more-${index}`}
              paddingLeft={Math.min(line.depth, 4) * 2}
            >
              <Text dimColor>… {line.count} more done</Text>
            </Box>
          ) : (
            <Dimmed.Provider
              key={line.tool.id}
              value={waiting || line.tool.ok === true}
            >
              <ToolLine {...line.tool} width={width} />
            </Dimmed.Provider>
          ),
        )}
        {!waiting && !tools.length && (
          <Text wrap="truncate-end">
            <Text color={accent}>
              {frames[frame % frames.length]} {text ? "Responding" : "Thinking"}
            </Text>
            <Text dimColor> · {Math.floor(time / 1000)}s</Text>
          </Text>
        )}
        {!waiting && !text && !tools.length && reasoning.trim() && (
          <Text dimColor wrap="truncate-end">
            {reasoning
              .trim()
              .slice(-UI.reasoningTailChars)
              .replace(/\s+/g, " ")}
          </Text>
        )}
      </Box>
    </Dimmed.Provider>
  );
}
