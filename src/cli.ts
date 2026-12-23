// entry point: finds the API key first, since index.tsx can't load without one

import { loadApiKey, saveApiKey } from "./auth";
import { PATHS } from "./config";

const hasKey = await loadApiKey(PATHS.apiKey);

if (process.argv[2] === "doctor") {
  const { runDoctor } = await import("./doctor");
  process.exit(await runDoctor());
}

if (!hasKey) {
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
    await saveApiKey(PATHS.apiKey, key);
  } catch (error) {
    console.error(`key works for this run only, couldn't save it: ${error}`);
  }
}

await import("./index");
