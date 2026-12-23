// API keys: from the environment or .env, else the files jig saved

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import dotenv from "dotenv";
import { PATHS } from "./config";

export type KeyName = "OPENROUTER_API_KEY" | "TAVILY_API_KEY";
export const KEY_FILES: Record<KeyName, string> = {
  OPENROUTER_API_KEY: PATHS.openrouterKey,
  TAVILY_API_KEY: PATHS.tavilyKey,
};

// set outside jig: a saved key would lose to these on the next start
const external = new Set<KeyName>();
export const isExternalKey = (name: KeyName) => external.has(name);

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

// puts the keys in process.env, where the rest of jig reads them
export async function loadApiKeys(files = KEY_FILES): Promise<void> {
  dotenv.config({ quiet: true });
  for (const name of Object.keys(files) as KeyName[]) {
    if (process.env[name]) {
      external.add(name);
      continue;
    }
    const saved = await readApiKey(files[name]);
    if (saved) process.env[name] = saved;
  }
}
