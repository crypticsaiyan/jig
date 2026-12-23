// /undo and /redo: files and conversation go back together

import { createSession, saveSession, sessionPath } from "../session/store";
import type { Session } from "../session";
import { restore, snapshot } from "./shadow";

export type Rewind = { session: Session; files: string[] };

// the session as a snapshot held it; none means before the first turn
function parse(saved: string | undefined, session: Session): Session {
  const restored: Session = saved
    ? JSON.parse(saved)
    : { ...createSession(""), id: session.id, createdAt: session.createdAt };
  return {
    ...restored,
    updatedAt: Date.now().toString(),
    ...(session.name && { name: session.name }),
    ...(session.model && { model: session.model }),
  };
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
  const { files, session: saved } = await restore(root, id, path);
  const restored = parse(saved, session);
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
  const { files, session: saved } = await restore(
    root,
    id,
    sessionPath(session),
  );
  const restored = parse(saved, session);
  restored.undone = session.undone!.slice(0, -1);
  await saveSession(restored);
  return { session: restored, files };
}
