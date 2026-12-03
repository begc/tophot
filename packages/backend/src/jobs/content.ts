// Content processing: body extraction when the source needs it → analysis → publish → event grouping.
// Every article reaches the queues through queueProcessing, which records when it was queued. A failed
// step records when to try again, and the sweep (content.sweep) is the timer that queues it then; it
// also queues articles whose job was never created or has waited half an hour. A provider outage makes
// an article wait and retry with backoff; only a permanent refusal or exhausted retries end in
// "failed", which the admin re-queues in bulk.
import type { PgBoss } from "pg-boss";
import { sql, type Db } from "../db.ts";
import { extractArticleBody, pageFetchable } from "../content/extract.ts";
import { analyzeArticle, AnalysisInterruptedError } from "../editorial/analyze.ts";
import { isHistorical } from "../content/materials.ts";
import { publishArticle } from "../publication/publish.ts";
import { BudgetExceededError, ProviderRejectedError, ReceiptBusyError, ReceiptUnknownError } from "../providers/receipts.ts";
import { ModelOutputError } from "../providers/llm.ts";
import { enqueue, QUEUES, shutdownSignal, work } from "./queue.ts";

/** Minutes to wait after the n-th failed attempt; one more failure after the last ends in "failed". */
const RETRY_MINUTES = [5, 10, 20, 40, 60, 120, 240, 360];
/** Unusable model output is retried less: each retry is a paid call. */
const MAX_OUTPUT_FAILURES = 3;
/** Extraction gives up after this many errors and the article is judged on what it has. */
const MAX_EXTRACT_FAILURES = 3;
/** An article queued this long ago is queued again, in case its job was lost. */
const QUEUED_STALE = "30 minutes";

type Step = "extract" | "analyze";

interface Route {
  step: Step;
  /** Not an editorial source: no analysis; the post goes straight to event grouping as discussion evidence. */
  signal: boolean;
  historical: boolean;
  /** 内容时间（有发布时间就用它，否则用发现时间）：用来给队列排优先级的"新鲜度"。 */
  at: Date;
}

/**
 * The article's next step: its body first while none is confirmed and the source asks for full text,
 * when there is only a title or a feed summary (the analysis judges the whole article), or when an X
 * post links an X Article (fetched before judging; a discussion post only while it is news, as
 * history adds no heat).
 */
async function route(articleId: string, db: Db): Promise<Route | null> {
  const [row] = await db<{ body_status: string; participation_mode: string; kind: string; config: Record<string, unknown>; url: string; bare: boolean; backfill: boolean; published_at: Date | null; discovered_at: Date }[]>`
    SELECT a.body_status, s.participation_mode, s.kind, s.config, a.url, (coalesce(a.body_text, '') = '' AND a.x_post IS NULL) AS bare,
           a.backfill, a.published_at, a.discovered_at
    FROM articles a JOIN sources s ON s.id = a.source_id WHERE a.id = ${articleId}`;
  if (!row) return null;
  const historical = isHistorical(row);
  const signal = row.participation_mode !== "editorial";
  const pending = row.body_status === "pending";
  const wantsBody = row.config.fetchPublicContent === true || !!row.config.detail || row.kind === "web_list";
  const needsPage = !signal && pageFetchable(row.url, row.kind) && (wantsBody || row.bare);
  const needsXArticle = row.kind === "x_search" && (!signal || (row.participation_mode === "hot_signal" && !historical));
  return { step: pending && (needsPage || needsXArticle) ? "extract" : "analyze", signal, historical,
           at: row.published_at ?? row.discovered_at };
}

/**
 * 队列顺序：pg-boss **priority 大的先处理**。
 *
 * 两层：**先按新鲜度分档，同档内报道排在讨论证据前面**，回填永远最后。
 *
 * 2026-10-08 加的新鲜度分档。原来只有"live 0 / history -2"两档，所有正常采集的文章同一档，
 * 于是队列一积压就退化成先进先出。实测那天：免费池变慢（score 平均 44 秒、最慢 17 分钟），
 * 吞吐掉到 ~30 篇/小时而入库 ~150 篇/小时，积压 6,000+ 篇；队列还在啃前一天的旧文章，
 * **网站按内容时间显示，当天一条都没有**（读者看到的永远是几天前的内容）。
 *
 * 分档间距用 10，让"讨论证据排在报道后面"这个 -1 偏移不会跨档。
 */
