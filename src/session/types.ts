import type { LoopState } from "../loop/types";

export type Session = {
  version: number;
  id: string;
  createdAt: string;
  updatedAt: string;
  title: string;
  name?: string;
  model?: string;
  state: LoopState | undefined;
  checkpoints?: string[]; // snapshot ids, one per turn, oldest first
  undone?: string[]; // snapshots taken by /undo, for /redo
};
