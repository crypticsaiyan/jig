import { useEffect, useState } from "react";
import { Box, useStdout } from "ink";
import { useKeepCursor } from "./cursor";
import { displayDirectory } from "./directory";
import { Mascot, useMascotFits } from "./Mascot";
import { useTheme } from "./theme";
import { TranscriptText as Text } from "./TranscriptText";

const GREETING_MS = 2000;

export function Banner({
  directory,
  title,
  width,
}: {
  directory: string;
  title: string;
  width: number;
}) {
  useKeepCursor();
  const { accent } = useTheme();
  const { stdout } = useStdout();
  const fits = useMascotFits(width);
  const animate = stdout.isTTY && fits;
  // starts at rest: copy and exit re-render only the first frame
  const [greeting, setGreeting] = useState(false);

  useEffect(() => {
    if (!animate) return;
    setGreeting(true);
    const timer = setTimeout(() => setGreeting(false), GREETING_MS);
    return () => clearTimeout(timer);
  }, [animate]);

  return (
    <Box paddingY={1} paddingX={1} gap={2} alignItems="center">
      {fits && <Mascot mood={greeting ? "dance" : "idle"} still={!greeting} />}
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
