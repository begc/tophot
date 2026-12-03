import { parseArgs } from "node:util";
import { closeDb } from "@aihot/backend/db";
import { receiptRetention } from "@aihot/backend/providers/receipts";
import { articleRetention } from "@aihot/data-retention/articles";

const { values } = parseArgs({ options: {
  apply: { type: "boolean", default: false },
  limit: { type: "string", default: "100" },
} });
const limit = Number(values.limit);
if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new Error("limit must be an integer from 1 to 500");

try {
  const now = new Date();
  const articles = await articleRetention(now, { apply: values.apply, limit });
  const receipts = await receiptRetention(now, { apply: values.apply, limit });
  console.log(JSON.stringify({ mode: values.apply ? "apply" : "preview", now, limit, articles, receipts }, null, 2));
} finally {
  await closeDb();
}
