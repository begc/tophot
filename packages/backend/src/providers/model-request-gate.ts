import { setTimeout as delay } from "node:timers/promises";

export interface ModelRequestTurn {
  started(): void;
  defer(status: number, retryAfter: string | null, bodyRetryAfterSeconds?: number | null): void;
}

interface EndpointState {
  tail: Promise<void>;
  active: number;
  waiters: Array<() => void>;
  lastStartedAt: number | null;
  nextStartAt: number;
  resumeAt: number;
}

interface GateClock {
  now?: () => number;
  sleep?: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
}

export function normalizeModelEndpoint(endpoint: string): string {
  const parsed = new URL(endpoint);
  parsed.pathname = parsed.pathname.replace(/\/+$/, "");
  parsed.hash = "";
  return parsed.toString();
}

export function modelMinIntervalMs(value = process.env.LLM_MIN_INTERVAL_MS): number {
  if (value === undefined || value === "") return 2000;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error("LLM_MIN_INTERVAL_MS must be a non-negative integer");
  }
  return Number(value);
}

export function modelConcurrency(value = process.env.LLM_CONCURRENCY): number {
  if (value === undefined || value === "") return 1;
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error("LLM_CONCURRENCY must be a positive integer");
  }
  return Number(value);
}

export function retryAfterMilliseconds(value: string | null, now: number): number {
  if (!value?.trim()) return 0;
  const text = value.trim();
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const milliseconds = Number(text) * 1000;
    return Number.isFinite(milliseconds) ? milliseconds : 0;
  }
  const date = Date.parse(text);
  return Number.isFinite(date) ? Math.max(0, date - now) : 0;
}

function retryAfterBodySeconds(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER ? value : null;
  }
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!/^\d+(?:\.\d+)?$/.test(text)) return null;
  const seconds = Number(text);
  return Number.isFinite(seconds) && seconds <= Number.MAX_SAFE_INTEGER ? seconds : null;
}

/** Reads only the provider's documented retry_after fields; arbitrary error text is ignored. */
export function parseRetryAfterBody(text: string): number | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;
  const error = record.error;
  const nested = error && typeof error === "object" && !Array.isArray(error)
    ? (error as Record<string, unknown>).retry_after
    : undefined;
  return retryAfterBodySeconds(nested) ?? retryAfterBodySeconds(record.retry_after);
}

async function waitForTurn(pending: Promise<void>, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  if (!signal) return pending;
  let aborted: (() => void) | undefined;
  try {
    await Promise.race([
      pending,
      new Promise<never>((_resolve, reject) => {
        aborted = () => reject(signal.reason);
        signal.addEventListener("abort", aborted, { once: true });
      }),
    ]);
  } finally {
    if (aborted) signal.removeEventListener("abort", aborted);
  }
}

export class ModelRequestGate {
  private readonly endpoints = new Map<string, EndpointState>();
  private readonly now: () => number;
  private readonly sleep: (milliseconds: number, signal?: AbortSignal) => Promise<void>;

  constructor(clock: GateClock = {}) {
    this.now = clock.now ?? Date.now;
    this.sleep = clock.sleep ?? ((milliseconds, signal) => delay(milliseconds, undefined, { signal }));
  }

  async run<Result>(endpoint: string, operation: (turn: ModelRequestTurn) => Promise<Result>, options: { signal?: AbortSignal; minIntervalMs?: number } = {}): Promise<Result> {
    const key = normalizeModelEndpoint(endpoint);
    let state = this.endpoints.get(key);
    if (!state) {
      state = { tail: Promise.resolve(), active: 0, waiters: [], lastStartedAt: null, nextStartAt: 0, resumeAt: 0 };
      this.endpoints.set(key, state);
    }
    const endpointState = state;
    const concurrency = modelConcurrency();
    if (concurrency > 1) return this.runConcurrent(endpointState, operation, options, concurrency);
    const previous = endpointState.tail;
    let release!: () => void;
    const owned = new Promise<void>((resolve) => { release = resolve; });
    endpointState.tail = previous.then(() => owned);
    try {
      await waitForTurn(previous, options.signal);
      options.signal?.throwIfAborted();
      const minIntervalMs = options.minIntervalMs ?? modelMinIntervalMs();
      const startAt = Math.max(endpointState.resumeAt, endpointState.lastStartedAt === null ? 0 : endpointState.lastStartedAt + minIntervalMs);
      while (startAt > this.now()) await this.sleep(Math.min(startAt - this.now(), 2_147_483_647), options.signal);
      options.signal?.throwIfAborted();
      return await operation({
        started: () => { endpointState.lastStartedAt = this.now(); },
        defer: (status, retryAfter, bodyRetryAfterSeconds) => {
          if (status !== 429 && status < 500) return;
          const now = this.now();
          const bodyMilliseconds = bodyRetryAfterSeconds !== null && bodyRetryAfterSeconds !== undefined
            ? bodyRetryAfterSeconds * 1000
            : 0;
          endpointState.resumeAt = Math.max(endpointState.resumeAt, now + Math.max(60_000, retryAfterMilliseconds(retryAfter, now), bodyMilliseconds));
        },
      });
    } finally {
      release();
    }
  }

  private async runConcurrent<Result>(endpointState: EndpointState, operation: (turn: ModelRequestTurn) => Promise<Result>, options: { signal?: AbortSignal; minIntervalMs?: number }, concurrency: number): Promise<Result> {
    options.signal?.throwIfAborted();
    if (endpointState.active >= concurrency) {
      await new Promise<void>((resolve, reject) => {
        let waiting = true;
        const abort = () => {
          if (!waiting) return;
          waiting = false;
          const index = endpointState.waiters.indexOf(grant);
          if (index >= 0) endpointState.waiters.splice(index, 1);
          reject(options.signal?.reason);
        };
        const grant = () => {
          if (!waiting) return;
          waiting = false;
          options.signal?.removeEventListener("abort", abort);
          endpointState.active += 1;
          resolve();
        };
        endpointState.waiters.push(grant);
        options.signal?.addEventListener("abort", abort, { once: true });
      });
    } else {
      endpointState.active += 1;
    }

    try {
      const minIntervalMs = options.minIntervalMs ?? modelMinIntervalMs();
      while (true) {
        const startAt = Math.max(endpointState.resumeAt, endpointState.nextStartAt, this.now());
        endpointState.nextStartAt = startAt + minIntervalMs;
        if (startAt > this.now()) await this.sleep(startAt - this.now(), options.signal);
        if (endpointState.resumeAt <= startAt) break;
      }
      options.signal?.throwIfAborted();
      return await operation({
        started: () => { endpointState.lastStartedAt = this.now(); },
        defer: (status, retryAfter, bodyRetryAfterSeconds) => {
          if (status !== 429 && status < 500) return;
          const now = this.now();
          const bodyMilliseconds = bodyRetryAfterSeconds !== null && bodyRetryAfterSeconds !== undefined
            ? bodyRetryAfterSeconds * 1000
            : 0;
          endpointState.resumeAt = Math.max(endpointState.resumeAt, now + Math.max(60_000, retryAfterMilliseconds(retryAfter, now), bodyMilliseconds));
        },
      });
    } finally {
      endpointState.active -= 1;
      const next = endpointState.waiters.shift();
      if (next && endpointState.active < concurrency) next();
    }
  }
}

export const modelRequestGate = new ModelRequestGate();
