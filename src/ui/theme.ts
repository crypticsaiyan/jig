import { createContext, useContext, useEffect } from "react";
import { useStdout } from "ink";

type Paint = {
  background: string;
  surface: string; // user messages
  selection: string; // highlighted menu row
  text: string;
  muted: string;
  border: string;
};

export type Theme = {
  id: string;
  name: string;
  detail: string;
  accent: string;
  code: string;
  success: string;
  warning: string;
  failure: string;
  userMessage?: { background: string; text: string; marker: string };
  paint?: Paint; // missing: keep the terminal's own colors
};

export const systemTheme: Theme = {
  id: "system",
  name: "System",
  detail: "Your terminal's colors",
  accent: "cyan",
  code: "cyan",
  success: "green",
  warning: "yellow",
  failure: "red",
  // own background, so light terminals stay readable too
  userMessage: {
    background: "#162831",
    text: "whiteBright",
    marker: "cyanBright",
  },
};

export const defaultTheme: Theme = {
  id: "ivory",
  name: "Ivory",
  detail: "Dark · soft whites",
  accent: "#f7f3ea",
  code: "#e0d0b0",
  success: "#a9c4a4",
  warning: "#dcc08e",
  failure: "#dd9a92",
  paint: {
    background: "#171716",
    surface: "#222220",
    selection: "#33322f",
    text: "#d0cdc6",
    muted: "#96938b",
    border: "#3b3a36",
  },
};

export const themes: Theme[] = [
  defaultTheme,
  {
    id: "jig-dark",
    name: "Jig Dark",
    detail: "Dark · mint on midnight",
    accent: "#94e2d5",
    code: "#94e2d5",
    success: "#a6e3a1",
    warning: "#f9e2af",
    failure: "#f38ba8",
    userMessage: {
      background: "#162831",
      text: "#a6adc8",
      marker: "#94e2d5",
    },
    paint: {
      background: "#181825",
      surface: "#162831",
      selection: "#1f3a44",
      text: "#cdd6f4",
      muted: "#8b8d9f",
      border: "#66687b",
    },
  },
  {
    id: "jig-light",
    name: "Jig Light",
    detail: "Light · ink on paper",
    accent: "#1f1d1a",
    code: "#7a5a34",
    success: "#4a6b47",
    warning: "#80602a",
    failure: "#a04a42",
    paint: {
      background: "#faf8f4",
      surface: "#f1eee7",
      selection: "#e4dfd5",
      text: "#33302b",
      muted: "#6b675f",
      border: "#d8d3c8",
    },
  },
  {
    id: "vesper",
    name: "Vesper",
    detail: "Dark · peach on black",
    accent: "#ffc799",
    code: "#99ffe4",
    success: "#8fe3c5",
    warning: "#ffd9a8",
    failure: "#ff8080",
    paint: {
      background: "#101010",
      surface: "#1b1b1b",
      selection: "#2c2c2c",
      text: "#ececec",
      muted: "#959595",
      border: "#343434",
    },
  },
  {
    id: "kanagawa",
    name: "Kanagawa",
    detail: "Dark · ink and wave",
    accent: "#7fb4ca",
    code: "#d3a0b4",
    success: "#98bb6c",
    warning: "#e6c384",
    failure: "#ff7a7f",
    paint: {
      background: "#1f1f28",
      surface: "#2a2a37",
      selection: "#363649",
      text: "#dcd7ba",
      muted: "#a09d8c",
      border: "#3d3d4f",
    },
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    detail: "Dark · blue on indigo",
    accent: "#7aa2f7",
    code: "#bb9af7",
    success: "#9ece6a",
    warning: "#e0af68",
    failure: "#f7768e",
    paint: {
      background: "#1a1b26",
      surface: "#24283b",
      selection: "#2f3a5c",
      text: "#c0caf5",
      muted: "#8790ba",
      border: "#3b4261",
    },
  },
  {
    id: "catppuccin-mocha",
    name: "Catppuccin Mocha",
    detail: "Dark · soft mauve",
    accent: "#cba6f7",
    code: "#fab387",
    success: "#a6e3a1",
    warning: "#f9e2af",
    failure: "#f38ba8",
    paint: {
      background: "#1e1e2e",
      surface: "#313244",
      selection: "#45475a",
      text: "#cdd6f4",
      muted: "#a6adc8",
      border: "#45475a",
    },
  },
  {
    id: "rose-pine",
    name: "Rosé Pine",
    detail: "Dark · muted rose",
    accent: "#ebbcba",
    code: "#c4a7e7",
    success: "#9ccfd8",
    warning: "#f6c177",
    failure: "#eb6f92",
    paint: {
      background: "#191724",
      surface: "#26233a",
      selection: "#403d52",
      text: "#e0def4",
      muted: "#908caa",
      border: "#403d52",
    },
  },
  {
    id: "gruvbox-dark",
    name: "Gruvbox Dark",
    detail: "Dark · warm retro",
    accent: "#fe8019",
    code: "#8ec07c",
    success: "#b8bb26",
    warning: "#fabd2f",
    failure: "#fb6a58",
    paint: {
      background: "#282828",
      surface: "#32302f",
      selection: "#504945",
      text: "#ebdbb2",
      muted: "#b5a690",
      border: "#504945",
    },
  },
  {
    id: "nord",
    name: "Nord",
    detail: "Dark · arctic blue",
    accent: "#88c0d0",
    code: "#c9a6c3",
    success: "#a3be8c",
    warning: "#ebcb8b",
    failure: "#e99ba2",
    paint: {
      background: "#2e3440",
      surface: "#3b4252",
      selection: "#434c5e",
      text: "#e5e9f0",
      muted: "#adb7c9",
      border: "#4c566a",
    },
  },
  {
    id: "github-light",
    name: "GitHub Light",
    detail: "Light · blue on white",
    accent: "#0969da",
    code: "#8250df",
    success: "#1a7f37",
    warning: "#8f5f00",
    failure: "#d1242f",
    paint: {
      background: "#ffffff",
      surface: "#f0f3f6",
      selection: "#d8ebfd",
      text: "#1f2328",
      muted: "#59636e",
      border: "#d1d9e0",
    },
  },
  systemTheme,
];

