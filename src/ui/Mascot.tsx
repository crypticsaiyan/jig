import { useContext } from "react";
import { Box, useAnimation, useIsScreenReaderEnabled } from "ink";
import { useKeepCursor } from "./cursor";
import { fade, useTheme } from "./theme";
import { Dimmed, TranscriptText as Text } from "./TranscriptText";

// "#" body, "+" shade, "." see-through; two pixel rows fit in one text row
const idle = [
  "...##.........",
  "....####......",
  ".....######...",
  ".....###.##...",
  ".....######+++",
  "....++++###...",
  "#..########...",
  "###+++++##....",
  ".########.....",
  "....#..#......",
];

const blink = idle.with(3, ".....###+##...");

const wingUp = [
  "...##.........",
  "....####......",
  ".++..######...",
  ".+++.###.##...",
  "..+++######+++",
  "...+++#####...",
  "#..########...",
  "##########....",
  ".########.....",
  "...#....#.....",
];

const happy = [
  "....##........",
  "....####......",
  ".++..######...",
  ".+++.##.###++.",
  "..+++#.#.##+..",
  "...+++#####++.",
  ...idle.slice(6, 7),
  ...wingUp.slice(7, 9),
  "....#..#......",
];

const oops = [
  "..............",
  "..............",
  "..#########...",
  "....###.#.#...",
  "....####.##+..",
  "....###.#.#+++",
  "....++++###...",
  "...#+++++##...",
  "##########....",
  "##..#..#......",
];

const mirror = (sprite: string[]) =>
  sprite.map((row) => [...row].reverse().join(""));

export const moods = {
  idle: [...Array<string[]>(12).fill(idle), blink],
  dance: [wingUp, idle, mirror(wingUp), mirror(idle)],
  flap: [wingUp, idle],
  happy: [happy],
  oops: [oops],
};

const miniIdle = [
  ".#####..", //
  "..##.#++",
  "#+++##..",
  ".####...",
];

const miniWingUp = [
  "+.####..", //
  "++##.#++",
  "#+++##..",
  ".####...",
];

const miniAlert = [
  ".#####.+", //
  "..##.#+.",
  "#+++##.+",
  ".####...",
];

// flat on its back, feet up
const miniOops = [
  "..#.#...", //
  "#####...",
  ".+++.#++",
  "..####..",
];

export const miniMoods = {
  dance: [miniWingUp, miniIdle, mirror(miniWingUp), mirror(miniIdle)],
  alert: [miniAlert, miniIdle],
  oops: [miniOops],
};

const tinyIdle = ["#..###", ".####."];
const tinyWingUp = ["##.###", ".####."];

// quarter-row pixels: half a text row, centered, so stacked lines don't touch
export const tinyMoods = {
  idle: [tinyIdle],
  dance: [tinyWingUp, tinyIdle, mirror(tinyWingUp), mirror(tinyIdle)],
  oops: [[...tinyIdle].reverse()],
};

// kitty and ghostty draw octants themselves; elsewhere they depend on the font
const hasOctants =
  Boolean(process.env.KITTY_WINDOW_ID) ||
  process.env.TERM_PROGRAM === "ghostty";

// keyed by a cell's pixels: top left, top right, bottom left, bottom right
const octants: Record<string, string> = {
  ".##.": "\u{1cd10}",
  "###.": "\u{1cd14}",
  "#..#": "\u{1cd1c}",
  "##.#": "\u{1cd23}",
  "#.##": "\u{1cd2b}",
  ".###": "\u{1cd2f}",
};

export function tinyRow([top, bottom]: string[], solid = hasOctants) {
  let row = "";
  for (let x = 0; x < top!.length; x += 2) {
    const cell = top!.slice(x, x + 2) + bottom!.slice(x, x + 2);
    const dots = [0x02, 0x10, 0x04, 0x20].filter((_, i) => cell[i] === "#");
    row +=
      (solid && octants[cell]) ||
      String.fromCodePoint(0x2800 + dots.reduce((sum, dot) => sum + dot, 0));
  }
  return row;
}

export function Mascot({
  mood,
  still = false,
}: {
  mood: keyof typeof moods;
  still?: boolean;
}) {
  return <Sprite frames={moods[mood]} still={still} />;
}

export function MiniMascot({
  mood,
  color,
}: {
  mood: keyof typeof miniMoods;
  color?: string;
}) {
  return (
    <Sprite frames={miniMoods[mood]} {...(color !== undefined && { color })} />
  );
}

