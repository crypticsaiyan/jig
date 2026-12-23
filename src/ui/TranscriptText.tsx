import { createContext, useContext, type ComponentProps } from "react";
import { Text } from "ink";

export const Dimmed = createContext(false);

export function TranscriptText({
  bold = false,
  dimColor = false,
  ...props
}: ComponentProps<typeof Text>) {
  const dimmed = useContext(Dimmed);
  return (
    <Text {...props} bold={!dimmed && bold} dimColor={dimmed || dimColor} />
  );
}
