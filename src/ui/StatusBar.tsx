import { Box } from "ink";
import { basename } from "node:path";
import { findMode } from "../permission/mode";
import type { Mode } from "../permission/types";
import { displayDirectory } from "./directory";
import { useTheme } from "./theme";
import { TranscriptText as Text } from "./TranscriptText";

type Props = {
  model: string;
  directory: string;
  contextPercent: number;
  contextTokens: number;
  contextWindow: number;
  warnAt: number; // percent where pruning starts
  dangerAt: number; // percent where compaction starts
  width: number;
  mode: Mode;
  running: boolean;
  awaitingApproval: boolean;
  selectionMode: boolean;
  copyNotice: { text: string; failed?: boolean } | undefined;
  costUsd: number; // spent since jig started
  cacheRate: number; // share of prompt tokens served from the provider's cache
};

export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) {
    const k = n / 1000;
    return `${k < 100 ? k.toFixed(1).replace(/\.0$/, "") : Math.round(k)}k`;
  }
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

// cents are too coarse for cheap models: $0.0042
export function formatCost(usd: number): string {
  return usd < 1 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;
}

export function StatusBar({
  model,
  directory,
  contextWindow,
  contextTokens,
  contextPercent,
  warnAt,
  dangerAt,
  width,
  mode,
  running,
  awaitingApproval,
  selectionMode,
  copyNotice,
  costUsd,
  cacheRate,
}: Props) {
  const { accent, failure, warning } = useTheme();
  const contextColor =
    contextPercent >= dangerAt
      ? failure
      : contextPercent >= warnAt
        ? warning
        : undefined;

  const wide = width >= 96;
  const path = displayDirectory(directory);
  const workspace =
    width < 55 && path !== "~" ? basename(directory) || path : path;
  const modelName = model.slice(model.lastIndexOf("/") + 1);
  const shortcuts = awaitingApproval
    ? "Ctrl+C cancel turn"
    : running
      ? "Esc interrupt · Ctrl+C cancel"
      : "";

  return (
    <Box
      width="100%"
      flexDirection="column"
      flexShrink={0}
      paddingLeft={3}
      paddingRight={1}
    >
      <Box gap={1}>
        <Box maxWidth={Math.max(4, Math.floor(width / 3))} flexShrink={0}>
          <Text color={accent} wrap="truncate-start">
            {workspace}
          </Text>
        </Box>
        {mode !== "ask" && (
          <Box flexShrink={0}>
            <Text color={mode === "bypass" ? failure : warning}>
              {width < 55 ? mode : findMode(mode)?.title.toLowerCase()}
            </Text>
          </Box>
        )}
        <Box flexGrow={1} minWidth={0}>
          <Text dimColor wrap="truncate-end">
            {modelName}
          </Text>
        </Box>
        <Box flexShrink={0}>
          <Text dimColor>ctx </Text>
          <Text {...(contextColor ? { color: contextColor } : {})}>
            {contextPercent}%
          </Text>
          {wide && (
            <Text dimColor>
              {" "}
              ({formatTokens(contextTokens)}/{formatTokens(contextWindow)}) ·{" "}
              {formatCost(costUsd)} · cache {Math.round(cacheRate * 100)}%
            </Text>
          )}
          {copyNotice && width >= 32 ? (
            <Text color={copyNotice.failed ? failure : accent}>
              {" "}
              · {copyNotice.text}
            </Text>
          ) : !running && width >= 55 ? (
            <Text dimColor> · / commands</Text>
          ) : null}
        </Box>
      </Box>
      {shortcuts && (
        <Text dimColor wrap="truncate-end">
          {shortcuts}
        </Text>
      )}
      {selectionMode && (
        <Text color={accent} wrap="truncate-end">
          Select text with your terminal · Ctrl+G to restore mouse navigation
        </Text>
      )}
    </Box>
  );
}
