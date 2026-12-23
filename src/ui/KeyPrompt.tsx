// asks for the OpenRouter key when none is set or saved

import { useRef } from "react";
import {
  Box,
  render,
  useApp,
  useBoxMetrics,
  useWindowSize,
  type DOMElement,
} from "ink";
import { checkApiKey } from "../doctor";
import { Banner } from "./Banner";
import { useInputCursor } from "./cursor";
import { ItemView } from "./ItemView";
import { MiniMascot, useMascotFits } from "./Mascot";
import { fullscreen, loadTheme, renderOptions, startRawMode } from "./screen";
import {
  borderStyle,
  systemTheme,
  ThemeContext,
  useTerminalColors,
  type Theme,
} from "./theme";
import { TranscriptText as Text } from "./TranscriptText";
import { useEntry } from "./useEntry";
import type { Item } from "./types";

const WELCOME: Item = {
  id: 0,
  kind: "info",
  text: "jig needs an OpenRouter API key to start.\nGet one at https://openrouter.ai/keys and paste it below.",
};

// unreachable is only a warning, so a key can be saved offline
export async function checkOpenRouterKey(key: string) {
  if (!key) return "Paste a key first.";
  const { status } = await checkApiKey(key);
  return status === "fail"
    ? "OpenRouter rejected this key. Check it and try again."
    : undefined;
}

function KeyPrompt({ theme }: { theme: Theme }) {
  const { exit } = useApp();
  const { columns, rows } = useWindowSize();
  const fits = useMascotFits(columns);
  const prompt = useRef<DOMElement>(null);
  const { hasMeasured, left, top } = useBoxMetrics(prompt);
  useTerminalColors(theme);
  const { value, busy, error } = useEntry({
    check: checkOpenRouterKey,
    clearOnError: true,
    onDone: (key) => exit(key),
    onClose: () => exit(),
  });

  const framed = rows >= 7;
  const dots = "•".repeat(Math.min(value.length, Math.max(1, columns - 5)));
  useInputCursor(
    busy || !hasMeasured
      ? undefined
      : { x: left + 2 + dots.length, y: top + Number(framed) },
  );

  return (
    <ThemeContext.Provider value={theme}>
      <Box
        flexDirection="column"
        backgroundColor={theme.paint?.background ?? "transparent"}
        // one row less than the terminal, like the app
        {...(fullscreen
          ? { height: Math.max(1, rows - 1), overflow: "hidden" as const }
          : {})}
      >
        <Box
          flexDirection="column"
          flexGrow={1}
          minHeight={0}
          overflow="hidden"
        >
          {rows >= 20 && (
            <Banner directory={process.cwd()} title="" width={columns} />
          )}
          <ItemView item={WELCOME} width={columns} />
          {error && (
            <ItemView
              item={{ id: 1, kind: "error", text: error }}
              width={columns}
            />
          )}
          {busy && (
            <Box gap={2} paddingX={2} paddingY={1}>
              {fits && <MiniMascot mood="dance" />}
              <Text color={theme.accent}>Checking key…</Text>
            </Box>
          )}
        </Box>
        <Box
          ref={prompt}
          flexShrink={0}
          marginX={1}
          {...(framed ? { borderStyle: "single" as const } : {})}
          borderLeft={false}
          borderRight={false}
          {...borderStyle(theme)}
        >
          <Box width={2} flexShrink={0}>
            <Text color={theme.accent} bold>
              ›
            </Text>
          </Box>
          <Text dimColor={!dots} wrap="truncate-end">
            {dots || "Paste your key"}
          </Text>
        </Box>
        <Box flexShrink={0} paddingLeft={3} paddingRight={1}>
          <Text dimColor wrap="truncate-end">
            Enter save · Ctrl+U clear · Esc quit
          </Text>
        </Box>
      </Box>
    </ThemeContext.Provider>
  );
}

// undefined: the user quit
export async function askApiKey(): Promise<string | undefined> {
  const theme = (await loadTheme()) ?? systemTheme;
  startRawMode();
  const ui = render(<KeyPrompt theme={theme} />, renderOptions);
  const key = await ui.waitUntilExit();
  return typeof key === "string" ? key : undefined;
}