function queuePriority(job: { historical: boolean; at: Date; signal: boolean }): number {
  if (job.historical) return -100;
  const hours = (Date.now() - job.at.getTime()) / 3_600_000;
  const tier = hours <= 6 ? 3 : hours <= 24 ? 2 : hours <= 48 ? 1 : 0;
  return tier * 10 + (job.signal ? -1 : 0);
}

/** 同一个规则，接 processingInput 返回的那一行。 */
function rowPriority(row: { historical: boolean; published_at: Date | null; discovered_at: Date }, signal: boolean): number {
  return queuePriority({ historical: row.historical, at: row.published_at ?? row.discovered_at, signal });
}

/**
 * The one way to hand an article to processing. `attemptTag` makes an explicit re-evaluation a new
 * (paid) request; the same tag reuses its receipt. With `db`, the job commits with the caller's write.
 * Posts of non-editorial sources skip the analysis queue: they only need recording and grouping.
 */
export async function queueProcessing(articleId: string, opts: { step?: Step; attemptTag?: string; db?: Db } = {}): Promise<string | null> {
  const db = opts.db ?? sql;
  const r = await route(articleId, db);
  if (!r) return null;
  const step = opts.step ?? r.step;
  const [queued] = await db<{ processing_attempt_tag: string | null }[]>`
    UPDATE articles SET processing_queued_at = now(), processing_attempt_tag = coalesce(${opts.attemptTag ?? null}, processing_attempt_tag)
    WHERE id = ${articleId} RETURNING processing_attempt_tag`;
  if (!queued) return null;
  // Extraction and the sweep only carry articleId; retain the current evaluation's paid identity.
  const attemptTag = queued.processing_attempt_tag ?? undefined;
  if (step === "extract") return enqueue(QUEUES.extractBody, { articleId }, { singletonKey: articleId, priority: queuePriority(r) }, opts.db);
  if (r.signal && !attemptTag) {
    return enqueue(QUEUES.group, { articleId, signalOnly: true }, { singletonKey: articleId, priority: queuePriority(r) }, opts.db);
  }
  const tagged = !!attemptTag;
  return enqueue(QUEUES.analyze, tagged ? { articleId, attemptTag } : { articleId },
    { singletonKey: tagged ? `manual:analyze:${articleId}:${attemptTag}` : articleId, priority: queuePriority(r) }, opts.db);
}

/**
 * A post of a non-editorial source: recorded (hot_signal material only feeds heat; isolated material
 * never reaches public surfaces). Returns whether it is discussion evidence to group.
 */
export async function settleNonEditorial(articleId: string): Promise<{ group: boolean }> {
  const [row] = await sql<{ participation_mode: string; backfill: boolean; published_at: Date | null; discovered_at: Date }[]>`
    UPDATE articles a SET processing_state = 'skipped', processing_attempts = 0, processing_retry_at = NULL, processing_queued_at = NULL
    FROM sources s WHERE s.id = a.source_id AND a.id = ${articleId} AND s.participation_mode <> 'editorial'
    RETURNING s.participation_mode, a.backfill, a.published_at, a.discovered_at`;
  if (!row) return { group: false };
  await publishArticle(articleId);
  return { group: row.participation_mode === "hot_signal" && !isHistorical(row) };
}

async function processingInput(articleId: string) {
  const [row] = await sql<{ participation_mode: string; revision: number; backfill: boolean; published_at: Date | null; discovered_at: Date; processing_state: string }[]>`
    SELECT s.participation_mode, a.revision, a.backfill, a.published_at, a.discovered_at, a.processing_state FROM articles a JOIN sources s ON s.id = a.source_id WHERE a.id = ${articleId}`;
  return row ? { ...row, historical: isHistorical(row) } : null;
}

