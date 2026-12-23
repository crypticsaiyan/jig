import type { Session } from "./types";
import { PATHS } from "../config";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";

const SESSION_DIR = PATHS.sessionsDir;
const LATEST_VERSION = 0;

export function createSession(title: string): Session {
  return {
    version: LATEST_VERSION,
    id: new Date().toISOString(),
    createdAt: Date.now().toString(),
    updatedAt: Date.now().toString(),
    title,
    state: undefined,
  };
}

export function sessionPath(session: Pick<Session, "id">): string {
  return `${SESSION_DIR}/${session.id.replace(/[:.]/g, "-")}.json`;
}

export async function saveSession(session: Session): Promise<void> {
  await mkdir(SESSION_DIR, { recursive: true });

  const savePath = sessionPath(session);
  const tmpPath = `${savePath}.tmp`; // atomic write

  try {
    await writeFile(tmpPath, JSON.stringify(session));
    await rename(tmpPath, savePath);
  } catch (error) {
    await rm(tmpPath, { force: true });
    throw new Error(
      `unable to save session: ${error instanceof Error ? error.message : error}`,
    );
  }
}

export type SessionSummary = Pick<
  Session,
  "id" | "title" | "name" | "model" | "updatedAt"
>;

export async function listSessions(): Promise<SessionSummary[]> {
  let files: string[];
  try {
    files = await readdir(SESSION_DIR);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }

  const sessions: SessionSummary[] = [];
  for (const file of files) {
    if (!file.endsWith(".json")) continue;
    const path = `${SESSION_DIR}/${file}`;
    const session = await readSession(path);
    if (session && sessionPath(session) === path) {
      const { id, title, name, model, updatedAt } = session;
      sessions.push({
        id,
        title,
        updatedAt,
        ...(name && { name }),
        ...(model && { model }),
      });
    }
  }
  return sessions.sort(
    (a, b) =>
      Number(b.updatedAt) - Number(a.updatedAt) || b.id.localeCompare(a.id),
  );
}

export async function loadSession(id: string): Promise<Session | undefined> {
  if (!/^[a-z0-9_.:-]+$/i.test(id)) return undefined;
  const session = await readSession(sessionPath({ id }));
  return session?.id === id ? session : undefined;
}

// newest saved session, or undefined if there is none or it can't be read
export async function loadLatestSession(): Promise<Session | undefined> {
  try {
    const latest = (await listSessions())[0];
    return latest ? loadSession(latest.id) : undefined;
  } catch {
    return undefined;
  }
}

// undefined if missing, unreadable or an old version
export async function readSession(path: string): Promise<Session | undefined> {
  try {
    const content = JSON.parse(await readFile(path, "utf-8")) as Session;
    if (
      content.version != LATEST_VERSION ||
      typeof content.id !== "string" ||
      typeof content.title !== "string" ||
      typeof content.createdAt !== "string" ||
      typeof content.updatedAt !== "string" ||
      !Number.isFinite(Number(content.updatedAt))
    )
      return undefined;
    if (content.state && !Array.isArray(content.state.messages))
      return undefined;
    if (content.name !== undefined && typeof content.name !== "string")
      return undefined;
    if (content.model !== undefined && typeof content.model !== "string")
      return undefined;
    return content;
  } catch {
    return undefined;
  }
}
