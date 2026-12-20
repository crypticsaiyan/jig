// Never replay a request after its output has been shown.

import { setTimeout as sleep } from "node:timers/promises";
import {
  ConnectionError,
  OpenRouterError,
  RequestTimeoutError,
  UnexpectedClientError,
} from "@openrouter/sdk/models/errors";
import { ProviderStreamError } from "./normalize";
import { StreamStalledError } from "./stall";
import type { CompleteStreamFunc, StreamCallbacks } from "./types";

function isRetryable(error: unknown): boolean {
  if (error instanceof StreamStalledError) return true;
  // UnexpectedClientError: what the SDK throws when DNS or the connection fails
  if (
    error instanceof ConnectionError ||
    error instanceof RequestTimeoutError ||
    error instanceof UnexpectedClientError
  )
    return true;
  const status =
    error instanceof OpenRouterError
      ? error.statusCode
      : error instanceof ProviderStreamError
        ? error.code
        : 0;
  return status === 408 || status === 429 || (status >= 500 && status < 600);
}

type Fallback = {
  primary: string;
  model: string;
  onSwitch?: (model: string) => void;
};

export function withRetry(
  complete: CompleteStreamFunc,
  retries: number,
  onRetry?: (attempt: number, error: unknown) => void,
  fallback?: Fallback,
): CompleteStreamFunc {
  return async (messages, tools, signal, model, callbacks) => {
    for (let attempt = 1; ; attempt++) {
      let streamed = false;
      const watched: StreamCallbacks = {
        onText: (chunk) => {
          streamed = true;
          callbacks?.onText?.(chunk);
        },
        onReasoning: (chunk) => {
          streamed = true;
          callbacks?.onReasoning?.(chunk);
        },
      };
      try {
        return await complete(messages, tools, signal, model, watched);
      } catch (error) {
        if (signal.aborted || streamed || !isRetryable(error)) throw error;
        if (attempt > retries) {
          if (
            !fallback ||
            model !== fallback.primary ||
            model === fallback.model
          )
            throw error;
          fallback.onSwitch?.(fallback.model);
          return await complete(
            messages,
            tools,
            signal,
            fallback.model,
            callbacks,
          );
        }
        onRetry?.(attempt, error);
        await sleep(1000 * attempt, undefined, { signal });
      }
    }
  };
}