class StaleProcessingError extends Error {}

/**
 * The analysis job: the article's current revision through analysis and publication; failures wait,
 * retry or end in "failed" (afterFailure). attemptTag makes an explicit re-evaluation a new (paid)
 * request; the same tag reuses its receipt.
 */
export async function processArticle(articleId: string, opts: { attemptTag?: string } = {}): Promise<{ state: string; retryAt?: Date }> {
  const row = await processingInput(articleId);
  if (!row) return { state: "missing" };
  // 清扫（sweepUnprocessed）把过期积压标成 skipped 后，这些文章可能还有旧任务留在队列里；
  // 到这一步直接结束，不要再花模型调用。
  if (row.processing_state === "skipped") return { state: "skipped" };
  const beforeRequest = () => {
    if (row.processing_state === "new" && !opts.attemptTag &&
        (row.published_at ?? row.discovered_at).getTime() < Date.now() - STALE_PROCESSING_DAYS * 86_400_000) {
      throw new StaleProcessingError(`stale: 超过 ${STALE_PROCESSING_DAYS} 天没轮到处理，放弃`);
    }
  };
  try {
    beforeRequest();
    return await processRevision(articleId, row, { ...opts, beforeRequest });
  } catch (error) {
    if (error instanceof StaleProcessingError) {
      const [skipped] = await sql`
        UPDATE articles SET processing_state = 'skipped', processing_attempts = 0, processing_retry_at = NULL,
               processing_queued_at = NULL, processing_error = ${error.message}
        WHERE id = ${articleId} AND revision = ${row.revision} AND processing_state = 'new' RETURNING id`;
      return { state: skipped ? "skipped" : "stale" };
    }
    return afterFailure(articleId, row.revision, error);
  }
}

async function processRevision(articleId: string, row: NonNullable<Awaited<ReturnType<typeof processingInput>>>, opts: { attemptTag?: string; beforeRequest?: () => void }): Promise<{ state: string }> {
  if (row.participation_mode !== "editorial") {
    // Normally queued straight for grouping (queueProcessing); an explicit re-evaluation lands here.
    const { group } = await settleNonEditorial(articleId);
    if (group) await enqueue(QUEUES.group, { articleId, signalOnly: true, ...(opts.attemptTag ? { manual: true } : {}) }, { singletonKey: articleId, priority: rowPriority(row, true) });
    return { state: "skipped" };
  }
  try {
    const result = await analyzeArticle(articleId, { attemptTag: opts.attemptTag, beforeRequest: opts.beforeRequest });
    if (!result) return { state: "missing" };
    // Only a title or a feed summary: the article page first; extraction queues the analysis again.
    if (result.needsBody || !result.output) {
      await queueProcessing(articleId, { step: "extract" });
      return { state: "fetching-body" };
    }
    if (result.stale) return { state: "stale" }; // the newer revision has its own job
    await publishArticle(articleId);
    // History still completes the identity gate; groupArticle confirms it without a model call.
    if (result.output.relevance === "pass") await enqueue(QUEUES.group, { articleId, ...(opts.attemptTag ? { manual: true } : {}) }, { singletonKey: articleId, priority: rowPriority(row, false) });
    await sql`UPDATE articles SET processing_attempts = 0, processing_retry_at = NULL, processing_queued_at = NULL
              WHERE id = ${articleId} AND revision = ${row.revision}`;
    return { state: result.output.relevance };
  } catch (error) {
    if (error instanceof AnalysisInterruptedError || shutdownSignal.signal.aborted) throw error;
    if (error instanceof ReceiptUnknownError) {
      // The provider may have billed this request: stop; ops.recover releases it once and requeues the article.
      await sql`UPDATE articles SET processing_state = 'failed', processing_error = ${`receipt ${error.receiptId} outcome unknown`}
                WHERE id = ${articleId} AND revision = ${row.revision}`;
      return { state: "unknown-receipt" };
    }
    throw error;
  }
}

