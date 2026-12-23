// terminal setup shared by the key prompt and the app

import { PATHS } from "../config";
import { readSettings } from "../settings";
import { defaultTheme, findTheme } from "./theme";

export const fullscreen = Boolean(
  process.stdout.isTTY && process.env.INK_SCREEN_READER !== "true",
);

export const renderOptions = {
  exitOnCtrlC: false,
  alternateScreen: fullscreen,
  kittyKeyboard: { mode: "auto" as const },
  ...(fullscreen ? { interactive: true } : {}),
};

export async function loadTheme() {
  if (!fullscreen || process.stdout.getColorDepth() < 8) return undefined;
  try {
    const { theme } = await readSettings(PATHS.settings);
    return findTheme(theme) ?? defaultTheme;
  } catch (error) {
    console.error(`settings ignored: ${PATHS.settings}: ${error}`);
    return defaultTheme;
  }
}

// Ink queries the terminal before raw mode is on, so the reply would echo
export function startRawMode() {
  if (fullscreen && process.stdin.isTTY) process.stdin.setRawMode(true);
}
