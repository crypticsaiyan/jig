import { afterEach, describe, expect, test } from "bun:test";
import { TOOLS } from "../src/config";
import { StreamStalledError, withIdleTimeout } from "../src/provider/stall";
import { UnexpectedClientError } from "@openrouter/sdk/models/errors";
import { ProviderStreamError } from "../src/provider/normalize";
import { withRetry } from "../src/provider/retry";
import type { CompleteStreamFunc } from "../src/provider/types";
import { bashTool } from "../src/tool/tools/bash";
import { makeCtx, reply } from "./helpers";

async function* chunks(gapsMs: number[]) {
  for (const gap of gapsMs) {
    await Bun.sleep(gap);
    yield gap;
  }
}

describe("withIdleTimeout", () => {
  test("a steady stream never trips it", async () => {
    let idle = false;
    for await (const _ of withIdleTimeout(
      chunks([10, 10, 10]),
      100,
      () => (idle = true),
    ));
    expect(idle).toBe(false);
  });

  test("a long gap between chunks trips it", async () => {
    let idle = false;
    for await (const _ of withIdleTimeout(
      chunks([10, 150]),
      100,
      () => (idle = true),
    ));
    expect(idle).toBe(true);
  });
});

// a fake model call that fails with each given error in turn, then replies
function failing(errors: unknown[], streamFirst = false) {
  let calls = 0;
  const fn: CompleteStreamFunc = async (_m, _t, _s, _model, callbacks) => {
    calls++;
    const error = errors[calls - 1];
    if (streamFirst) callbacks?.onText?.("partial");
    if (error) throw error;
    return reply("ok");
  };
  return { fn, calls: () => calls };
}

const call = (fn: CompleteStreamFunc, signal = new AbortController().signal) =>
  fn([], [], signal, "test-model", {});

describe("withRetry", () => {
  test("retries a stall, then succeeds", async () => {
    const fake = failing([new StreamStalledError(1000)]);
    let retried = 0;
    const result = await call(withRetry(fake.fn, 2, () => retried++));
    expect(result.message.content).toBe("ok");
    expect(fake.calls()).toBe(2);
    expect(retried).toBe(1);
  });

  test("retries a dropped connection", async () => {
    const fake = failing([new UnexpectedClientError("Unable to connect")]);
    const result = await call(withRetry(fake.fn, 2));
    expect(result.message.content).toBe("ok");
    expect(fake.calls()).toBe(2);
  });

  test("gives up after the retry limit", async () => {
    const stall = new StreamStalledError(1000);
    const fake = failing([stall, stall, stall]);
    await expect(call(withRetry(fake.fn, 1))).rejects.toThrow("stalled");
  });

  test("never retries after ctrl-c", async () => {
    const fake = failing([new StreamStalledError(1000)]);
    const controller = new AbortController();
    controller.abort();
    await expect(
      call(withRetry(fake.fn, 2), controller.signal),
    ).rejects.toThrow();
    expect(fake.calls()).toBe(1);
  });

  test("never retries once text was shown", async () => {
    const fake = failing([new StreamStalledError(1000)], true);
    await expect(call(withRetry(fake.fn, 2))).rejects.toThrow("stalled");
    expect(fake.calls()).toBe(1);
  });

  test("doesn't retry errors that would fail again", async () => {
    const fake = failing([new Error("bad request")]);
    await expect(call(withRetry(fake.fn, 2))).rejects.toThrow("bad request");
    expect(fake.calls()).toBe(1);
  });
});

describe("backup model", () => {
  const fallback = { primary: "test-model", model: "backup" };

  test("switches once after the primary retries are exhausted", async () => {
    const models: string[] = [];
    const switched: string[] = [];
    const complete: CompleteStreamFunc = async (_m, _t, _s, model) => {
      models.push(model);
      if (model === fallback.primary)
        throw new ProviderStreamError(503, "unavailable");
      return reply("backup reply");
    };
    const result = await call(
      withRetry(complete, 1, undefined, {
        ...fallback,
        onSwitch: (model) => switched.push(model),
      }),
    );
    expect(result.message.content).toBe("backup reply");
    expect(models).toEqual(["test-model", "test-model", "backup"]);
    expect(switched).toEqual(["backup"]);
  });

  test("does not try the backup again if it also fails", async () => {
    const models: string[] = [];
    const complete: CompleteStreamFunc = async (_m, _t, _s, model) => {
      models.push(model);
      throw new ProviderStreamError(503, model);
    };
    await expect(
      call(withRetry(complete, 0, undefined, fallback)),
    ).rejects.toThrow("backup");
    expect(models).toEqual(["test-model", "backup"]);
  });

  test.each([
    "text",
    "reasoning",
    "cancelled",
    "bad-request",
    "other-model",
    "same-model",
  ])("does not switch on %s", async (scenario) => {
    const models: string[] = [];
    const controller = new AbortController();
    const complete: CompleteStreamFunc = async (
      _m,
      _t,
      _s,
      model,
      callbacks,
    ) => {
      models.push(model);
      if (scenario === "text") callbacks?.onText?.("partial");
      if (scenario === "reasoning") callbacks?.onReasoning?.("partial");
      if (scenario === "cancelled") controller.abort();
      throw new ProviderStreamError(
        scenario === "bad-request" ? 400 : 503,
        "failed",
      );
    };
    const model = scenario === "other-model" ? "compaction" : fallback.primary;
    const backup =
      scenario === "same-model" ? { ...fallback, model } : fallback;
    await expect(
      withRetry(complete, 0, undefined, backup)(
        [],
        [],
        controller.signal,
        model,
      ),
    ).rejects.toThrow("failed");
    expect(models).toEqual([model]);
  });

  test("Ctrl-C during backoff stops before the next attempt", async () => {
    const controller = new AbortController();
    const fake = failing([new StreamStalledError(1000)]);
    const retry = withRetry(fake.fn, 2, () => controller.abort(), fallback);
    await expect(call(retry, controller.signal)).rejects.toThrow();
    expect(fake.calls()).toBe(1);
  });
});

describe("bash limits", () => {
  const saved = TOOLS.bashTimeoutMs;
  afterEach(() => (TOOLS.bashTimeoutMs = saved));

  test("a command that keeps running is killed with exit code 124", async () => {
    TOOLS.bashTimeoutMs = 300;
    const start = performance.now();
    const result = await bashTool.execute({ command: "sleep 5" }, makeCtx());
    expect(result.exitCode).toBe(124);
    expect(result.stderr).toContain("killed after");
    expect(performance.now() - start).toBeLessThan(2000);
  });

  test("a command waiting for input ends right away", async () => {
    const result = await bashTool.execute(
      { command: "cat; echo done" },
      makeCtx(),
    );
    expect(result.stdout).toBe("done\n");
  });
});
