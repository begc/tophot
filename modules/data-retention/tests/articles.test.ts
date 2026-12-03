import { tag } from "../../../tests/setup.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { getBoss, enqueue, QUEUES, stopBoss } from "@aihot/backend/jobs/queue";
import { installModules } from "@aihot/backend/modules";
import { articleRetention } from "../articles.ts";
import { retiredMaterial } from "../server.ts";

const SOURCE = `retention-${tag()}`;
const NOW = new Date("2035-05-20T12:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86400_000);

before(async () => {
  await sql`INSERT INTO sources (id, name, kind, next_fetch_at) VALUES (${SOURCE}, 'Retention test', 'rss', '2100-01-01')`;
  await getBoss();
  installModules([{ name: "data-retention", retiredMaterial }]);
});

after(async () => {
  installModules([]);
  await stopBoss();
  await closeDb();
});

async function article(days: number, state = "analyzed") {
  const material = { sourceId: SOURCE, url: `https://example.com/retention-${tag()}`, title: "Retention article", via: "fetch" as const,
    discoveredAt: daysAgo(days), publishedAt: daysAgo(days) };
  const result = await upsertMaterial(material);
  await sql`UPDATE articles SET processing_state = ${state}, grouping_status = 'complete',
    created_at = ${daysAgo(days)}, updated_at = ${daysAgo(days)} WHERE id = ${result.articleId}`;
  return { id: result.articleId, material };
}

const exists = async (id: string) => (await sql`SELECT 1 FROM articles WHERE id = ${id}`).length > 0;

async function graph(articleId: string, manual = false) {
  const [story] = await sql<{ id: number }[]>`INSERT INTO stories (public_id, title) VALUES (${randomUUID()}, 'Retention event') RETURNING id`;
  const [fact] = await sql<{ id: number }[]>`INSERT INTO facts (public_id, story_id, title)
    VALUES (${`f${tag()}`}, ${story.id}, 'Retention fact') RETURNING id`;
  await sql`INSERT INTO fact_articles (fact_id, article_id, manual) VALUES (${fact.id}, ${articleId}, ${manual})`;
  await sql`INSERT INTO story_signals (story_id, article_id, participant_key, source_id, kind, observed_at)
    VALUES (${story.id}, ${articleId}, ${SOURCE}, ${SOURCE}, 'editorial', ${daysAgo(120)})`;
  return { storyId: story.id, factId: fact.id };
}

test("30-day rejected and 90-day ordinary retention previews before deleting", async () => {
  const rejected = await article(31, "blocked");
  const skipped = await article(31, "skipped");
  const ordinary = await article(91);
  const abandoned = await article(31, "new");
  const failed = await article(31, "failed");
  const keepRejected = await article(29, "skipped");
  const keepOrdinary = await article(89);
  const boundaryRejected = await article(30, "skipped");
  const boundaryOrdinary = await article(90);
  const recentlyDiscovered = await article(120);
  await sql`UPDATE articles SET discovered_at = ${daysAgo(1)} WHERE id = ${recentlyDiscovered.id}`;
  const recentlyUpdated = await article(120);
  await sql`UPDATE articles SET updated_at = ${daysAgo(1)} WHERE id = ${recentlyUpdated.id}`;
  const preview = await articleRetention(NOW);
  assert.ok(preview.candidates >= 5);
  assert.equal(preview.deletedArticles, 0);
  assert.ok(await exists(rejected.id));
  await articleRetention(NOW, { apply: true });
  for (const item of [rejected, skipped, ordinary, abandoned, failed]) assert.equal(await exists(item.id), false);
  for (const item of [keepRejected, keepOrdinary, boundaryRejected, boundaryOrdinary, recentlyDiscovered, recentlyUpdated]) assert.equal(await exists(item.id), true);
  const again = await upsertMaterial(rejected.material);
  assert.equal(again.articleId, rejected.id);
  assert.equal(again.created, false);
  assert.equal(again.revised, false);
  assert.equal(await exists(rejected.id), false);
});

test("selected history, reports, current digests and manual changes preserve articles", async () => {
  const selected = await article(120);
  await sql`INSERT INTO publications (article_id, title, source_id, channel, url, discovered_at, timeline_at, sort_at, selected)
    VALUES (${selected.id}, 'Selected', ${SOURCE}, 'news', ${selected.material.url}, ${daysAgo(120)}, ${daysAgo(120)}, ${daysAgo(120)}, true)`;
  const ledger = await article(120);
  await sql`INSERT INTO selected_ledger (seq, article_id, op) VALUES (70001, ${ledger.id}, 'upsert')`;
  const state = await article(120);
  await sql`INSERT INTO selected_state (article_id, in_set, last_seq) VALUES (${state.id}, true, 70002)`;
  const override = await article(120);
  await sql`INSERT INTO editorial_overrides (article_id, fields) VALUES (${override.id}, ${sql.json({ selected: true })})`;
  const detached = await article(120);
  await sql`INSERT INTO grouping_overrides (article_id) VALUES (${detached.id})`;
  const manual = await article(120);
  await graph(manual.id, true);
  const manualFact = await article(120);
  const manualFactGraph = await graph(manualFact.id);
  await sql`UPDATE facts SET manual = true WHERE id = ${manualFactGraph.factId}`;
  const manualStory = await article(120);
  const manualStoryGraph = await graph(manualStory.id);
  await sql`UPDATE stories SET origin = 'manual' WHERE id = ${manualStoryGraph.storyId}`;
  const digest = await article(120);
  const digestGraph = await graph(digest.id);
  await sql`INSERT INTO story_digests (story_id, version, digest, article_ids) VALUES (${digestGraph.storyId}, 1, 'Retained digest', ${[digest.id]})`;
  const reported = await article(120);
  const revision = await article(120);
  const [report] = await sql<{ id: number }[]>`INSERT INTO reports (kind, key, window_start, window_end, content, generated_at)
    VALUES ('daily', ${`retention-${tag()}`}, ${daysAgo(120)}, ${daysAgo(119)},
      ${sql.json({ sections: [{ items: [{ related: [{ itemId: reported.id }] }] }] })}, ${daysAgo(119)}) RETURNING id`;
  await sql`INSERT INTO report_revisions (report_id, revision, content, generated_at)
    VALUES (${report.id}, 1, ${sql.json({ leadItemId: revision.id, highlights: [revision.id] })}, ${daysAgo(119)})`;
  await articleRetention(NOW, { apply: true });
  for (const item of [selected, ledger, state, override, detached, manual, manualFact, manualStory, digest, reported, revision]) assert.equal(await exists(item.id), true);
});

test("in-flight work and uncertain receipts are protected", async () => {
  const pending = await article(120, "new");
  const failed = await article(120, "failed");
  await sql`UPDATE articles SET processing_retry_at = ${daysAgo(-1)} WHERE id IN (${pending.id}, ${failed.id})`;
  const evaluation = await article(120);
  await sql`UPDATE articles SET processing_attempt_tag = 'admin:retention-test' WHERE id = ${evaluation.id}`;
  const queued = await article(120);
  await enqueue(QUEUES.analyze, { articleId: queued.id });
  const activeReceipts = [];
  for (const status of ["pending", "received", "unknown"]) {
    const item = await article(120);
    activeReceipts.push(item);
    await sql`INSERT INTO receipts (logical_key, service, purpose, subject, status)
      VALUES (${`retention-${tag()}`}, 'llm', 'score_article', ${`article:${item.id}@1`}, ${status})`;
  }
  await articleRetention(NOW, { apply: true });
  for (const item of [pending, failed, evaluation, queued, ...activeReceipts]) assert.equal(await exists(item.id), true);
});

test("ordinary automatic graph data can expire without leaving derived references", async () => {
  const old = await article(120);
  const oldGraph = await graph(old.id);
  await sql`INSERT INTO embeddings (kind, ref_id, model, text_hash, vector)
    VALUES ('article', ${old.id}, 'stub', 'old', ARRAY[1.0]::real[]),
      ('fact', ${String(oldGraph.factId)}, 'stub', 'old', ARRAY[1.0]::real[]),
      ('story', ${String(oldGraph.storyId)}, 'stub', 'old', ARRAY[1.0]::real[])`;
  const olderDigest = await article(120);
  const newerDigest = await article(1);
  const sharedGraph = await graph(olderDigest.id);
  await sql`INSERT INTO fact_articles (fact_id, article_id) VALUES (${sharedGraph.factId}, ${newerDigest.id})`;
  await sql`INSERT INTO story_digests (story_id, version, digest, article_ids)
    VALUES (${sharedGraph.storyId}, 1, 'Superseded', ${[olderDigest.id]}), (${sharedGraph.storyId}, 2, 'Current', ${[newerDigest.id]})`;
  const result = await articleRetention(NOW, { apply: true });
  assert.ok(result.deletedArticles >= 2);
  assert.equal(await exists(old.id), false);
  assert.equal(await exists(olderDigest.id), false);
  assert.equal(await exists(newerDigest.id), true);
  assert.equal((await sql`SELECT 1 FROM facts WHERE id = ${oldGraph.factId}`).length, 0);
  assert.equal((await sql`SELECT 1 FROM stories WHERE id = ${oldGraph.storyId}`).length, 0);
  assert.equal((await sql`SELECT 1 FROM embeddings WHERE ref_id IN (${old.id}, ${String(oldGraph.factId)}, ${String(oldGraph.storyId)})`).length, 0);
  assert.deepEqual((await sql<{ version: number }[]>`SELECT version FROM story_digests WHERE story_id = ${sharedGraph.storyId}`).map(row => row.version), [2]);
});

test("retention is bounded and skips locked articles", async () => {
  await assert.rejects(articleRetention(NOW, { apply: true, limit: 501 }), /1 to 500/);
  const first = await article(120);
  const second = await article(120);
  await sql.begin(async tx => {
    await tx`SELECT id FROM articles WHERE id IN (${first.id}, ${second.id}) FOR UPDATE`;
    assert.equal((await articleRetention(NOW, { apply: true })).deletedArticles, 0);
    assert.equal((await sql`SELECT 1 FROM data_retention_identities WHERE article_id IN (${first.id}, ${second.id})`).length, 0);
  });
  const result = await articleRetention(NOW, { apply: true, limit: 1 });
  assert.equal(result.deletedArticles, 1);
  assert.equal(Number(await exists(first.id)) + Number(await exists(second.id)), 1);
});
