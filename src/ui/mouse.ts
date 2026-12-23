import { useEffect } from "react";
import { measureElement, useStdout, type DOMElement } from "ink";

type MouseInput = {
  action: "press" | "release" | "drag" | "wheel";
  button: number;
  x: number;
  y: number;
};

export function parseMouse(input: string): MouseInput | undefined {
  // Ink strips the escape byte before passing SGR mouse reports to useInput.
  const match = /^\[<(\d{1,3});([1-9]\d{0,4});([1-9]\d{0,4})([Mm])$/.exec(
    input,
  );
  if (!match) return undefined;
  const code = Number(match[1]);
  return {
    action:
      match[4] === "m"
        ? "release"
        : code & 64
          ? "wheel"
          : code & 32
            ? "drag"
            : "press",
    button: code & 3,
    x: Number(match[2]) - 1,
    y: Number(match[3]) - 1,
  };
}

export function mouseTarget(
  node: DOMElement | null | undefined,
  mouse: MouseInput,
) {
  if (!node) return undefined;
  const bounds = measureElement(node);
  if (
    mouse.x < bounds.x ||
    mouse.x >= bounds.x + bounds.width ||
    mouse.y < bounds.y ||
    mouse.y >= bounds.y + bounds.height
  )
    return undefined;

  for (let parent = node.parentNode; parent; parent = parent.parentNode) {
    if (
      parent.style.overflow !== "hidden" &&
      parent.style.overflowY !== "hidden"
    )
      continue;
    const clip = measureElement(parent);
    if (mouse.y < clip.y || mouse.y >= clip.y + clip.height) return undefined;
  }

  return { x: mouse.x - bounds.x, y: mouse.y - bounds.y };
}

export function useTerminalMouse(enabled: boolean) {
  const { stdout } = useStdout();
  useEffect(() => {
    if (!enabled || !stdout.isTTY) return;
    // Report wheel events and button drags with SGR coordinates.
    stdout.write("\x1b[?1002h\x1b[?1006h");
    return () => {
      if (!stdout.destroyed && !stdout.writableEnded)
        stdout.write("\x1b[?1002l\x1b[?1006l");
    };
  }, [enabled, stdout]);
}
