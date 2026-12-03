import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { buildApp } from "../apps/api/src/app.ts";

const app = await buildApp();
const suffix = tag();
after(async () => {
  await app.close();
  await closeDb();
});

test("anonymous progress counts recent editorial work through grouping and exposes only totals", async () => {
  const now = new Date();
  const recent = new Date(now.getTime() - 3600_000);
  const old = new Date(now.getTime() - 48 * 3600_000);
  const sources = { editorial: `progress-editorial-${suffix}`, hot_signal: `progress-hot-${suffix}`, isolated: `progress-private-${suffix}` };
  for (const [mode, id] of Object.entries(sources)) {
    await sql`INSERT INTO sources (id, name, kind, participation_mode, config)
              VALUES (${id}, 'Private source name', 'rss', ${mode}, ${sql.json({ apiKey: 'private-api-key' })})`;
  }
  let sequence = 0;
  const article = async (opts: { state: string; group?: string; relevance?: string; revision?: number; published?: Date | null; discovered?: Date; mode?: keyof typeof sources }) => {
    const id = `progress-${suffix}-${sequence++}`;
    await sql`INSERT INTO articles (id, source_id, identity_key, url, title, discovered_at, timeline_at, published_at, processing_state, grouping_status, revision)
      VALUES (${id}, ${sources[opts.mode ?? "editorial"]}, ${id}, ${`https://example.com/${id}`}, 'Private pending title',
              ${opts.discovered ?? recent}, ${recent}, ${opts.published === undefined ? recent : opts.published},
              ${opts.state}, ${opts.group ?? "pending"}, ${opts.revision ?? 1})`;
    if (opts.relevance) await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance)
                                VALUES (${id}, ${opts.revision ?? 1}, 'rule', ${opts.relevance})`;
    return id;
  };
  await article({ state: "new" });
  await article({ state: "failed" });
  await article({ state: "new", published: null });
  await article({ state: "analyzed", relevance: "pass" });
  await article({ state: "analyzed", group: "failed", relevance: "pass" });
  await article({ state: "analyzed", group: "complete", relevance: "pass" });
  await article({ state: "analyzed", relevance: "block" });
  await article({ state: "skipped" });
  await article({ state: "blocked" });
  const superseded = await article({ state: "analyzed", relevance: "pass" });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance) VALUES (${superseded}, 1, 'rule', 'block')`;
  const staleRevision = await article({ state: "analyzed", relevance: "pass" });
  await sql`UPDATE articles SET revision = 2 WHERE id = ${staleRevision}`;
  await article({ state: "new", published: recent, discovered: old });
  await article({ state: "new", published: old });
  await article({ state: "new", published: null, discovered: old });
  await article({ state: "new", mode: "hot_signal" });
  await article({ state: "new", mode: "isolated" });

  const response = await app.inject({ method: "GET", url: "/api/site/processing-progress" });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { total: 12, processed: 6, pending: 6 });
  assert.match(String(response.headers["cache-control"]), /public, max-age=30/);
  assert.ok(!response.body.includes("private") && !response.body.includes("progress-"));
  const conditional = await app.inject({ method: "GET", url: "/api/site/processing-progress", headers: { "if-none-match": String(response.headers.etag) } });
  assert.equal(conditional.statusCode, 304);
  assert.equal(conditional.body, "");
});
