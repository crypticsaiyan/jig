// the OpenRouter key: from the environment or .env, else the file jig saved

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import dotenv from "dotenv";

export async function readApiKey(path: string): Promise<string | undefined> {
  try {
    return (await readFile(path, "utf-8")).trim() || undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export async function saveApiKey(path: string, key: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmpPath = `${path}.${process.pid}.tmp`; // atomic write
  try {
    await writeFile(tmpPath, key + "\n", { mode: 0o600 });
    await rename(tmpPath, path);
  } catch (error) {
    await rm(tmpPath, { force: true });
    throw error;
  }
}

// puts the key in process.env, where the rest of jig reads it
export async function loadApiKey(path: string): Promise<boolean> {
  dotenv.config({ quiet: true });
  if (process.env.OPENROUTER_API_KEY) return true;
  const saved = await readApiKey(path);
  if (saved) process.env.OPENROUTER_API_KEY = saved;
  return Boolean(saved);
}
