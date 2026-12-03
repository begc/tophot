import { sql, type Tx } from "../db.ts";
import { publishArticleTx } from "../publication/publish.ts";

export const PROCESSING_WINDOW_MS = 24 * 3600_000;
export const EXPIRED_GROUPING_REASON = "stale: 超过 24 小时，结束自动去重确认";
export class StaleGroupingError extends Error {}

export function isOutsideProcessingWindow(article: { published_at: Date | null; discovered_at: Date }, now = Date.now()): boolean {
  return (article.published_at ?? article.discovered_at).getTime() < now - PROCESSING_WINDOW_MS;
}

export async function expireGroupingTx(tx: Tx, articleId: string, revision: number): Promise<boolean> {
  const rows = await tx`
    UPDATE articles a SET grouping_status = 'complete', grouped_at = now(), grouping_error = NULL,
      grouping_receipt_id = NULL, selection_adds_value = false, selection_value_reason = ${EXPIRED_GROUPING_REASON},
      processing_state = CASE WHEN processing_state = 'new' THEN 'skipped' ELSE processing_state END,
      processing_queued_at = NULL, processing_retry_at = NULL
    WHERE a.id = ${articleId} AND a.revision = ${revision} AND a.grouping_status <> 'complete'
      AND coalesce(a.published_at, a.discovered_at) < now() - interval '24 hours'
      AND NOT EXISTS (SELECT 1 FROM publications p WHERE p.article_id = a.id AND p.selected)
      AND NOT EXISTS (SELECT 1 FROM grouping_overrides o WHERE o.article_id = a.id)
      AND NOT EXISTS (SELECT 1 FROM fact_articles fa WHERE fa.article_id = a.id AND fa.manual)
      AND NOT EXISTS (SELECT 1 FROM editorial_overrides o WHERE o.article_id = a.id AND o.fields->>'selected' = 'true')
    RETURNING a.id`;
  if (!rows.length) return false;
  await publishArticleTx(tx, articleId);
  return true;
}

export async function expireStaleGrouping(): Promise<{ dropped: number }> {
  return sql.begin(async tx => {
    const rows = await tx<{ id: string; revision: number }[]>`
      SELECT a.id, a.revision FROM articles a
      WHERE a.grouping_status <> 'complete'
        AND coalesce(a.published_at, a.discovered_at) < now() - interval '24 hours'
        AND ((a.processing_state = 'analyzed' AND EXISTS (SELECT 1 FROM analyses an
          WHERE an.article_id = a.id AND an.input_revision = a.revision AND an.relevance = 'pass'))
          OR EXISTS (SELECT 1 FROM publications p WHERE p.article_id = a.id AND p.selection_candidate AND p.eligible))
        AND NOT EXISTS (SELECT 1 FROM publications p WHERE p.article_id = a.id AND p.selected)
        AND NOT EXISTS (SELECT 1 FROM grouping_overrides o WHERE o.article_id = a.id)
        AND NOT EXISTS (SELECT 1 FROM fact_articles fa WHERE fa.article_id = a.id AND fa.manual)
        AND NOT EXISTS (SELECT 1 FROM editorial_overrides o WHERE o.article_id = a.id AND o.fields->>'selected' = 'true')
        AND NOT EXISTS (SELECT 1 FROM pgboss.job j WHERE j.data->>'articleId' = a.id
          AND j.state IN ('created', 'retry', 'active') AND
          ((j.name = 'events.group' AND (j.state = 'active' OR j.data->>'manual' = 'true' OR j.singleton_key LIKE 'manual:group:%'))
            OR (j.name = 'content.analyze' AND j.data->>'attemptTag' IS NOT NULL)))
      ORDER BY coalesce(a.published_at, a.discovered_at), a.id LIMIT 200 FOR UPDATE OF a SKIP LOCKED`;
    let dropped = 0;
    for (const row of rows) if (await expireGroupingTx(tx, row.id, row.revision)) dropped += 1;
    return { dropped };
  });
}
