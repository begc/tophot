import { sql, type Tx } from "../db.ts";

export async function retainHeatSnapshots(now = new Date(), limit = 5000): Promise<number> {
  if (!Number.isFinite(now.getTime())) throw new Error("heat retention requires a valid date");
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 5000) throw new Error("heat retention limit must be an integer from 1 to 5000");
  const before = new Date(now.getTime() - 30 * 86400_000);
  const removed = await sql`WITH expired AS (
    SELECT story_id, hour FROM story_heat_hourly WHERE hour < ${before}
    ORDER BY hour, story_id LIMIT ${limit} FOR UPDATE SKIP LOCKED
  ) DELETE FROM story_heat_hourly snapshot USING expired
    WHERE snapshot.story_id = expired.story_id AND snapshot.hour = expired.hour`;
  return removed.count;
}

export async function retireArticleEvents(db: Tx, articleId: string) {
  const linked = await db<{ fact_id: number; story_id: number | null }[]>`
    SELECT fa.fact_id, f.story_id FROM fact_articles fa JOIN facts f ON f.id = fa.fact_id WHERE fa.article_id = ${articleId}`;
  const signaled = await db<{ story_id: number }[]>`SELECT story_id FROM story_signals WHERE article_id = ${articleId}`;
  const storyIds = [...new Set([...linked, ...signaled].map(row => row.story_id).filter((id): id is number => id !== null))].sort((left, right) => left - right);
  if (storyIds.length) await db`SELECT id FROM stories WHERE id = ANY(${storyIds}::bigint[]) ORDER BY id FOR UPDATE`;
  const factIds = [...new Set(linked.map(row => row.fact_id))].sort((left, right) => left - right);
  if (factIds.length) await db`SELECT id FROM facts WHERE id = ANY(${factIds}::bigint[]) ORDER BY id FOR UPDATE`;
  const [manual] = await db`SELECT 1 FROM fact_articles fa JOIN facts f ON f.id = fa.fact_id
    LEFT JOIN stories st ON st.id = f.story_id WHERE fa.article_id = ${articleId} AND (fa.manual OR f.manual OR st.origin = 'manual')
    UNION ALL SELECT 1 FROM story_signals ss JOIN stories st ON st.id = ss.story_id
      WHERE ss.article_id = ${articleId} AND st.origin = 'manual' LIMIT 1`;
  if (manual) return null;
  const [currentDigest] = await db`SELECT 1 FROM story_digests d WHERE ${articleId} = ANY(d.article_ids)
    AND NOT EXISTS (SELECT 1 FROM story_digests newer WHERE newer.story_id = d.story_id AND newer.version > d.version) LIMIT 1`;
  if (currentDigest) return null;
  const digests = await db`DELETE FROM story_digests d WHERE ${articleId} = ANY(d.article_ids)
    AND EXISTS (SELECT 1 FROM story_digests newer WHERE newer.story_id = d.story_id AND newer.version > d.version)`;
  await db`DELETE FROM fact_articles WHERE article_id = ${articleId} AND NOT manual`;
  await db`DELETE FROM story_signals WHERE article_id = ${articleId}`;
  const facts = factIds.length ? await db<{ id: number }[]>`DELETE FROM facts f WHERE f.id = ANY(${factIds}::bigint[]) AND NOT f.manual
    AND NOT EXISTS (SELECT 1 FROM fact_articles fa WHERE fa.fact_id = f.id)
    AND NOT EXISTS (SELECT 1 FROM publications p WHERE p.fact_id = f.id AND p.article_id <> ${articleId})
    AND NOT EXISTS (SELECT 1 FROM reports r WHERE jsonb_path_exists(r.content, 'strict $.** ? (@ == $id)', jsonb_build_object('id', f.public_id)))
    AND NOT EXISTS (SELECT 1 FROM report_revisions r WHERE jsonb_path_exists(r.content, 'strict $.** ? (@ == $id)', jsonb_build_object('id', f.public_id)))
    RETURNING id` : [];
  if (facts.length) await db`DELETE FROM embeddings WHERE kind = 'fact' AND ref_id = ANY(${facts.map(row => String(row.id))})`;
  const stories = storyIds.length ? await db<{ id: number }[]>`DELETE FROM stories st WHERE st.id = ANY(${storyIds}::bigint[]) AND st.origin <> 'manual'
    AND NOT EXISTS (SELECT 1 FROM facts f WHERE f.story_id = st.id)
    AND NOT EXISTS (SELECT 1 FROM story_signals ss WHERE ss.story_id = st.id)
    AND NOT EXISTS (SELECT 1 FROM publications p WHERE p.story_id = st.id AND p.article_id <> ${articleId})
    AND NOT EXISTS (SELECT 1 FROM story_digests d WHERE d.story_id = st.id)
    AND NOT EXISTS (SELECT 1 FROM story_aliases alias WHERE alias.story_id = st.id)
    AND NOT EXISTS (SELECT 1 FROM stories merged WHERE merged.merged_into = st.id)
    AND NOT EXISTS (SELECT 1 FROM reports r WHERE jsonb_path_exists(r.content, 'strict $.** ? (@ == $id)', jsonb_build_object('id', st.public_id::text)))
    AND NOT EXISTS (SELECT 1 FROM report_revisions r WHERE jsonb_path_exists(r.content, 'strict $.** ? (@ == $id)', jsonb_build_object('id', st.public_id::text)))
    RETURNING id` : [];
  if (stories.length) await db`DELETE FROM embeddings WHERE kind = 'story' AND ref_id = ANY(${stories.map(row => String(row.id))})`;
  return { deletedFacts: facts.length, deletedStories: stories.length, deletedDigests: digests.count };
}
