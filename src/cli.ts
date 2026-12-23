// entry point: finds the API key first, since index.tsx can't load without one

import { loadApiKeys, saveApiKey } from "./auth";
import { PATHS } from "./config";
import { applySettings } from "./configure";
import { helpText } from "./guide/flags";
import { readSettings } from "./settings";

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(helpText());
  process.exit(0);
}

await loadApiKeys();

// evals run index.tsx directly, so personal settings never change a benchmark
try {
  const ignored = applySettings(await readSettings(PATHS.settings));
  if (ignored.length)
    console.error(`invalid settings ignored: ${ignored.join(", ")}`);
} catch (error) {
  console.error(`settings ignored: ${PATHS.settings}: ${error}`);
}

if (process.argv[2] === "doctor") {
  const { runDoctor } = await import("./doctor");
  process.exit(await runDoctor());
}

if (!process.env.OPENROUTER_API_KEY) {
  const interactive =
    process.stdin.isTTY && process.stdout.isTTY && !process.argv.includes("-p");
  if (!interactive) {
    console.error(
      "no OpenRouter key: set OPENROUTER_API_KEY, or start jig without -p to enter one",
    );
    process.exit(1);
  }
  const { askApiKey } = await import("./ui/KeyPrompt");
  const key = await askApiKey();
  if (!key) process.exit(1);
  process.env.OPENROUTER_API_KEY = key;
  try {
    await saveApiKey(PATHS.openrouterKey, key);
  } catch (error) {
    console.error(`key works for this run only, couldn't save it: ${error}`);
  }
}

await import("./index");
