import assert from "node:assert/strict";
import { test } from "node:test";
import { ModelRequestGate, modelConcurrency, modelMinIntervalMs, normalizeModelEndpoint, parseRetryAfterBody, retryAfterMilliseconds } from "../packages/backend/src/providers/model-request-gate.ts";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

function clockAt(start = 0) {
  let now = start;
  const waits: number[] = [];
  const gate = new ModelRequestGate({
    now: () => now,
    sleep: async (milliseconds, signal) => {
      signal?.throwIfAborted();
      waits.push(milliseconds);
      now += milliseconds;
    },
  });
  return { gate, waits, now: () => now };
}

test("a configured endpoint capacity allows three active requests", async () => {
  const previous = process.env.LLM_CONCURRENCY;
  process.env.LLM_CONCURRENCY = "3";
  try {
    const { gate } = clockAt();
    const entered = deferred();
    const release = deferred();
    let count = 0;
    let active = 0;
    let maximum = 0;
    const requests = Promise.all(Array.from({ length: 3 }, () => gate.run("https://model.example/v1", async (turn) => {
      turn.started();
      count += 1;
      active += 1;
      maximum = Math.max(maximum, active);
      if (count === 3) entered.resolve();
      await release.promise;
      active -= 1;
    }, { minIntervalMs: 0 })));
    await entered.promise;
    assert.equal(maximum, 3);
    release.resolve();
    await requests;
    assert.equal(modelConcurrency(""), 1);
    assert.equal(modelConcurrency("3"), 3);
    assert.throws(() => modelConcurrency("0"), /positive integer/);
  } finally {
    if (previous === undefined) delete process.env.LLM_CONCURRENCY;
    else process.env.LLM_CONCURRENCY = previous;
  }
});

test("model endpoint aliases share one request slot while separate endpoints proceed", async () => {
  const { gate } = clockAt();
  const asked = deferred();
  const answer = deferred();
  const queued = deferred();
  let active = 0;
  let maximum = 0;
  const first = gate.run("https://MODEL.example:443/v1/", async (turn) => {
    turn.started();
    active += 1;
    maximum = Math.max(maximum, active);
    asked.resolve();
    await answer.promise;
    active -= 1;
  }, { minIntervalMs: 0 });
  await asked.promise;
  const second = gate.run("https://model.example/v1", async (turn) => {
    turn.started();
    active += 1;
    maximum = Math.max(maximum, active);
    active -= 1;
    queued.resolve();
  }, { minIntervalMs: 0 });
  await gate.run("https://other.example/v1", async (turn) => { turn.started(); });
  assert.equal(active, 1);
  answer.resolve();
  await Promise.all([first, second, queued.promise]);
  assert.equal(maximum, 1);
  assert.equal(normalizeModelEndpoint("https://MODEL.example:443/v1///#unused"), "https://model.example/v1");
});

test("request starts keep the configured minimum interval and cache reuse consumes no start", async () => {
  const { gate, waits, now } = clockAt();
  const starts: number[] = [];
  const request = () => gate.run("https://model.example/v1", async (turn) => {
    turn.started();
    starts.push(now());
  }, { minIntervalMs: 2000 });
  await request();
  await gate.run("https://model.example/v1", async () => "cached");
  await request();
  await request();
  assert.deepEqual(starts, [0, 2000, 4000]);
  assert.deepEqual(waits, [2000, 2000]);
  assert.equal(modelMinIntervalMs(""), 2000);
  assert.equal(modelMinIntervalMs("0"), 0);
  assert.equal(modelMinIntervalMs("3500"), 3500);
  assert.throws(() => modelMinIntervalMs("-1"), /non-negative integer/);
});

for (const status of [429, 500, 503]) test(`HTTP ${status} cools every request to the same endpoint for at least one minute`, async () => {
  const { gate, waits, now } = clockAt();
  await gate.run("https://model.example/v1/", async (turn) => {
    turn.started();
    turn.defer(status, null);
    throw new Error("rejected");
  }).catch(() => undefined);
  await gate.run("https://model.example/v1", async (turn) => { turn.started(); });
  assert.equal(now(), 60_000);
  assert.deepEqual(waits, [60_000]);
});

