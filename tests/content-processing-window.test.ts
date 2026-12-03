import { gate, pointModels, stub, tag } from "./setup.ts";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { after, before, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { processArticle, STALE_PROCESSING_DAYS } from "@aihot/backend/jobs/content";
import { modelRequestGate, type ModelRequestTurn } from "@aihot/backend/providers/model-request-gate";

const key = tag();
const sourceId = `processing-age-${key}`;
const maxAgeMs = STALE_PROCESSING_DAYS * 86_400_000;
const provider = await stub(() => ({
  choices: [{ message: { content: JSON.stringify({ label: "BLOCK", reason: "local age fixture" }) } }],
}));
pointModels(provider.url);

before(async () => {
  await sql`INSERT INTO sources (id,name,kind,tier,participation_mode,next_fetch_at)
    VALUES (${sourceId},'Processing age','rss','T1','editorial','2100-01-01')`;
});
after(async () => { await provider.close(); await closeDb(); });

async function article(name: string, publishedAt: Date | null, discoveredAt = new Date()) {
  return (await upsertMaterial({ sourceId, url: `https://example.org/${key}/${name}`, title: `AI model ${key} ${name}`,
    bodyText: "The AI lab released a model with benchmark and price details. ".repeat(12),
    bodyStatus: "ok", via: "fetch", publishedAt, discoveredAt })).articleId;
}

async function receipts(articleId: string) {
  return sql`SELECT id,status FROM receipts WHERE subject=${`article:${articleId}@1`}`;
}

test("automatic processing skips material older than 24 hours before creating a model receipt", async () => {
  const articleId = await article("expired", new Date(Date.now() - maxAgeMs - 60_000));
  await sql`UPDATE articles SET processing_attempts=3,processing_retry_at=now()+interval '5 minutes',processing_queued_at=now()
    WHERE id=${articleId}`;
  const hits = provider.hits();
  assert.deepEqual(await processArticle(articleId), { state: "skipped" });
  assert.equal(provider.hits(), hits);
  assert.equal((await receipts(articleId)).length, 0);
  const [row] = await sql`SELECT processing_state,processing_attempts,processing_retry_at,processing_queued_at,processing_error
    FROM articles WHERE id=${articleId}`;
  assert.deepEqual([row!.processing_state, row!.processing_attempts, row!.processing_retry_at, row!.processing_queued_at],
    ["skipped", 0, null, null]);
  assert.match(row!.processing_error as string, /^stale:/);
});

test("undated material uses its first discovery time for the 24-hour processing window", async () => {
  const articleId = await article("undated-expired", null, new Date(Date.now() - maxAgeMs - 60_000));
  const hits = provider.hits();
  assert.deepEqual(await processArticle(articleId), { state: "skipped" });
  assert.equal(provider.hits(), hits);
  assert.equal((await receipts(articleId)).length, 0);
});

test("material within the rolling 24-hour window still reaches the model", async () => {
  const articleId = await article("within-window", new Date(Date.now() - maxAgeMs + 60_000));
  const hits = provider.hits();
  assert.deepEqual(await processArticle(articleId), { state: "block" });
  assert.equal(provider.hits(), hits + 1);
  assert.equal((await receipts(articleId)).length, 1);
});

test("an explicit manual attempt still processes material outside the automatic window", async () => {
  const articleId = await article("manual", new Date(Date.now() - maxAgeMs - 60_000));
  const hits = provider.hits();
  assert.deepEqual(await processArticle(articleId, { attemptTag: `admin:age-${key}` }), { state: "block" });
  assert.equal(provider.hits(), hits + 1);
  assert.equal((await receipts(articleId)).length, 1);
});

test("material expiring while it waits for the model slot creates no receipt or request", { timeout: 15_000 }, async (context) => {
  const endpoint = `${provider.url}/v1/chat/completions`;
  const locked = gate();
  const release = gate();
  const waiting = gate();
  const held = modelRequestGate.run(endpoint, async () => {
    locked.open();
    await release.promise;
  });
  await locked.promise;
  const originalRun = modelRequestGate.run.bind(modelRequestGate);
  context.mock.method(modelRequestGate, "run", async function<Result>(
    requestedEndpoint: string,
    operation: (turn: ModelRequestTurn) => Promise<Result>,
    options?: Parameters<typeof modelRequestGate.run>[2],
  ): Promise<Result> {
    waiting.open();
    return originalRun(requestedEndpoint, operation, options);
  });
  const expiresAt = Date.now() + 3_000;
  const articleId = await article("expires-in-queue", new Date(expiresAt - maxAgeMs));
  const hits = provider.hits();
  const processing = processArticle(articleId);
  try {
    await waiting.promise;
    assert.ok(Date.now() < expiresAt, "the article enters the model queue before it expires");
    await delay(Math.max(0, expiresAt - Date.now()) + 50);
  } finally {
    release.open();
    await held;
  }
  assert.deepEqual(await processing, { state: "skipped" });
  assert.equal(provider.hits(), hits);
  assert.equal((await receipts(articleId)).length, 0);
  const [row] = await sql`SELECT processing_state,processing_attempts,processing_retry_at FROM articles WHERE id=${articleId}`;
  assert.deepEqual([row!.processing_state, row!.processing_attempts, row!.processing_retry_at], ["skipped", 0, null]);
});
