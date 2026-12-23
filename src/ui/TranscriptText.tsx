import { createContext, useContext, type ComponentProps } from "react";
import { Text } from "ink";
import { fade, useTheme } from "./theme";

export const Dimmed = createContext(false);
const Nested = createContext(false);

export function TranscriptText({
  bold = false,
  dimColor = false,
  color,
  children,
  ...props
}: ComponentProps<typeof Text>) {
  const dimmed = useContext(Dimmed);
  const nested = useContext(Nested);
  const theme = useTheme();
  const { paint } = theme;
  // nested text without a color inherits its parent's
  const own =
    paint && dimColor
      ? paint.muted
      : (color ?? (nested ? undefined : paint?.text));
  const shown = dimmed && own && !dimColor ? fade(theme, own) : own;
  return (
    <Text
      {...props}
      {...(shown ? { color: shown } : {})}
      bold={!dimmed && bold}
      dimColor={!paint && (dimmed || dimColor)}
    >
      <Nested.Provider value={true}>{children}</Nested.Provider>
    </Text>
  );
}
