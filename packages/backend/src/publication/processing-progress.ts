import type { ProcessingProgress } from "@aihot/contracts/site";
import { sql } from "../db.ts";
import { cached } from "../lib/cache.ts";

const progress = cached(async (): Promise<ProcessingProgress> => {
  const since = new Date(Date.now() - 24 * 3600_000);
  const [row] = await sql<{ total: number; pending: number }[]>`
    SELECT count(*)::int AS total,
           count(*) FILTER (WHERE a.processing_state IN ('new', 'failed')
             OR (a.processing_state = 'analyzed' AND a.grouping_status <> 'complete'
                 AND (SELECT an.relevance FROM analyses an
                      WHERE an.article_id = a.id AND an.input_revision = a.revision
                      ORDER BY an.id DESC LIMIT 1) = 'pass'))::int AS pending
    FROM articles a JOIN sources s ON s.id = a.source_id
    WHERE s.participation_mode = 'editorial'
      AND coalesce(a.published_at, a.discovered_at) >= ${since}`;
  const { total, pending } = row!;
  return { total, processed: total - pending, pending };
}, { freshMs: 30_000, maxStaleMs: 60_000 });

export function loadProcessingProgress(): Promise<ProcessingProgress> {
  return progress.get();
}
