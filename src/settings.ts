import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { ConfigValues } from "./configure";

export type Settings = { theme?: string } & ConfigValues;

// missing file: no settings; a broken one throws so saving can't wipe it
export async function readSettings(path: string): Promise<Settings> {
  let content: string;
  try {
    content = await readFile(path, "utf-8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
  const settings: unknown = JSON.parse(content);
  if (!settings || typeof settings !== "object" || Array.isArray(settings))
    throw new Error("expected a JSON object");
  return settings;
}

export async function saveSettings(
  path: string,
  changes: Settings,
): Promise<void> {
  const next = { ...(await readSettings(path)), ...changes };
  await mkdir(dirname(path), { recursive: true });
  const tmpPath = `${path}.${process.pid}.tmp`; // atomic write
  try {
    await writeFile(tmpPath, JSON.stringify(next, null, 2) + "\n");
    await rename(tmpPath, path);
  } catch (error) {
    await rm(tmpPath, { force: true });
    throw error;
  }
}