export function TinyMascot({
  mood,
  color,
}: {
  mood: keyof typeof tinyMoods;
  color: string;
}) {
  useKeepCursor();
  const sprite = useFrame(tinyMoods[mood]);
  return (
    <Box flexShrink={0}>
      <Text color={color}>{tinyRow(sprite)}</Text>
    </Box>
  );
}

// too narrow, or read aloud: callers fall back to a plain marker
export function useMascotFits(width: number) {
  return !useIsScreenReaderEnabled() && width >= 42;
}

function useFrame(frames: string[][], still = false) {
  const { frame } = useAnimation({
    interval: 250,
    isActive: !still && frames.length > 1,
  });
  return frames[still ? 0 : frame % frames.length]!;
}

function Sprite({
  frames,
  still = false,
  color,
}: {
  frames: string[][];
  still?: boolean;
  color?: string;
}) {
  useKeepCursor();
  const theme = useTheme();
  const body = color ?? theme.accent;
  const sprite = useFrame(frames, still);
  const colors: Record<string, string> = {
    "#": body,
    "+": fade(theme, body),
  };

  return <Pixels grid={sprite.map((row) => [...row].map((p) => colors[p]))} />;
}

export type Fill = { color: string; share: number }[]; // shares of the whole jay

// colors the jay's pixels from the feet up; every share present gets a pixel
export function fillPixels(
  sprite: string[],
  fill: Fill,
  empty: string,
  shade = (color: string) => color, // for "+" pixels: wing and beak
) {
  const total = sprite.join("").replaceAll(".", "").length;
  const counts = fill.map(({ share }) =>
    share > 0 ? Math.max(1, Math.round(share * total)) : 0,
  );
  let extra = counts.reduce((sum, n) => sum + n, 0) - total;
  while (extra-- > 0) counts[counts.indexOf(Math.max(...counts))]!--;
  const queue = fill.flatMap(({ color }, i) =>
    Array<string>(counts[i]!).fill(color),
  );
  let next = 0;
  return sprite
    .toReversed()
    .map((row) =>
      [...row].map((pixel) => {
        if (pixel === ".") return undefined;
        const color = queue[next++] ?? empty;
        return pixel === "+" ? shade(color) : color;
      }),
    )
    .reverse();
}

const DRIP_ROWS = 4;

export function FilledMascot({
  mood,
  fill,
  scale,
  still = false,
  drip,
}: {
  mood: keyof typeof moods;
  fill: Fill;
  scale: 1 | 2;
  still?: boolean;
  drip?: number; // animation step: color falls from the feet
}) {
  useKeepCursor();
  const theme = useTheme();
  const { paint } = theme;
  const sprite = useFrame(moods[mood], still);
  const scaled = sprite.flatMap((row) =>
    Array<string>(scale).fill(
      [...row].map((pixel) => pixel.repeat(scale)).join(""),
    ),
  );
  const grid = fillPixels(
    scaled,
    fill,
    paint?.border ?? "blackBright",
    (color) => (color.startsWith("#") ? fade(theme, color) : color),
  );
  if (drip !== undefined) {
    const feet = [...scaled.at(-1)!].flatMap((p, x) => (p === "." ? [] : [x]));
    for (let y = 0; y < DRIP_ROWS; y++)
      grid.push(
        [...scaled[0]!].map((_, x) => {
          const foot = feet.indexOf(x);
          // each foot drips at its own time
          return foot !== -1 && (drip + foot * 2) % DRIP_ROWS === y
            ? fill[0]?.color
            : undefined;
        }),
      );
  }
  return <Pixels grid={grid} />;
}

// two pixel rows per text row; undefined is see-through
function Pixels({ grid }: { grid: (string | undefined)[][] }) {
  const theme = useTheme();
  const dimmed = useContext(Dimmed);
  return (
    <Box flexDirection="column" width={grid[0]!.length} flexShrink={0}>
      {grid.map((row, y) =>
        y % 2 ? null : (
          <Text key={y}>
            {row.map((top, x) => {
              const bottom = grid[y + 1]![x];
              if (!top && !bottom) return " ";
              if (!bottom)
                return (
                  <Text key={x} color={top!}>
                    ▀
                  </Text>
                );
              if (!top)
                return (
                  <Text key={x} color={bottom}>
                    ▄
                  </Text>
                );
              return top === bottom ? (
                <Text key={x} color={top}>
                  █
                </Text>
              ) : (
                <Text
                  key={x}
                  color={top}
                  backgroundColor={dimmed ? fade(theme, bottom) : bottom}
                >
                  ▀
                </Text>
              );
            })}
          </Text>
        ),
      )}
    </Box>
  );
}
