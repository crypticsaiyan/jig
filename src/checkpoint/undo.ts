// /undo and /redo: files and conversation go back together

import {
  createSession,
  readSession,
  saveSession,
  sessionPath,
} from "../session/store";
import type { Session } from "../session";
import { restore, snapshot } from "./shadow";

export type Rewind = { session: Session; files: string[] };

// reloads the session file a restore wrote; none means before the first turn
async function reload(session: Session): Promise<Session> {
  return (
    (await readSession(sessionPath(session))) ?? {
      ...createSession(""),
      id: session.id,
    }
  );
}

// back to before the last turn; undefined when there is nothing to undo
export async function undoTurn(
  session: Session,
  root: string,
): Promise<Rewind | undefined> {
  const id = session.checkpoints?.at(-1);
  if (!id) return undefined;
  const path = sessionPath(session);
  await saveSession(session); // the snapshot below reads it from disk
  const before = await snapshot(root, path); // so /redo can come back
  const files = await restore(root, id, path);
  const restored = await reload(session);
  restored.undone = [...(session.undone ?? []), before];
  await saveSession(restored);
  return { session: restored, files };
}

// reverses the last /undo; undefined when there is nothing to redo
export async function redoTurn(
  session: Session,
  root: string,
): Promise<Rewind | undefined> {
  const id = session.undone?.at(-1);
  if (!id) return undefined;
  const files = await restore(root, id, sessionPath(session));
  const restored = await reload(session);
  restored.undone = session.undone!.slice(0, -1);
  await saveSession(restored);
  return { session: restored, files };
}