export function findTheme(id: string | undefined): Theme | undefined {
  return themes.find((theme) => theme.id === id);
}

export const ThemeContext = createContext(systemTheme);
export const useTheme = () => useContext(ThemeContext);

// older messages: each color moves toward the background but keeps its hue
export function fade({ paint }: Theme, color: string): string {
  if (!paint) return color;
  const channel = (hex: string, at: number) =>
    parseInt(hex.slice(at, at + 2), 16);
  const mixed = [1, 3, 5].map((at) =>
    Math.round(
      channel(color, at) * 0.72 + channel(paint.background, at) * 0.28,
    ),
  );
  return `#${mixed.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

export function userStyle({ userMessage, paint, accent }: Theme) {
  if (userMessage) return userMessage;
  return paint
    ? { background: paint.surface, text: paint.text, marker: accent }
    : undefined;
}

export function borderStyle({ paint }: Theme) {
  return paint
    ? { borderColor: paint.border, borderBackgroundColor: paint.background }
    : { borderDimColor: true };
}

export function rowStyle({ paint }: Theme, selected: boolean) {
  return paint && selected ? { backgroundColor: paint.selection } : {};
}

// covers what Ink can't paint: window padding, the last row, the cursor
export function useTerminalColors({ paint, accent }: Theme) {
  const { stdout } = useStdout();
  const background = paint?.background;
  useEffect(() => {
    if (!background || !stdout.isTTY) return;
    stdout.write(`\x1b]11;${background}\x07\x1b]12;${accent}\x07`);
    return () => {
      if (!stdout.destroyed && !stdout.writableEnded)
        stdout.write("\x1b]111\x07\x1b]112\x07");
    };
  }, [background, accent, stdout]);
}
