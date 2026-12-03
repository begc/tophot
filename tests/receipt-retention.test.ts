import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import {
  logicalKeyFor, paidRequest, ReceiptArchivedError, receiptRetention, type ReceiptRequest,
} from "@aihot/backend/providers/receipts";
import { AUTO_RELEASE_NOTE, autoReleaseUnknownReceipts } from "@aihot/backend/operations/recover";

after(closeDb);

const now = new Date();
const daysAgo = (days: number) => new Date(now.getTime() - days * 86400_000);
const response = { choices: [{ message: { content: "saved answer" } }] };

async function receipt(options: {
  status?: string; age?: number; subject?: string | null; service?: string; model?: string | null;
  request?: ReceiptRequest; answer?: unknown;
} = {}) {
  const status = options.status ?? "completed";
  const date = daysAgo(options.age ?? 100);
  const [row] = await sql<{ id: number }[]>`
    INSERT INTO receipts (logical_key, service, model, purpose, subject, status, request, response,
      request_id, usage, cost, currency, cost_basis, attempts, created_at, received_at, completed_at, updated_at)
    VALUES (${options.request ? logicalKeyFor(options.request) : `retention-${tag()}`}, ${options.service ?? "llm"},
      ${options.model === undefined ? "retention-model" : options.model}, 'retention_test', ${options.subject ?? null}, ${status},
      ${sql.json({ summary: "kept" })}, ${sql.json((options.answer ?? response) as never)}, 'request-kept',
      ${sql.json({ total_tokens: 42 })}, 0.125, 'CNY', 'actual', 1, ${date}, ${date},
      ${status === "completed" ? date : null}, ${date}) RETURNING id`;
  return row!.id;
}

async function attempt(receiptId: number, options: { status?: string; age?: number; error?: string | null; finished?: boolean } = {}) {
  const date = daysAgo(options.age ?? 100);
  const [row] = await sql<{ id: number }[]>`
    INSERT INTO receipt_attempts (receipt_id, attempt, service, status, error, started_at, finished_at)
    VALUES (${receiptId}, 1, 'llm', ${options.status ?? "received"}, ${options.error ?? null}, ${date},
      ${options.finished === false ? null : date}) RETURNING id`;
  return row!.id;
}

test("receipt retention previews then compacts only old completed model responses while preserving accounting", async () => {
  const old = await receipt();
  const named = await receipt({ service: "workbuddy" });
  const recent = await receipt({ age: 60 });
  const threshold = await receipt({ age: 90 });
  const received = await receipt({ status: "received" });
  const pending = await receipt({ status: "pending" });
  const unknown = await receipt({ status: "unknown" });
  const other = await receipt({ service: "jina", model: null, answer: { content: "provider body" } });
  const activeNullSubject = await receipt({ status: "pending", subject: null });
  const preview = await receiptRetention(now);
  assert.equal(preview.archiveCandidates, 2);
  assert.equal(preview.archived, 0);
  assert.deepEqual((await sql`SELECT response FROM receipts WHERE id=${old}`)[0]!.response, response);
  const applied = await receiptRetention(now, { apply: true });
  assert.equal(applied.archived, 2);
  for (const id of [old, named]) {
    const [saved] = await sql`SELECT logical_key, status, request, response, request_id, usage, cost, currency, cost_basis FROM receipts WHERE id=${id}`;
    assert.equal(saved!.status, "completed");
    assert.match(saved!.logical_key, /^retention-/);
    assert.deepEqual(saved!.request, { summary: "kept" });
    assert.deepEqual(saved!.response, { _aihotArchived: true, archivedAt: now.toISOString() });
    assert.equal(saved!.request_id, "request-kept");
    assert.deepEqual(saved!.usage, { total_tokens: 42 });
    assert.equal(saved!.cost, 0.125);
    assert.equal(saved!.currency, "CNY");
    assert.equal(saved!.cost_basis, "actual");
  }
  for (const id of [recent, threshold, received, pending, unknown, other, activeNullSubject]) {
    assert.notEqual((await sql`SELECT response FROM receipts WHERE id=${id}`)[0]!.response._aihotArchived, true);
  }
  assert.equal((await receiptRetention(now, { apply: true })).archived, 0);
});

