import { closeDb, sql } from "@aihot/backend/db";
import { updateSource } from "@aihot/backend/admin/sources";
import { publishArticleTx } from "@aihot/backend/publication/publish";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { audit } from "@aihot/backend/audit";

const apply = process.argv.includes("--apply");
const actor = "operator:retire-sports-entertainment-20261018";
const reason = "按站点所有者要求移除体育娱乐板块及主题，保留后台历史记录";
const sourceTags = "(体育|娱乐|NBA|篮球|影视|文艺|足球|F1|综合体育|网球|动漫)";
const legacySources = [
  "rss-bulk-feeds-feedburner-com-ndtvsports-cricket-278cf",
  "rss-bulk-feeds2-feedburner-com-slashfilm-4ecf8",
  "rss-bulk-plink-anyfeeder-com-weixin-sports-sina-1c913",
];

try {
  const sources = await sql<{ id: string; enabled: boolean; participation_mode: string; updated_at: Date }[]>`
    SELECT id, enabled, participation_mode, updated_at FROM sources
    WHERE tags::text ~ ${sourceTags} OR id IN ${sql(legacySources)} ORDER BY id`;
  const articles = await sql<{ article_id: string; version: number }[]>`
    SELECT p.article_id, coalesce(e.version, 0)::int AS version
    FROM publications p
    LEFT JOIN editorial_overrides e ON e.article_id = p.article_id
    WHERE p.category IN ('sports', 'entertainment') AND p.visibility <> 'withdrawn'
    ORDER BY p.article_id`;
  console.log(JSON.stringify({ mode: apply ? "apply" : "preview", sources: sources.map(source => source.id), articles: articles.length }));
  if (apply) {
    for (const source of sources) {
      if (!source.enabled && source.participation_mode === "isolated") continue;
      await updateSource(source.id, {
        patch: { enabled: false, participation_mode: "isolated" },
        version: new Date(source.updated_at).toISOString(), reason,
      }, actor);
    }
    for (const article of articles) {
      await sql.begin(async tx => {
        await tx`SELECT id FROM articles WHERE id = ${article.article_id} FOR UPDATE`;
        const [current] = await tx<{ version: number }[]>`
          SELECT coalesce(e.version, 0)::int AS version
          FROM publications p LEFT JOIN editorial_overrides e ON e.article_id = p.article_id
          WHERE p.article_id = ${article.article_id}`;
        if (!current || current.version !== article.version) throw new Error(`stale visibility: ${article.article_id}`);
        await tx`
          INSERT INTO editorial_overrides (article_id, visibility, reason, version, updated_by)
          VALUES (${article.article_id}, 'withdrawn', ${reason}, 1, ${actor})
          ON CONFLICT (article_id) DO UPDATE SET visibility = 'withdrawn', reason = ${reason},
            version = editorial_overrides.version + 1, updated_by = ${actor}, updated_at = now()`;
        await publishArticleTx(tx, article.article_id);
        await audit(actor, "content.visibility", `content:${article.article_id}`, reason,
          { version: article.version }, { visibility: "withdrawn" }, { db: tx });
      });
    }
    const retiredArticles = await sql<{ article_id: string }[]>`
      SELECT article_id FROM publications WHERE category IN ('sports', 'entertainment') AND visibility = 'withdrawn'
      ORDER BY article_id`;
    await audit(actor, "site.retire-sports-entertainment", "site:categories", reason, null,
      { sourceIds: sources.map(source => source.id), withdrawnArticleIds: retiredArticles.map(article => article.article_id) });
    console.log(JSON.stringify({ retiredSources: sources.length, withdrawnArticles: articles.length }));
  }
} finally {
  await stopBoss();
  await closeDb();
}
