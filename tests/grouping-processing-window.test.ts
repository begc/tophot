import { embeddingsStub, gate, stub, tag } from "./setup.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { after, before, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { requestRegroup } from "@aihot/backend/events/corrections";
import { groupArticle } from "@aihot/backend/events/group";
import { EXPIRED_GROUPING_REASON, expireStaleGrouping, PROCESSING_WINDOW_MS } from "@aihot/backend/events/grouping-window";
import { sweepUngrouped } from "@aihot/backend/jobs/events";
import { getBoss, QUEUES, stopBoss } from "@aihot/backend/jobs/queue";
import { modelRequestGate, type ModelRequestTurn } from "@aihot/backend/providers/model-request-gate";
import { publishArticle } from "@aihot/backend/publication/publish";

const key = tag();
const sourceId = `grouping-window-${key}`;
const provider = await stub((_hit, request) => {
  const body = JSON.parse(request.body);
  const text = body.messages[1].content as string;
  if (text.includes("【报道 A】")) {
    return { choices: [{ message: { content: JSON.stringify({ a: "发布", b: "发布", relation: "SAME_OCCURRENCE", difference: "", confidence: 1 }) } }] };
  }
  const ids = [...text.matchAll(/【候选 (C\d+)】/g)].map(match => match[1]);
  return { choices: [{ message: { content: JSON.stringify({
    query: "新模型发布",
    decisions: ids.map(id => ({ id, relation: "SAME_OCCURRENCE", confidence: 1, note: "" })),
    selection: { addsValue: true, reason: "fixture news" },
  }) } }] };
});
for (const name of ["DEEPSEEK", "XIAOMI_MIMO"]) {
  process.env[`${name}_BASE_URL`] = `${provider.url}/v1`;
  process.env[`${name}_API_KEY`] = "test-key";
}
const embeddings = await embeddingsStub();
let rootId: string;

async function report(name: string, publishedAt = new Date()) {
  const { articleId } = await upsertMaterial({
    sourceId, url: `https://example.org/grouping-window-${key}/${name}`, title: `新模型发布${key}`,
    bodyText: "今日发布新模型和价格。", bodyStatus: "ok", via: "fetch", publishedAt,
  });
  await sql`INSERT INTO analyses (article_id,input_revision,origin,relevance,category,title_zh,summary_zh,score,selected,output)
    VALUES (${articleId},1,'rule','pass','ai-models',${`新模型发布${key} ${name}`},${`新模型发布和价格${key} ${name}`},80,true,
      ${sql.json({ scope: "single", fact: { title: "新模型发布", subject: "实验室", action: "发布", object: "模型" } })})`;
  await sql`UPDATE articles SET processing_state='analyzed' WHERE id=${articleId}`;
  await publishArticle(articleId);
  return articleId;
}

async function groupingState(articleId: string) {
  const [row] = await sql`SELECT grouping_status,grouping_error,grouping_receipt_id,selection_adds_value,selection_value_reason,
    processing_queued_at,processing_retry_at FROM articles WHERE id=${articleId}`;
  return { ...row };
}

before(async () => {
  await getBoss();
  await sql`INSERT INTO sources (id,name,kind,tier,participation_mode,next_fetch_at)
    VALUES (${sourceId},'Grouping window','rss','T1','editorial','2100-01-01')`;
  rootId = await report("root");
  const [story] = await sql`INSERT INTO stories (public_id,title) VALUES (${randomUUID()},'新模型发布') RETURNING id`;
  const [fact] = await sql`INSERT INTO facts (public_id,story_id,title) VALUES (${`f-${key}`},${story!.id},'新模型发布') RETURNING id`;
  await sql`INSERT INTO fact_articles (fact_id,article_id,role) VALUES (${fact!.id},${rootId},'primary')`;
  await groupArticle(rootId);
});
after(async () => { await provider.close(); await embeddings.close(); await stopBoss(); await closeDb(); });

test("expired pending and failed candidates finish without models or new receipts while keeping the public pool", async () => {
  const publishedAt = new Date(Date.now() - PROCESSING_WINDOW_MS - 3600_000);
  const pending = await report("expired-pending", publishedAt);
  const failed = await report("expired-failed", publishedAt);
  const [receipt] = await sql<{ id: number }[]>`INSERT INTO receipts(logical_key,service,purpose,subject,status)
    VALUES(${`grouping-window-unknown-${key}`},'deepseek','group_article',${`article:${failed}`},'unknown') RETURNING id`;
  await sql`UPDATE articles SET grouping_status='failed',grouping_error='provider result unknown',grouping_receipt_id=${receipt!.id}
    WHERE id=${failed}`;
  await sql`UPDATE articles SET processing_queued_at=now(),processing_retry_at=now()+interval '5 minutes'
    WHERE id IN (${pending},${failed})`;
  const receiptsBefore = await sql`SELECT id,status FROM receipts ORDER BY id`;
  const chatHits = provider.hits();
  const embeddingHits = embeddings.hits();

  assert.equal((await groupArticle(pending)).verdict, "skipped");
  assert.deepEqual(await sweepUngrouped(), { enqueued: 0, dropped: 1 });
  assert.deepEqual(await sweepUngrouped(), { enqueued: 0, dropped: 0 });
  assert.equal((await groupArticle(failed)).verdict, "skipped");
  assert.equal(provider.hits(), chatHits);
  assert.equal(embeddings.hits(), embeddingHits);
  assert.deepEqual(await sql`SELECT id,status FROM receipts ORDER BY id`, receiptsBefore);
  assert.equal((await sql`SELECT status FROM receipts WHERE id=${receipt!.id}`)[0]!.status, "unknown");
  for (const articleId of [pending, failed]) {
    assert.deepEqual(await groupingState(articleId), {
      grouping_status: "complete", grouping_error: null, grouping_receipt_id: null,
      selection_adds_value: false, selection_value_reason: EXPIRED_GROUPING_REASON,
      processing_queued_at: null, processing_retry_at: null,
    });
    const [publication] = await sql`SELECT eligible,selected,visibility FROM publications WHERE article_id=${articleId}`;
    assert.deepEqual({ ...publication }, { eligible: true, selected: false, visibility: "public" });
  }
  assert.equal((await sql`SELECT 1 FROM pgboss.job WHERE name=${QUEUES.group}
    AND data->>'articleId' IN (${pending},${failed})`).length, 0);
});