/** Waits and retries for passing trouble; marks "failed" for refusals and exhausted retries. */
async function afterFailure(articleId: string, revision: number, error: unknown): Promise<{ state: string; retryAt?: Date }> {
  // Let pg-boss retry this job after restart, reusing settled receipts. A deploy is not an article
  // failure and must neither consume processing_attempts nor turn an incomplete chain terminal.
  if (error instanceof AnalysisInterruptedError || shutdownSignal.signal.aborted) throw error;
  const message = String(error instanceof Error ? error.message : error).slice(0, 500);
  if (error instanceof ReceiptBusyError || error instanceof BudgetExceededError) {
    // Not the article's fault: the same request is in flight, or the budget window is full.
    const seconds = error instanceof BudgetExceededError ? error.retryAfterSeconds : 60;
    const retryAt = new Date(Date.now() + seconds * 1000);
    await sql`UPDATE articles SET processing_state = 'new', processing_error = ${message}, processing_retry_at = ${retryAt}, processing_queued_at = NULL
              WHERE id = ${articleId} AND revision = ${revision}`;
    return { state: "waiting", retryAt };
  }
  const [a] = await sql<{ processing_attempts: number }[]>`SELECT processing_attempts FROM articles WHERE id = ${articleId} AND revision = ${revision}`;
  if (!a) return { state: "stale" };
  const attempts = a.processing_attempts + 1;
  const refused = error instanceof ProviderRejectedError && !error.retryable;
  const exhausted = attempts > RETRY_MINUTES.length || (error instanceof ModelOutputError && attempts >= MAX_OUTPUT_FAILURES);
  if (refused || exhausted) {
    await sql`UPDATE articles SET processing_state = 'failed', processing_error = ${message}, processing_attempts = ${attempts},
                processing_retry_at = NULL, processing_queued_at = NULL WHERE id = ${articleId} AND revision = ${revision}`;
    return { state: "failed" };
  }
  const retryAt = new Date(Date.now() + RETRY_MINUTES[attempts - 1]! * 60_000);
  await sql`UPDATE articles SET processing_state = 'new', processing_error = ${message}, processing_attempts = ${attempts},
              processing_retry_at = ${retryAt}, processing_queued_at = NULL WHERE id = ${articleId} AND revision = ${revision}`;
  return { state: "retrying", retryAt };
}

export async function registerContentJobs(boss: PgBoss) {
  // 当前反代已通过 3 路最小请求抽样，分析队列使用 3 个 worker；请求闸门仍按
  // LLM_CONCURRENCY 和 LLM_MIN_INTERVAL_MS 控制端点并发与启动间隔。归组和摘要队列保持串行，
  // 以避免同一事件的竞态。
  await work(boss, QUEUES.analyze, { localConcurrency: 3, pollingIntervalSeconds: 2 }, ({ articleId, attemptTag }) => processArticle(articleId, { attemptTag }));
}

/**
 * Body extraction before analysis. Failures are retried a few times; after that the article is judged
 * on the excerpt it has ("unconfirmed" body, never a wrong one).
 */
