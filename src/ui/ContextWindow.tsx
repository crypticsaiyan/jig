import { Box, useAnimation, useInput } from "ink";
import type { ContextPart, ContextUsage } from "../context/usage";
import { toolLabels } from "./ItemView";
import { FilledMascot, useMascotFits, type moods } from "./Mascot";
import { formatTokens } from "./StatusBar";
import { borderStyle, useTheme } from "./theme";
import { TranscriptText as Text } from "./TranscriptText";

const FILL_MS = 1100;
const LIST_WIDTH = 60;

type Source = ContextPart["source"];

// in the order the model reads them: the jay fills from the feet up
const GROUPS: { title: string; sources: Source[] }[] = [
  { title: "Setup", sources: ["system", "agents", "skills", "tools", "mcp"] },
  { title: "Summary", sources: ["summary"] },
  { title: "Chat", sources: ["user", "assistant"] },
  { title: "Tool output", sources: ["result"] },
];

function label({ source, name = "", count = 1 }: ContextPart): string {
  switch (source) {
    case "system":
      return "prompt";
    case "agents":
      return "AGENTS.md";
    case "skills":
      return "skill list";
    case "tools":
      return "tools";
    case "mcp":
      return `${name} MCP`;
    case "summary":
      return "older messages";
    case "user":
      return "you";
    case "assistant":
      return "jig";
    case "result":
      return `${toolLabels.get(name) ?? name}${count > 1 ? ` ×${count}` : ""}`;
  }
}

export type ContextLimits = { warnAt: number; dangerAt: number }; // percent

export function ContextWindow({
  usage,
  limits,
  width,
  height,
  onClose,
}: {
  usage: ContextUsage;
  limits: ContextLimits;
  width: number;
  height: number;
  onClose: () => void;
}) {
  const theme = useTheme();
  const { accent, failure, success, warning, paint } = theme;
  const { parts, used, window, measured } = usage;
  const { warnAt, dangerAt } = limits;
  const fits = useMascotFits(width);
  const { time } = useAnimation({ interval: 80, isActive: fits });
  const filling = fits && time < FILL_MS;

  useInput((char, key) => {
    if (key.eventType === "release") return;
    if (key.escape || key.return || (key.ctrl && char === "c")) onClose();
  });

  const share = (tokens: number) => (tokens / window) * 100;
  const percent = (tokens: number) => {
    const value = share(tokens);
    return value > 0 && value < 1 ? "<1%" : `${Math.round(value)}%`;
  };
  const level = share(used);
  const color =
    level >= dangerAt ? failure : level >= warnAt ? warning : success;
  // the pose tells how full it is
  const mood: keyof typeof moods = filling
    ? "flap"
    : level >= dangerAt
      ? "oops"
      : "idle";

  const colors = [paint?.muted ?? "gray", success, accent, warning];
  const groups = GROUPS.map(({ title, sources }, i) => {
    const own = parts.filter((part) => sources.includes(part.source));
    return {
      title,
      color: colors[i]!,
      tokens: own.reduce((sum, part) => sum + part.tokens, 0),
      detail: own
        .map((part) => `${label(part)} ${formatTokens(part.tokens)}`)
        .join(" · "),
    };
  });
  const shown = groups.filter((group) => group.tokens);

  const big = width >= 76 && height >= 24;
  const framed = height >= 14;
  const progress = filling ? time / FILL_MS : 1;
  const freeTokens = Math.max(0, window - used);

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
      <Box gap={1}>
        <Box flexGrow={1} minWidth={0}>
          <Text bold color={accent} wrap="truncate-end">
            Context
          </Text>
        </Box>
        <Text bold color={color}>
          {measured ? "" : "~"}
          {formatTokens(used)} / {formatTokens(window)} · {percent(used)}
        </Text>
      </Box>
      <Box gap={3} alignItems="center" {...(big && { paddingY: 1 })}>
        {fits && framed && (
          <Box justifyContent="center" {...(big && { flexGrow: 1 })}>
            <FilledMascot
              mood={mood}
              scale={big ? 2 : 1}
              fill={groups.map((group) => ({
                color: group.color,
                share: (group.tokens / window) * progress,
              }))}
            />
          </Box>
        )}
        <Box
          flexDirection="column"
          minWidth={0}
          {...(big
            ? { width: Math.min(LIST_WIDTH, width - 36) }
            : { flexGrow: 1, flexBasis: 0 })}
        >
          {shown.map((group) => (
            <Row
              key={group.title}
              {...group}
              detail={big ? group.detail : ""}
              percent={percent(group.tokens)}
            />
          ))}
          <Row title="Free" tokens={freeTokens} percent={percent(freeTokens)} />
        </Box>
      </Box>
      <Box gap={2} justifyContent="space-between">
        <Box flexShrink={0}>
          <Text dimColor>Esc close</Text>
        </Box>
        {width >= 76 && (
          <Text dimColor wrap="truncate-end">
            sizes are estimates · clears old output at {warnAt}%, summarizes at{" "}
            {dangerAt}%
          </Text>
        )}
      </Box>
    </Box>
  );
}

function Row({
  title,
  color,
  tokens,
  percent,
  detail = "",
}: {
  title: string;
  color?: string; // unset: free space
  tokens: number;
  percent: string;
  detail?: string;
}) {
  const dim = !color;
  return (
    <Box flexDirection="column">
      <Box gap={1}>
        <Text {...(color ? { color } : { dimColor: true })}>
          {color ? "█" : "░"}
        </Text>
        <Box flexGrow={1} minWidth={0}>
          <Text bold={!dim} dimColor={dim} wrap="truncate-end">
            {title}
          </Text>
        </Box>
        <Box flexShrink={0}>
          <Text dimColor={dim}>
            {formatTokens(tokens).padStart(6)} {percent.padStart(4)}
          </Text>
        </Box>
      </Box>
      {detail && (
        <Box paddingLeft={2}>
          <Text dimColor wrap="truncate-end">
            {detail}
          </Text>
        </Box>
      )}
    </Box>
  );
}
