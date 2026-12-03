import "./setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { config } from "@aihot/backend/config";
import { ANALYZE_QUEUE_EXPIRY_SECONDS, ensureQueue, getBoss, enqueue, QUEUES, stopBoss } from "@aihot/backend/jobs/queue";

after(stopBoss);

test("a failed first database connection does not poison all later queue requests", async () => {
  const original = config.databaseUrl;
  const missing = new URL(original);
  missing.pathname = "/aihot_missing_queue_recovery_test";
  config.databaseUrl = missing.toString();
  try {
    await assert.rejects(getBoss(), /does not exist/);
  } finally {
    config.databaseUrl = original;
  }
  const boss = await getBoss();
  await boss.createQueue(QUEUES.analyze, { expireInSeconds: 600 });
  const id = await enqueue(QUEUES.analyze, { articleId: "recovered" });
  assert.ok(id);
  const queue = await boss.getQueue(QUEUES.analyze);
  assert.equal(queue?.expireInSeconds, ANALYZE_QUEUE_EXPIRY_SECONDS);
  assert.equal((await boss.getJobById<{ articleId: string }>(QUEUES.analyze, id))?.data.articleId, "recovered");
  const customQueue = "test.queue-recovery-custom";
  await boss.createQueue(customQueue, { expireInSeconds: 120 });
  await ensureQueue(customQueue, { expireInSeconds: ANALYZE_QUEUE_EXPIRY_SECONDS });
  assert.equal((await boss.getQueue(customQueue))?.expireInSeconds, 120);
});
