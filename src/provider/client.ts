// OpenRouter config

import dotenv from "dotenv";
import { OpenRouter } from "@openrouter/sdk";

dotenv.config({ quiet: true });

if (!process.env.OPENROUTER_API_KEY) {
  throw new Error("OPENROUTER_API_KEY is not set");
}

export const client = new OpenRouter({
  // read per request, so /config can change it
  apiKey: async () => process.env.OPENROUTER_API_KEY ?? "",
});

// export const MODEL = "openrouter/free";
