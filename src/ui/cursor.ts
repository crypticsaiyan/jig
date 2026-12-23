import { useCursor } from "ink";

type Position = { x: number; y: number };

let shared: Position | undefined; // one terminal, one cursor

export function useInputCursor(position: Position | undefined) {
  shared = position;
  useCursor().setCursorPosition(position);
}

// Ink drops the cursor on any redraw that doesn't set it again, so
// components that redraw without the composer must call this
export function useKeepCursor() {
  useCursor().setCursorPosition(shared);
}
