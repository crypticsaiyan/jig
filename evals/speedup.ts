// same task with sub-agents in parallel vs one at a time: time, cost, passes
// usage: bun evals/speedup.ts [--tries 3] [--task parallel-edits]

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG } from "../src/config";
import { sandboxAvailable } from "../src/sandbox/bwrap";
import { prepare, run, runCheck } from "./run";
import { loadTasks } from "./tasks";

const JIG = join(import.meta.dir, "../src/index.tsx");
const JIG_TIMEOUT_MS = 10 * 60_000;
const MODES = ["parallel", "sequential"] as const;
type Mode = (typeof MODES)[number];

type Result = {
  mode: Mode;
  attempt: number;
  passed: boolean;
  seconds: number;
  costUsd: number;
  subagents: number; // top-level sub-agent calls the model made
  cachedTokens: number; // prompt tokens read from the cache
  cacheWriteTokens: number;
  workDir?: string; // kept for failed runs
};

function flag(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

const tries = Number(flag("--tries") ?? 3);
const name = flag("--task") ?? "parallel-edits";
const task = loadTasks(join(import.meta.dir, "tasks")).find(
  (t) => t.name === name,
);
if (!task) throw new Error(`no eval task named ${name}`);
if (!(await sandboxAvailable())) {
  console.error("needs a working bwrap sandbox: jig runs unattended here");
  process.exit(1);
}
if (!process.env.OPENROUTER_API_KEY) {
  console.error("OPENROUTER_API_KEY is not set (run from the jig root)");
  process.exit(1);
}

async function attempt(mode: Mode, n: number): Promise<Result> {
  const work = await prepare(task!);
  const args = ["bun", JIG, "-p", task!.instruction, "--json", "--allow-edits"];
  if (mode === "sequential") args.push("--sequential");
  const start = performance.now();
  const jig = await run(args, work, JIG_TIMEOUT_MS);
  const seconds = (performance.now() - start) / 1000;

  let out: Record<string, any> = {};
  try {
    out = JSON.parse(jig.stdout.trim().split("\n").at(-1) ?? "");
  } catch {} // counted as a fail below
  const check = await runCheck(task!, work);
  const passed = check.code === 0 && !check.timedOut && !jig.timedOut;
  if (passed) rmSync(work, { recursive: true, force: true });

  const tools: { name: string; depth: number }[] = out.tools ?? [];
  return {
    mode,
    attempt: n,
    passed,
    seconds,
    costUsd: out.costUsd ?? 0,
    cachedTokens: out.cachedTokens ?? 0,
    cacheWriteTokens: out.cacheWriteTokens ?? 0,
    subagents: tools.filter((t) => t.name === "subagent" && t.depth === 0)
      .length,
    ...(passed ? {} : { workDir: work }),
  };
}

console.log(`${name}: ${tries} tries per mode, model ${CONFIG.loopModel}\n`);
const results: Result[] = [];
for (let n = 1; n <= tries; n++) {
  // alternate modes, so a slow patch of the API hits both
  for (const mode of MODES) {
    const r = await attempt(mode, n);
    results.push(r);
    console.log(
      `${mode} ${n}/${tries}: ${r.passed ? "pass" : "FAIL"}  ${r.seconds.toFixed(0)}s  $${r.costUsd.toFixed(4)}  ${r.subagents} subagents  cache ${(r.cachedTokens / 1000).toFixed(0)}k read ${(r.cacheWriteTokens / 1000).toFixed(0)}k written${r.workDir ? `  (kept ${r.workDir})` : ""}`,
    );
  }
}

const summary = Object.fromEntries(
  MODES.map((mode) => {
    const rs = results.filter((r) => r.mode === mode);
    return [
      mode,
      {
        passes: rs.filter((r) => r.passed).length,
        medianSeconds: median(rs.map((r) => r.seconds)),
        medianCostUsd: median(rs.map((r) => r.costUsd)),
      },
    ];
  }),
) as Record<
  Mode,
  { passes: number; medianSeconds: number; medianCostUsd: number }
>;
const speedup =
  summary.sequential.medianSeconds / summary.parallel.medianSeconds;

console.log("\n| | Sequential | Parallel |\n| - | - | - |");
console.log(
  `| median time | ${summary.sequential.medianSeconds.toFixed(0)}s | ${summary.parallel.medianSeconds.toFixed(0)}s |`,
);
console.log(
  `| median cost | $${summary.sequential.medianCostUsd.toFixed(4)} | $${summary.parallel.medianCostUsd.toFixed(4)} |`,
);
console.log(
  `| passes | ${summary.sequential.passes}/${tries} | ${summary.parallel.passes}/${tries} |`,
);
console.log(`\nspeedup: ${speedup.toFixed(2)}x`);

const commit = (
  await run(["git", "rev-parse", "--short", "HEAD"], import.meta.dir, 5000)
).stdout.trim();
const resultsDir = join(import.meta.dir, "results"); // gitignored
mkdirSync(resultsDir, { recursive: true });
const file = join(
  resultsDir,
  `speedup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
);
writeFileSync(
  file,
  JSON.stringify(
    {
      date: new Date().toISOString(),
      model: CONFIG.loopModel,
      commit,
      task: name,
      tries,
      summary,
      speedup,
      results,
    },
    null,
    2,
  ),
);
console.log(`saved ${file}`);