test("a completed selected report outside the window keeps its identity and selected ledger", async () => {
  await sql`UPDATE articles SET published_at=now()-interval '25 hours' WHERE id=${rootId}`;
  await publishArticle(rootId);
  const [publicationBefore] = await sql`SELECT * FROM publications WHERE article_id=${rootId}`;
  assert.equal(publicationBefore!.selected, true);
  const stateBefore = await groupingState(rootId);
  const membershipBefore = await sql`SELECT * FROM fact_articles WHERE article_id=${rootId} ORDER BY fact_id`;
  const selectedBefore = await sql`SELECT * FROM selected_state WHERE article_id=${rootId}`;
  const ledgerBefore = await sql`SELECT * FROM selected_ledger WHERE article_id=${rootId} ORDER BY seq`;
  const chatHits = provider.hits();
  const embeddingHits = embeddings.hits();

  assert.deepEqual(await expireStaleGrouping(), { dropped: 0 });
  assert.equal((await groupArticle(rootId)).verdict, "skipped");
  assert.deepEqual(await groupingState(rootId), stateBefore);
  assert.deepEqual({ ...(await sql`SELECT * FROM publications WHERE article_id=${rootId}`)[0] }, { ...publicationBefore });
  assert.deepEqual(await sql`SELECT * FROM fact_articles WHERE article_id=${rootId} ORDER BY fact_id`, membershipBefore);
  assert.deepEqual(await sql`SELECT * FROM selected_state WHERE article_id=${rootId}`, selectedBefore);
  assert.deepEqual(await sql`SELECT * FROM selected_ledger WHERE article_id=${rootId} ORDER BY seq`, ledgerBefore);
  assert.equal(provider.hits(), chatHits);
  assert.equal(embeddings.hits(), embeddingHits);
});

test("fresh automatic grouping and an explicitly queued manual regroup of old content still reach the model", async () => {
  const fresh = await report("within-window", new Date(Date.now() - PROCESSING_WINDOW_MS + 3600_000));
  let chatHits = provider.hits();
  await groupArticle(fresh);
  assert.ok(provider.hits() > chatHits);
  assert.equal((await groupingState(fresh)).grouping_status, "complete");

  const manual = await report("manual-old", new Date(Date.now() - PROCESSING_WINDOW_MS - 3600_000));
  const jobId = await requestRegroup(manual, `request-${key}`);
  assert.ok(jobId);
  const [queued] = await sql`SELECT data FROM pgboss.job WHERE id=${jobId}`;
  assert.deepEqual(queued!.data, { articleId: manual, manual: true });
  assert.deepEqual(await sweepUngrouped(), { enqueued: 0, dropped: 0 });
  assert.equal((await groupingState(manual)).grouping_status, "pending");
  const boss = await getBoss();
  const jobs = await boss.fetch(QUEUES.group);
  assert.deepEqual(jobs.map(job => job.id), [jobId]);
  chatHits = provider.hits();
  await groupArticle(manual, { manual: true });
  await boss.complete(QUEUES.group, jobId!);
  assert.ok(provider.hits() > chatHits);
  assert.equal((await groupingState(manual)).grouping_status, "complete");
  assert.equal((await groupingState(manual)).selection_adds_value, true);
});

test("a grouping candidate that expires while waiting for the model slot creates no chat receipt or request", { timeout: 15_000 }, async (context) => {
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
    if (requestedEndpoint === endpoint) waiting.open();
    return originalRun(requestedEndpoint, operation, options);
  });
  const expiresAt = Date.now() + 3_000;
  const articleId = await report("expires-in-queue", new Date(expiresAt - PROCESSING_WINDOW_MS));
  const chatHits = provider.hits();
  const grouping = groupArticle(articleId);
  try {
    await waiting.promise;
    assert.ok(Date.now() < expiresAt, "the candidate enters the model queue before it expires");
    await delay(Math.max(0, expiresAt - Date.now()) + 50);
  } finally {
    release.open();
    await held;
  }
  assert.equal((await grouping).verdict, "skipped");
  assert.equal(provider.hits(), chatHits);
  assert.equal((await sql`SELECT 1 FROM receipts WHERE purpose='group_article' AND subject=${`article:${articleId}`}`).length, 0);
  const state = await groupingState(articleId);
  assert.equal(state.grouping_status, "complete");
  assert.equal(state.selection_adds_value, false);
  assert.equal(state.selection_value_reason, EXPIRED_GROUPING_REASON);
  assert.equal(state.grouping_receipt_id, null);
});