export async function registerExtractionJobs(boss: PgBoss) {
  await work(boss, QUEUES.extractBody, { localConcurrency: 4, pollingIntervalSeconds: 2 }, async ({ articleId }) => {
    const [input] = await sql<{ revision: number }[]>`SELECT revision FROM articles WHERE id = ${articleId}`;
    if (!input) return { state: "missing" };
    try {
      const state = await extractArticleBody(articleId);
      // Extraction's failures do not count against the analysis that follows (a new revision starts over anyway).
      if (state !== "skipped") await sql`UPDATE articles SET processing_attempts = 0, processing_retry_at = NULL WHERE id = ${articleId} AND revision = ${input.revision}`;
      // A newer revision may still need a body after this task's result was discarded.
      await queueProcessing(articleId);
      return { state };
    } catch (error) {
      // A deploy is not the article's failure: pg-boss retries this job after the restart, as for analysis.
      if (shutdownSignal.signal.aborted) throw error;
      const message = String(error instanceof Error ? error.message : error).slice(0, 500);
      const [a] = await sql<{ processing_attempts: number }[]>`
        UPDATE articles SET processing_attempts = processing_attempts + 1, processing_error = ${`extract: ${message}`},
          processing_queued_at = NULL, processing_retry_at = now() + interval '10 minutes'
        WHERE id = ${articleId} AND revision = ${input.revision} AND body_status <> 'ok' RETURNING processing_attempts`;
      if (!a) {
        await queueProcessing(articleId);
        return { state: "skipped" };
      }
      if (a.processing_attempts < MAX_EXTRACT_FAILURES) return { state: "retrying" };
      await sql`UPDATE articles SET body_status = 'unconfirmed', processing_attempts = 0, processing_retry_at = NULL
        WHERE id = ${articleId} AND revision = ${input.revision} AND body_status = 'pending'`;
      await queueProcessing(articleId);
      return { state: "unconfirmed" };
    }
  });
}

/**
 * 超过这么多天还没轮到处理的文章**直接放弃**（标成 skipped，不再花模型调用）。
 *
 * 为什么要有这个（2026-10-08）：新闻站的价值就在时效，隔夜的积压清出来也没人看。而免费模型池
 * 一慢（实测 score 单次从 4.8 秒涨到 44.7 秒、最慢 17 分钟），吞吐就掉到 ~12 篇/小时而入库
 * ~105 篇/小时，队列会滚成雪球：积压 6,000+ 篇时**新文章排在队尾，网站当天一条都没有**。
 * 清扫时把过期的标掉，队列立刻瘦下来，省下的调用留给当天的新内容。
 *
 * 门槛定 **1 天**：入库约 2,300 篇/天，而并发 1 的处理能力约 1,780 篇/天（受免费池速度限制），
 * 本来就入不敷出——门槛放宽只会让队列一直膨胀。1 天意味着"队列最多留一天的存货"，
 * 最新的一直优先处理，超量的静默老化。这是使用者明确要的（省 token）。
 */
export const STALE_PROCESSING_DAYS = 1;

async function refreshAnalysisPriorities(): Promise<void> {
  await sql.begin(async (transaction) => {
    const jobs = await transaction<{
      id: string; priority: number; participation_mode: string; backfill: boolean;
      published_at: Date | null; discovered_at: Date;
    }[]>`
      SELECT job.id, job.priority, source.participation_mode, article.backfill, article.published_at, article.discovered_at
      FROM pgboss.job job
      JOIN articles article ON article.id = job.data->>'articleId'
      JOIN sources source ON source.id = article.source_id
      WHERE job.name = ${QUEUES.analyze} AND job.state IN ('created', 'retry')
        AND job.data->>'attemptTag' IS NULL AND article.processing_attempt_tag IS NULL
        AND article.processing_state = 'new'
        AND coalesce(article.published_at, article.discovered_at) >= now() - make_interval(days => ${STALE_PROCESSING_DAYS})
      FOR UPDATE OF job SKIP LOCKED`;
    const changed = jobs.flatMap((job) => {
      const priority = queuePriority({ historical: isHistorical(job), at: job.published_at ?? job.discovered_at,
        signal: job.participation_mode !== "editorial" });
      return priority === job.priority ? [] : [{ id: job.id, priority }];
    });
    if (changed.length) await transaction`
      UPDATE pgboss.job job SET priority = changed.priority
      FROM jsonb_to_recordset(${transaction.json(changed)}) AS changed(id uuid, priority integer)
      WHERE job.name = ${QUEUES.analyze} AND job.id = changed.id AND job.state IN ('created', 'retry')`;
  });
}

/**
 * The retry timer (content.sweep): articles waiting for processing whose retry time has come, whose
 * job was never created (a crash between write and enqueue), or whose job has waited half an hour
 * (pg-boss refuses the duplicate while it still exists). Returns the jobs actually created.
 * 先丢掉过期的积压（见 STALE_PROCESSING_DAYS），再排剩下的。
 */
