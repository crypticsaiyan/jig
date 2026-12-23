// asks for one /config value, in the picker's place

import { Box } from "ink";
import { borderStyle, useTheme } from "./theme";
import { TranscriptText as Text } from "./TranscriptText";
import { useEntry } from "./useEntry";

export function ValuePrompt({
  title,
  hint,
  secret = false,
  width,
  height,
  check,
  onDone,
  onClose,
}: {
  title: string;
  hint: string;
  secret?: boolean;
  width: number;
  height: number;
  check: (value: string) => Promise<string | undefined>;
  onDone: (value: string) => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const { value, busy, error } = useEntry({
    check,
    clearOnError: secret,
    onDone,
    onClose,
  });
  const framed = height >= 9;
  const text = secret ? "•".repeat(value.length) : value;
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
      <Text bold color={theme.accent} wrap="truncate-end">
        {title}
      </Text>
      <Text>
        {text.slice(-Math.max(1, width - 4))}
        <Text inverse>{"\u00a0"}</Text>
      </Text>
      {error ? (
        <Text color={theme.failure} wrap="truncate-end">
          {error}
        </Text>
      ) : (
        <Text dimColor wrap="truncate-end">
          {busy ? "Checking…" : hint}
        </Text>
      )}
      {framed && <Text dimColor>Enter save · Esc back</Text>}
    </Box>
  );
}
