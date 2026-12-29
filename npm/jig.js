#!/usr/bin/env node
// the npm command: runs the jig binary installed for this system

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { constants } from "node:os";

const system = `${process.platform}-${process.arch}`;

function findBinary() {
  try {
    return createRequire(import.meta.url).resolve(
      `@crypticsaiyan/jig-${system}/jig`,
    );
  } catch {
    console.error(
      ["linux-x64", "darwin-arm64"].includes(system)
        ? `jig's ${system} binary is missing: reinstall without --omit=optional (Alpine and other musl systems aren't supported)`
        : `jig doesn't support ${system} yet`,
    );
    process.exit(1);
  }
}

const child = spawn(findBinary(), process.argv.slice(2), { stdio: "inherit" });

// the terminal sends Ctrl+C to jig too, so only stay alive for it
process.on("SIGINT", () => {});
for (const signal of ["SIGTERM", "SIGHUP"])
  process.on(signal, () => child.kill(signal));

child.on("error", (error) => {
  console.error(`jig can't start: ${error.message}`);
  process.exit(1);
});
child.on("exit", (code, signal) =>
  process.exit(code ?? 128 + (constants.signals[signal] ?? 0)),
);
