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
  // redraw only changed lines: full redraws flicker in many terminals
  incrementalRendering: true,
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
  patchRedraw();
  if (fullscreen && process.stdin.isTTY) process.stdin.setRawMode(true);
}

// Ink erases to the end of each line it redraws; after a full line, some
// terminals wipe its last column (the scrollbar) instead of nothing
export function keepLastColumn(frame: string, columns: number): string {
  return frame.replace(
    /(\x1b\[1G)([^\n]*?)\x1b\[K/g,
    (whole, start: string, line: string) =>
      Bun.stringWidth(line) >= columns ? start + line : whole,
  );
}

let patched = false; // the key prompt and the app both start here
function patchRedraw() {
  if (!fullscreen || patched) return;
  patched = true;
  const { stdout } = process;
  const write = stdout.write.bind(stdout) as (...args: unknown[]) => boolean;
  stdout.write = (chunk: unknown, ...rest: unknown[]) =>
    write(
      typeof chunk === "string" ? keepLastColumn(chunk, stdout.columns) : chunk,
      ...rest,
    );
}
