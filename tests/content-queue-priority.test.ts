import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { sweepUnprocessed } from "@aihot/backend/jobs/content";
import { enqueue, getBoss, QUEUES, stopBoss } from "@aihot/backend/jobs/queue";

const key = tag();
const sourceId = `priority-${key}`;

before(async () => {
  await getBoss();
  await sql`INSERT INTO sources (id,name,kind,tier,participation_mode,next_fetch_at)
    VALUES (${sourceId},'Queue priority','rss','T1','editorial','2100-01-01')`;
});
afterEach(async () => {
  await sql`DELETE FROM pgboss.job WHERE data->>'articleId' IN (SELECT id FROM articles WHERE source_id=${sourceId})`;
});
after(async () => { await stopBoss(); await closeDb(); });

async function article(name: string, ageHours: number, undated = false) {
  const timestamp = new Date(Date.now() - ageHours * 3_600_000);
  const articleId = (await upsertMaterial({ sourceId, url: `https://example.org/${key}/${name}`, title: `Model release ${name}`,
    bodyText: "An AI lab released a model with benchmark and price details. ".repeat(12), bodyStatus: "ok", via: "fetch",
    publishedAt: undated ? null : timestamp, discoveredAt: timestamp })).articleId;
  if (undated) await sql`UPDATE articles SET backfill=false WHERE id=${articleId}`;
  return articleId;
}

test("a waiting article loses its stale fresh priority so recent news is fetched first", async () => {
  const older = await article("older", 12);
  const recent = await article("recent", 1);
  const olderJob = await enqueue(QUEUES.analyze, { articleId: older }, { priority: 30, singletonKey: older });
  const recentJob = await enqueue(QUEUES.analyze, { articleId: recent }, { priority: 30, singletonKey: recent });
  await sweepUnprocessed();
  assert.equal((await sql`SELECT priority FROM pgboss.job WHERE id=${olderJob}`)[0]!.priority, 20);
  const [next] = await (await getBoss()).fetch(QUEUES.analyze);
  assert.equal(next!.id, recentJob);
});

test("retry jobs age by discovery time without changing retry timing or counters", async () => {
  const articleId = await article("retry-undated", 12, true);
  const jobId = await enqueue(QUEUES.analyze, { articleId }, { priority: 30, singletonKey: articleId });
  await sql`UPDATE pgboss.job SET state='retry',retry_count=2,start_after=now()+interval '10 minutes' WHERE id=${jobId}`;
  const [before] = await sql`SELECT start_after,retry_count FROM pgboss.job WHERE id=${jobId}`;
  await sweepUnprocessed();
  const [after] = await sql`SELECT priority,start_after,retry_count FROM pgboss.job WHERE id=${jobId}`;
  assert.equal(after!.priority, 20);
  assert.deepEqual([after!.start_after,after!.retry_count], [before!.start_after,before!.retry_count]);
});

test("priority refresh preserves active jobs, manual attempts and other queues", async () => {
  const activeArticle = await article("active", 12);
  const activeJob = await enqueue(QUEUES.analyze, { articleId: activeArticle }, { priority: 30, singletonKey: activeArticle });
  const [active] = await (await getBoss()).fetch(QUEUES.analyze);
  assert.equal(active!.id, activeJob);
  const manualArticle = await article("manual", 12);
  const manualJob = await enqueue(QUEUES.analyze, { articleId: manualArticle, attemptTag: `admin:${key}` }, { priority: 30, singletonKey: manualArticle });
  const inheritedArticle = await article("inherited-manual", 12);
  await sql`UPDATE articles SET processing_attempt_tag=${`admin:${key}`} WHERE id=${inheritedArticle}`;
  const inheritedJob = await enqueue(QUEUES.analyze, { articleId: inheritedArticle }, { priority: 30, singletonKey: inheritedArticle });
  const groupedArticle = await article("group", 12);
  const groupJob = await enqueue(QUEUES.group, { articleId: groupedArticle }, { priority: 30, singletonKey: groupedArticle });
  await sweepUnprocessed();
  for (const jobId of [activeJob,manualJob,inheritedJob,groupJob]) {
    assert.equal((await sql`SELECT priority FROM pgboss.job WHERE id=${jobId}`)[0]!.priority, 30);
  }
});

test("recent backfill stays fresh while undated backfill keeps historical priority", async () => {
  const recent = await article("backfill-recent", 1);
  const historical = await article("backfill-undated", 1, true);
  await sql`UPDATE articles SET backfill=true WHERE id IN (${recent},${historical})`;
  const recentJob = await enqueue(QUEUES.analyze, { articleId: recent }, { priority: -100, singletonKey: recent });
  const historicalJob = await enqueue(QUEUES.analyze, { articleId: historical }, { priority: 30, singletonKey: historical });
  await sweepUnprocessed();
  assert.equal((await sql`SELECT priority FROM pgboss.job WHERE id=${recentJob}`)[0]!.priority, 30);
  assert.equal((await sql`SELECT priority FROM pgboss.job WHERE id=${historicalJob}`)[0]!.priority, -100);
});
