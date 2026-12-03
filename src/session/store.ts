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

export function sessionPath(session: Session): string {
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

// newest saved session, or undefined if there is none or it can't be read
export async function loadLatestSession(): Promise<Session | undefined> {
  let files: string[];
  try {
    files = await readdir(SESSION_DIR);
  } catch {
    return undefined; // folder doesn't exist yet
  }

  // alphabetical order
  const latest = files
    .filter((f) => f.endsWith(".json"))
    .sort()
    .at(-1);
  if (!latest) return undefined;

  return readSession(`${SESSION_DIR}/${latest}`);
}

// undefined if missing, unreadable or an old version
export async function readSession(path: string): Promise<Session | undefined> {
  try {
    const content = JSON.parse(await readFile(path, "utf-8")) as Session;
    if (content.version != LATEST_VERSION) return undefined;
    return content;
  } catch {
    return undefined;
  }
}
