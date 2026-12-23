import { homedir } from "node:os";
import { isAbsolute, relative, sep } from "node:path";

export function displayDirectory(directory: string): string {
  const fromHome = relative(homedir(), directory);
  if (fromHome === "") return "~";
  if (
    isAbsolute(fromHome) ||
    fromHome === ".." ||
    fromHome.startsWith(`..${sep}`)
  ) {
    return directory;
  }
  return `~${sep}${fromHome}`;
}