export async function sweepUnprocessed(): Promise<{ enqueued: number; dropped: number }> {
  const dropped = await sql<{ id: string }[]>`
    UPDATE articles SET processing_state = 'skipped', processing_attempts = 0, processing_retry_at = NULL,
           processing_queued_at = NULL,
           processing_error = ${"stale: 超过 " + STALE_PROCESSING_DAYS + " 天没轮到处理，放弃"}
    WHERE processing_state = 'new'
      AND coalesce(published_at, discovered_at) < now() - make_interval(days => ${STALE_PROCESSING_DAYS})
      AND NOT EXISTS (SELECT 1 FROM pgboss.job j WHERE j.name = ${QUEUES.analyze}
        AND j.data->>'articleId' = articles.id AND j.data->>'attemptTag' IS NOT NULL
        AND j.state IN ('created', 'active', 'retry'))
    RETURNING id`;
  // 这些文章可能还有任务排在队列里：留着也是白占位（processArticle 会直接跳过），一并清掉。
  if (dropped.length) {
    await sql`DELETE FROM pgboss.job WHERE name = ${QUEUES.analyze} AND state = 'created'
                AND data->>'articleId' = ANY(${dropped.map((d) => d.id)}::text[])`;
  }
  await refreshAnalysisPriorities();
  const rows = await sql<{ id: string }[]>`
    SELECT id FROM articles
    WHERE processing_state = 'new' AND created_at < now() - interval '3 minutes'
      AND (processing_retry_at IS NULL OR processing_retry_at <= now())
      AND (processing_queued_at IS NULL OR processing_queued_at < now() - ${QUEUED_STALE}::interval)
    ORDER BY discovered_at DESC LIMIT 500`;
  let enqueued = 0;
  for (const r of rows) if (await queueProcessing(r.id)) enqueued += 1;
  return { enqueued, dropped: dropped.length };
}

/**
 * The receipts of an article's analysis: an unknown outcome on any of them stops the article
 * ("failed"). Extraction never does: it retries, then judges the article on what it has.
 */
const ARTICLE_STEPS = new Set(["prefilter_article", "score_article", "structure_article", "understand_article", "summarize_article"]);

/**
 * After a receipt is released (operations/recover.ts), the article that stopped on it goes straight
 * back to processing: one action, not two. Returns whether it was queued.
 */
export async function resumeAfterRelease(receipt: { purpose: string; subject: string | null }, db: Db): Promise<boolean> {
  const article = ARTICLE_STEPS.has(receipt.purpose) ? /^article:([^@:#]+)/.exec(receipt.subject ?? "")?.[1] : undefined;
  if (!article) return false;
  const [a] = await db`UPDATE articles SET processing_state = 'new', processing_attempts = 0, processing_retry_at = NULL, processing_error = NULL
                        WHERE id = ${article} AND processing_state = 'failed' RETURNING id`;
  return !!a && !!(await queueProcessing(article, { step: "analyze", db }));
}

/** How the runs page groups failures: the message with ids and numbers masked. */
export const failureGroupSql = (column = "processing_error") =>
  sql.unsafe(`regexp_replace(left(coalesce(${column}, '(no message)'), 120), '[0-9a-f]{8,}|[0-9]{4,}', '…', 'g')`);

/**
 * Admin: failed articles of the last 30 days back into processing, all or one failure group. The
 * first ones are queued now; the sweep picks up the rest within minutes.
 */
export async function requeueFailed(group: string | null): Promise<{ requeued: number }> {
  const rows = await sql<{ id: string }[]>`
    UPDATE articles SET processing_state = 'new', processing_attempts = 0, processing_retry_at = NULL, processing_error = NULL
    WHERE processing_state = 'failed' AND discovered_at > now() - interval '30 days'
      AND (${group}::text IS NULL OR ${failureGroupSql()} = ${group})
    RETURNING id`;
  for (const r of rows.slice(0, 500)) await queueProcessing(r.id);
  return { requeued: rows.length };
}
