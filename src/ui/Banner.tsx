import { Box } from "ink";
import { displayDirectory } from "./directory";
import { accent } from "./theme";
import { TranscriptText as Text } from "./TranscriptText";

const LINES = ["  ▀ ▀", "  █ █ █▀█", " ▄█ ▀ ▀██"];

export function Banner({
  directory,
  title,
  width,
}: {
  directory: string;
  title: string;
  width: number;
}) {
  return (
    <Box paddingY={1} paddingX={1} gap={2}>
      {width >= 38 && (
        <Box flexDirection="column" width={10} flexShrink={0}>
          {LINES.map((line, i) => (
            <Text key={i} color={accent}>
              {line}
            </Text>
          ))}
        </Box>
      )}
      <Box flexDirection="column" flexGrow={1} minWidth={0}>
        <Text bold color={accent}>
          jig
        </Text>
        <Text wrap="truncate-start">{displayDirectory(directory)}</Text>
        {title && (
          <Text dimColor wrap="truncate-end">
            Resumed · {title.replace(/\s+/g, " ")}
          </Text>
        )}
      </Box>
    </Box>
  );
}
