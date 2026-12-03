import { sql, type Db } from "@aihot/backend/db";
import { retireArticleEvents } from "@aihot/backend/events/retention";

const DAY_MS = 86400_000;

interface Candidate {
  id: string;
  identity_key: string;
  policy: "rejected-30d" | "ordinary-90d";
}

export interface ArticleRetentionOptions {
  apply?: boolean;
  limit?: number;
}

export interface ArticleRetentionResult {
  candidates: number;
  deletedArticles: number;
  deletedFacts: number;
  deletedStories: number;
  deletedDigests: number;
  sample: Array<{ id: string; identityKey: string; policy: string }>;
}

function batchLimit(value = 500): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > 500) throw new Error("article retention limit must be an integer from 1 to 500");
  return value;
}

function protectedArticles(db: Db) {
  return db`WITH protected_articles AS MATERIALIZED (
    SELECT article_id FROM publications WHERE selected
    UNION SELECT article_id FROM selected_ledger WHERE op = 'upsert'
    UNION SELECT article_id FROM selected_state WHERE in_set
    UNION SELECT article_id FROM editorial_overrides
    UNION SELECT article_id FROM grouping_overrides
    UNION SELECT fa.article_id FROM fact_articles fa JOIN facts f ON f.id = fa.fact_id
      LEFT JOIN stories st ON st.id = f.story_id WHERE fa.manual OR f.manual OR st.origin = 'manual'
    UNION SELECT ss.article_id FROM story_signals ss JOIN stories st ON st.id = ss.story_id WHERE st.origin = 'manual'
    UNION SELECT refs.value #>> '{}' FROM reports r
      CROSS JOIN LATERAL jsonb_path_query(r.content, 'strict $.** ? (@.type() == "string")') AS refs(value)
    UNION SELECT refs.value #>> '{}' FROM report_revisions r
      CROSS JOIN LATERAL jsonb_path_query(r.content, 'strict $.** ? (@.type() == "string")') AS refs(value)
    UNION SELECT unnest(latest.article_ids) FROM (
      SELECT DISTINCT ON (story_id) article_ids FROM story_digests ORDER BY story_id, version DESC
    ) latest
  )`;
}

function eligible(db: Db, now: Date) {
  const rejectedBefore = new Date(now.getTime() - 30 * DAY_MS);
  const ordinaryBefore = new Date(now.getTime() - 90 * DAY_MS);
  return db`a.processing_state IN ('new', 'failed', 'skipped', 'blocked', 'analyzed')
    AND a.processing_attempt_tag IS NULL AND a.processing_retry_at IS NULL
    AND (a.processing_state <> 'analyzed' OR a.grouping_status = 'complete')
    AND greatest(a.discovered_at, a.updated_at, a.created_at, a.published_at) < CASE
      WHEN a.processing_state <> 'analyzed' THEN ${rejectedBefore}::timestamptz ELSE ${ordinaryBefore}::timestamptz END
    AND NOT EXISTS (SELECT 1 FROM protected_articles p WHERE p.article_id = a.id)
    AND NOT EXISTS (SELECT 1 FROM receipts r WHERE r.status IN ('pending', 'received', 'unknown')
      AND substring(r.subject FROM '^article:([^@:#]+)') = a.id)
    AND NOT EXISTS (SELECT 1 FROM pgboss.job j WHERE j.state IN ('created', 'retry', 'active') AND j.data->>'articleId' = a.id)`;
}

async function candidates(db: Db, now: Date, limit: number): Promise<Candidate[]> {
  return db<Candidate[]>`${protectedArticles(db)}
    SELECT a.id, a.identity_key, CASE WHEN a.processing_state <> 'analyzed'
      THEN 'rejected-30d' ELSE 'ordinary-90d' END AS policy
    FROM articles a WHERE ${eligible(db, now)} ORDER BY a.identity_key LIMIT ${limit}`;
}

export async function articleRetention(now = new Date(), options: ArticleRetentionOptions = {}): Promise<ArticleRetentionResult> {
  const limit = batchLimit(options.limit);
  if (!Number.isFinite(now.getTime())) throw new Error("article retention requires a valid date");
  const [count] = await sql<{ count: number }[]>`${protectedArticles(sql)} SELECT count(*)::int AS count FROM articles a WHERE ${eligible(sql, now)}`;
  const rows = await candidates(sql, now, limit);
  const result: ArticleRetentionResult = {
    candidates: count?.count ?? 0,
    deletedArticles: 0, deletedFacts: 0, deletedStories: 0, deletedDigests: 0,
    sample: rows.slice(0, 20).map(row => ({ id: row.id, identityKey: row.identity_key, policy: row.policy })),
  };
  if (!options.apply) return result;
  for (const row of rows) {
    const deleted = await sql.begin(async tx => {
      await tx`SET LOCAL lock_timeout = '2s'`;
      await tx`SET LOCAL statement_timeout = '30s'`;
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`material:${row.identity_key}`}))`;
      const [locked] = await tx`SELECT id FROM articles WHERE id = ${row.id} AND identity_key = ${row.identity_key} FOR UPDATE SKIP LOCKED`;
      if (!locked) return null;
      const [current] = await tx`${protectedArticles(tx)} SELECT a.id FROM articles a WHERE a.id = ${row.id} AND ${eligible(tx, now)}`;
      if (!current) return null;
      const graph = await retireArticleEvents(tx, row.id);
      if (!graph) return null;
      await tx`INSERT INTO data_retention_identities (identity_key, article_id, retired_at)
        VALUES (${row.identity_key}, ${row.id}, ${now}) ON CONFLICT (identity_key) DO NOTHING`;
      await tx`DELETE FROM embeddings WHERE kind = 'article' AND ref_id = ${row.id}`;
      await tx`DELETE FROM articles WHERE id = ${row.id}`;
      return graph;
    });
    if (deleted) {
      result.deletedArticles += 1;
      result.deletedFacts += deleted.deletedFacts;
      result.deletedStories += deleted.deletedStories;
      result.deletedDigests += deleted.deletedDigests;
    }
  }
  return result;
}