test("Retry-After seconds and HTTP dates extend endpoint cooling without internal retries", async () => {
  const seconds = clockAt();
  let calls = 0;
  await seconds.gate.run("https://model.example/v1", async (turn) => {
    calls += 1;
    turn.started();
    turn.defer(429, "120");
  });
  assert.equal(calls, 1);
  await seconds.gate.run("https://model.example/v1", async (turn) => { turn.started(); });
  assert.deepEqual(seconds.waits, [120_000]);
  const dated = clockAt(10_000);
  await dated.gate.run("https://model.example/v1", async (turn) => {
    turn.started();
    turn.defer(503, new Date(120_000).toUTCString());
  });
  await dated.gate.run("https://model.example/v1", async (turn) => { turn.started(); });
  assert.deepEqual(dated.waits, [110_000]);
  assert.equal(retryAfterMilliseconds("invalid", 0), 0);
  assert.equal(retryAfterMilliseconds("0", 0), 0);
  assert.equal(retryAfterMilliseconds("9".repeat(400), 0), 0);
  assert.equal(retryAfterMilliseconds(new Date(0).toUTCString(), 10_000), 0);
});

test("provider JSON retry_after extends header cooling and ignores malformed fields", async () => {
  assert.equal(parseRetryAfterBody(JSON.stringify({ error: { retry_after: 239 } })), 239);
  assert.equal(parseRetryAfterBody(JSON.stringify({ retry_after: "479" })), 479);
  assert.equal(parseRetryAfterBody(JSON.stringify({ error: { retry_after: " 599 " } })), 599);
  assert.equal(parseRetryAfterBody(JSON.stringify({ error: { retry_after: -1 }, retry_after: 30 })), 30);
  assert.equal(parseRetryAfterBody(JSON.stringify({ error: { retry_after: true } })), null);
  assert.equal(parseRetryAfterBody(JSON.stringify({ error: { retry_after: "later" } })), null);
  assert.equal(parseRetryAfterBody("provider is busy; retry later"), null);

  const throttled = clockAt();
  let calls = 0;
  await throttled.gate.run("https://model.example/v1", async (turn) => {
    calls += 1;
    turn.started();
    turn.defer(429, "60", parseRetryAfterBody(JSON.stringify({ error: { retry_after: 239 } })));
  });
  await throttled.gate.run("https://model.example/v1", async (turn) => { calls += 1; turn.started(); });
  assert.equal(calls, 2);
  assert.deepEqual(throttled.waits, [239_000]);
});

test("a short Retry-After keeps the cooldown floor while ordinary refusals only keep the start interval", async () => {
  const throttled = clockAt();
  await throttled.gate.run("https://model.example/v1", async (turn) => {
    turn.started();
    turn.defer(429, "10");
  });
  await throttled.gate.run("https://model.example/v1", async (turn) => { turn.started(); });
  assert.deepEqual(throttled.waits, [60_000]);
  const refused = clockAt();
  await refused.gate.run("https://model.example/v1", async (turn) => {
    turn.started();
    turn.defer(403, "120");
    throw new Error("permanent refusal");
  }).catch(() => undefined);
  await refused.gate.run("https://model.example/v1", async (turn) => { turn.started(); }, { minIntervalMs: 2000 });
  assert.deepEqual(refused.waits, [2000]);
});

test("shutdown cancels a queued request while the already started request finishes", async () => {
  const { gate } = clockAt();
  const asked = deferred();
  const answer = deferred();
  const lifecycle = new AbortController();
  let calls = 0;
  const first = gate.run("https://model.example/v1", async (turn) => {
    turn.started();
    calls += 1;
    asked.resolve();
    await answer.promise;
    return "received";
  }, { signal: lifecycle.signal });
  await asked.promise;
  const next = gate.run("https://model.example/v1", async (turn) => {
    turn.started();
    calls += 1;
  }, { signal: lifecycle.signal });
  lifecycle.abort();
  await assert.rejects(next, { name: "AbortError" });
  let resumed = false;
  const restarted = gate.run("https://model.example/v1", async () => { resumed = true; return "restarted"; }, { minIntervalMs: 0 });
  await gate.run("https://other.example/v1", async () => undefined);
  assert.equal(resumed, false);
  answer.resolve();
  assert.equal(await first, "received");
  assert.equal(await restarted, "restarted");
  await assert.rejects(gate.run("https://model.example/v1", async () => { calls += 1; }, { signal: lifecycle.signal }), { name: "AbortError" });
  assert.equal(calls, 1);
});

test("shutdown interrupts cooldown waiting and releases the slot", async () => {
  const cooling = deferred();
  const lifecycle = new AbortController();
  const gate = new ModelRequestGate({
    now: () => 0,
    sleep: async (_milliseconds, signal) => {
      cooling.resolve();
      await new Promise<void>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    },
  });
  await gate.run("https://model.example/v1", async (turn) => {
    turn.started();
    turn.defer(429, null);
  });
  let sent = false;
  const waiting = gate.run("https://model.example/v1", async () => { sent = true; }, { signal: lifecycle.signal });
  await cooling.promise;
  lifecycle.abort();
  await assert.rejects(waiting, { name: "AbortError" });
  assert.equal(sent, false);
});