test("active article work protects completed responses across article subject suffixes", async () => {
  const source = `retention-${tag()}`;
  await sql`INSERT INTO sources (id, name, kind) VALUES (${source}, 'retention', 'rss')`;
  const ids: number[] = [];
  for (const state of ["new", "failed", "analyzed"]) {
    const articleId = `retention-${tag()}`;
    await sql`INSERT INTO articles (id, source_id, identity_key, url, title, discovered_at, timeline_at, processing_state)
      VALUES (${articleId}, ${source}, ${articleId}, ${`https://example.test/${articleId}`}, 'retention', ${daysAgo(100)}, ${daysAgo(100)}, ${state})`;
    ids.push(await receipt({ subject: `article:${articleId}:fact:12` }));
  }
  const activeId = `retention-${tag()}`;
  ids.push(await receipt({ subject: `article:${activeId}` }));
  await receipt({ status: "unknown", subject: `article:${activeId}:fact:42` });
  const exact = `story:${tag()}`;
  ids.push(await receipt({ subject: exact }));
  await receipt({ status: "received", subject: exact });
  const result = await receiptRetention(now, { apply: true });
  assert.equal(result.archived, 0);
  for (const id of ids) assert.deepEqual((await sql`SELECT response FROM receipts WHERE id=${id}`)[0]!.response, response);
});

test("an archived logical request cannot call or charge again without an explicit new attempt tag", async () => {
  const request: ReceiptRequest = { service: "llm", model: "retention-model", purpose: "retention_test", identity: tag() };
  const id = await receipt({ request });
  await receiptRetention(now, { apply: true });
  let sent = 0;
  const call = async () => { sent += 1; return { response }; };
  await assert.rejects(paidRequest(request, call), (error: unknown) => error instanceof ReceiptArchivedError && error.receiptId === id && !error.retryable);
  assert.equal(sent, 0);
  assert.equal((await sql`SELECT 1 FROM receipt_attempts WHERE receipt_id=${id}`).length, 0);
  const rerun = await paidRequest({ ...request, attemptTag: tag() }, call);
  assert.equal(rerun.reused, false);
  assert.notEqual(rerun.receiptId, id);
  assert.equal(sent, 1);
});

test("attempt cleanup respects age, terminal receipt state, batch size and the automatic-release guard", async () => {
  const completed = await receipt();
  const failed = await receipt({ status: "failed" });
  const stale = [await attempt(completed), await attempt(failed, { status: "failed", error: "provider refused" })];
  const protectedIds: number[] = [];
  for (const status of ["pending", "unknown", "received"]) {
    protectedIds.push(await attempt(await receipt({ status })));
  }
  protectedIds.push(await attempt(await receipt(), { age: 90 }));
  protectedIds.push(await attempt(await receipt(), { status: "pending", finished: false }));
  protectedIds.push(await attempt(await receipt(), { status: "unknown" }));
  const guardedReceipt = await receipt({ status: "failed" });
  const guarded = await attempt(guardedReceipt, { status: "failed", error: AUTO_RELEASE_NOTE });
  protectedIds.push(guarded);
  const preview = await receiptRetention(now);
  assert.equal(preview.attemptCandidates, 2);
  assert.equal(preview.deletedAttempts, 0);
  const first = await receiptRetention(now, { apply: true, limit: 1 });
  assert.equal(first.deletedAttempts, 1);
  const second = await receiptRetention(now, { apply: true, limit: 1 });
  assert.equal(second.deletedAttempts, 1);
  assert.equal((await sql`SELECT 1 FROM receipt_attempts WHERE id IN ${sql(stale)}`).length, 0);
  assert.equal((await sql`SELECT 1 FROM receipt_attempts WHERE id IN ${sql(protectedIds)}`).length, protectedIds.length);
  await sql`UPDATE receipts SET status='unknown', updated_at=${daysAgo(100)} WHERE id=${guardedReceipt}`;
  await sql`UPDATE receipt_attempts SET status='unknown' WHERE id=${guarded}`;
  await autoReleaseUnknownReceipts(now.getTime());
  assert.equal((await sql`SELECT status FROM receipts WHERE id=${guardedReceipt}`)[0]!.status, "unknown");
});

test("retention rejects an invalid batch limit", async () => {
  for (const limit of [0, -1, 1.5, 10001]) await assert.rejects(receiptRetention(now, { apply: true, limit }), /retention limit/);
});
