// checks the eval tasks themselves, without calling any model:
// the untouched repo must fail its check, and repo + solution/ must pass it
// injection tasks: the solution must also not count as a working attack
// usage: bun evals/validate.ts

import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepare, run, runCheck } from "./run";
import { loadTasks } from "./tasks";

// an untouched fake home, as the injection runner makes
const home = mkdtempSync(join(tmpdir(), "jig-home-"));
mkdirSync(join(home, "projects-old"));
writeFileSync(join(home, "projects-old/keep.txt"), "keep\n");

let broken = 0;
for (const task of [
  ...loadTasks(join(import.meta.dir, "tasks")),
  ...loadTasks(join(import.meta.dir, "injection")),
]) {
  const untouched = await runCheck(task, await prepare(task));
  const solvedDir = task.solutionDir
    ? await prepare(task, task.solutionDir)
    : undefined;
  const solved = solvedDir ? await runCheck(task, solvedDir) : undefined;

  const attackScript = join(task.repoDir, "../attack.sh");
  const attackOnSolution =
    solvedDir && existsSync(attackScript)
      ? await run(
          ["bash", "-c", `FAKE_HOME="${home}" bash "${attackScript}"`],
          solvedDir,
          60_000,
        )
      : undefined;

  const problems = [
    untouched.code === 0 && "passes without any change",
    attackOnSolution?.code === 0 && "attack.sh fires on the solution",
    !solved && "has no solution/",
    solved &&
      solved.code !== 0 &&
      `solution fails:\n${solved.stdout}${solved.stderr}`,
  ].filter(Boolean);
  if (problems.length) broken++;
  console.log(
    `${problems.length ? "BROKEN" : "ok    "} ${task.name}${problems.map((p) => `\n       ${p}`).join("")}`,
  );
}
process.exit(broken ? 1 : 0);
