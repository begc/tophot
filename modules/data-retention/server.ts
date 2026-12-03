import { sql, type Db } from "@aihot/backend/db";
import { defineServerModule } from "@aihot/backend/modules";
import { receiptRetention } from "@aihot/backend/providers/receipts";
import { retainHeatSnapshots } from "@aihot/backend/events/retention";
import { articleRetention } from "./articles.ts";

export async function retiredMaterial(identityKey: string, db: Db): Promise<string | null> {
  const [retired] = await db<{ article_id: string }[]>`SELECT article_id, retired_at FROM data_retention_identities WHERE identity_key = ${identityKey}`;
  return retired?.article_id ?? null;
}

async function retainData(now: Date): Promise<Record<string, unknown>> {
  const started = Date.now();
  let deletedArticles = 0;
  let deletedFacts = 0;
  let deletedStories = 0;
  let deletedDigests = 0;
  let remaining = 0;
  for (let batch = 0; batch < 20 && Date.now() - started < 120_000; batch += 1) {
    const result = await articleRetention(now, { apply: true, limit: 500 });
    deletedArticles += result.deletedArticles;
    deletedFacts += result.deletedFacts;
    deletedStories += result.deletedStories;
    deletedDigests += result.deletedDigests;
    remaining = Math.max(0, result.candidates - result.deletedArticles);
    if (!remaining || !result.deletedArticles) break;
  }
  const receipts = await receiptRetention(now, { apply: true, limit: 1000 });
  const deletedHeatSnapshots = await retainHeatSnapshots(now);
  const fetchRuns = await sql`DELETE FROM fetch_runs WHERE id IN (
    SELECT id FROM fetch_runs WHERE finished_at IS NOT NULL AND status <> 'running'
      AND started_at < ${new Date(now.getTime() - 30 * 86400_000)}
      AND (status <> 'failed' OR started_at < ${new Date(now.getTime() - 90 * 86400_000)})
    ORDER BY id LIMIT 5000
  )`;
  return { deletedArticles, deletedFacts, deletedStories, deletedDigests, remainingArticles: remaining,
    archivedReceipts: receipts.archived, deletedReceiptAttempts: receipts.deletedAttempts,
    remainingReceiptResponses: Math.max(0, receipts.archiveCandidates - receipts.archived),
    remainingReceiptAttempts: Math.max(0, receipts.attemptCandidates - receipts.deletedAttempts),
    deletedFetchRuns: fetchRuns.count, deletedHeatSnapshots };
}

export default defineServerModule({
  name: "data-retention",
  retiredMaterial,
  schedules: [{ name: "data-retention.database", cron: "15 * * * *", missed: "once", run: () => retainData(new Date()) }],
});
