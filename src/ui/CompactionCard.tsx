import { Box, useAnimation } from "ink";
import type { ContextLimits } from "./ContextWindow";
import { Card } from "./ItemView";
import { FilledMascot, useMascotFits } from "./Mascot";
import { summarizeCompaction } from "./summarize";
import { useTheme } from "./theme";
import { TranscriptText as Text } from "./TranscriptText";
import type { Compaction } from "../loop/types";

const DRAIN_MS = 4000;

// the jay drains while the summary is written, then shows what is left
export function CompactionCard({
  tokensBefore,
  done,
  window,
  limits,
  width,
}: {
  tokensBefore: number;
  done?: Compaction; // unset while running
  window: number;
  limits: ContextLimits;
  width: number;
}) {
  const { accent, failure, success, warning } = useTheme();
  const fits = useMascotFits(width);
  const { time } = useAnimation({ interval: 120, isActive: !done });
  // progress is unknown, so it slows down and never runs dry
  const tokens = done
    ? done.tokensAfter
    : tokensBefore * (0.12 + 0.88 * Math.exp(-time / DRAIN_MS));
  const percent = (tokens / window) * 100;
  const color =
    percent >= limits.dangerAt
      ? failure
      : percent >= limits.warnAt
        ? warning
        : success;
  const { summary, detail } = done
    ? summarizeCompaction(done, window)
    : {
        summary: "Summarizing earlier messages",
        detail: `${Math.floor(time / 1000)}s`,
      };

  return (
    <Box marginTop={1} flexDirection="column">
      <Card color={done ? success : accent}>
        <Box gap={4} paddingLeft={fits ? 2 : 0} alignItems="center">
          {fits && (
            <FilledMascot
              mood="idle"
              still
              scale={1}
              fill={[{ color, share: tokens / window }]}
              {...(!done && { drip: Math.floor(time / 120) })}
            />
          )}
          <Box flexDirection="column" flexGrow={1} flexBasis={0} minWidth={0}>
            <Box gap={1}>
              <Box flexGrow={1} minWidth={0}>
                <Text bold wrap="truncate-end">
                  Compact context
                </Text>
              </Box>
              <Text bold color={done ? success : accent}>
                {done ? "Done" : "Running"}
              </Text>
            </Box>
            <Text wrap="truncate-end">{summary}</Text>
            <Text dimColor wrap="truncate-end">
              {detail}
            </Text>
          </Box>
        </Box>
      </Card>
    </Box>
  );
}
