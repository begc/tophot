import { readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { REPO_ROOT } from "@aihot/backend/config";
import { closeDb, sql } from "@aihot/backend/db";
import { assertSupportedConfig } from "@aihot/backend/sources/config-keys";

interface Source {
  id: string;
  name: string;
  kind: "rss" | "web_list" | "json_list";
  config: Record<string, unknown> & { _aihot?: Record<string, unknown> };
  tier?: string;
  owner_entity_id?: string | null;
  participation_mode?: string;
  interval_minutes: number;
  tags?: string[];
  site_fulltext?: boolean;
  syndicate_fulltext?: boolean;
  enabled?: boolean;
}

const { values } = parseArgs({ options: {
  apply: { type: "boolean", default: false },
  add: { type: "string", default: "" },
} });
const { sources } = JSON.parse(readFileSync(path.join(REPO_ROOT, "industry/sources.json"), "utf8")) as { sources: Source[] };
const additions = new Set(values.add!.split(",").filter(Boolean));
const policies = sources.filter(source => source.config._aihot?.pinnedInterval !== undefined);
const address = (source: Pick<Source, "kind" | "config">) => source.config[source.kind === "rss" ? "feedUrl" : "url"];
for (const source of policies) {
  assertSupportedConfig(source.kind, source.config);
  if (typeof address(source) !== "string" || !Number.isInteger(source.interval_minutes) || source.interval_minutes <= 0
    || source.config._aihot?.pinnedInterval !== source.interval_minutes) throw new Error(`invalid policy: ${source.id}`);
}
for (const id of additions) if (!policies.some(source => source.id === id)) throw new Error(`unknown policy: ${id}`);

try {
  const summary = await sql.begin(async tx => {
    await tx`SET LOCAL lock_timeout = '5s'`;
    const existing = await tx<{ id: string; kind: Source["kind"]; config: Source["config"]; interval_minutes: number; enabled: boolean }[]>`
      SELECT id, kind, config, interval_minutes, enabled FROM sources
      WHERE id IN ${sql(policies.map(source => source.id))}
        OR coalesce(config->>'feedUrl', config->>'url') IN ${sql(policies.filter(source => additions.has(source.id)).map(source => String(address(source))))}
      FOR UPDATE`;
    const byId = new Map(existing.map(source => [source.id, source]));
    const report = { mode: values.apply ? "apply" : "preview", policies: policies.length, added: [] as string[], updated: [] as string[],
      unchanged: [] as string[], missing: [] as string[], conflicts: [] as { id: string; reason: string }[] };
    for (const source of policies) {
      const current = byId.get(source.id);
      if (!current) {
        if (!additions.has(source.id)) { report.missing.push(source.id); continue; }
        if (existing.some(row => row.kind === source.kind && address(row) === address(source))) {
          report.conflicts.push({ id: source.id, reason: "source address already exists under another id" });
          continue;
        }
        if (values.apply) {
          const tier = source.tier ?? "T2";
          await tx`
            INSERT INTO sources (id, name, kind, config, tier, first_party, owner_entity_id, participation_mode,
              interval_minutes, tags, site_fulltext, syndicate_fulltext, enabled, next_fetch_at)
            VALUES (${source.id}, ${source.name}, ${source.kind}, ${sql.json(source.config as never)}, ${tier}, ${tier === "T1"},
              ${source.owner_entity_id ?? null}, ${source.participation_mode ?? "editorial"}, ${source.interval_minutes},
              ${source.tags ?? []}, ${source.site_fulltext ?? false}, ${source.syndicate_fulltext ?? false}, ${source.enabled ?? true}, now())`;
        }
        report.added.push(source.id);
        continue;
      }
      if (current.kind !== source.kind || address(current) !== address(source)) {
        report.conflicts.push({ id: source.id, reason: "source kind or address was edited" });
        continue;
      }
      const metadata = current.config._aihot;
      if (metadata !== undefined && (metadata === null || typeof metadata !== "object" || Array.isArray(metadata))) {
        report.conflicts.push({ id: source.id, reason: "existing metadata is not an object" });
        continue;
      }
      if (metadata && Object.hasOwn(metadata, "pinnedInterval")) {
        if (Number(metadata.pinnedInterval) !== source.interval_minutes || current.interval_minutes !== source.interval_minutes) {
          report.conflicts.push({ id: source.id, reason: "existing fixed interval differs" });
        } else report.unchanged.push(source.id);
        continue;
      }
      if (values.apply) await tx`
        UPDATE sources SET interval_minutes = ${source.interval_minutes},
          config = jsonb_set(config, '{_aihot}', ${sql.json({ ...metadata, pinnedInterval: source.interval_minutes } as never)}, true),
          updated_at = now() WHERE id = ${source.id}`;
      report.updated.push(source.id);
    }
    if (values.apply) {
      const after = await tx<{ id: string; enabled: boolean }[]>`SELECT id, enabled FROM sources WHERE id IN ${sql(existing.map(source => source.id))}`;
      for (const row of after) if (row.enabled !== byId.get(row.id)?.enabled) throw new Error(`enabled state changed: ${row.id}`);
    }
    return report;
  });
  console.log(JSON.stringify({ ...summary, updated: summary.updated.length, unchanged: summary.unchanged.length }, null, 2));
} finally {
  await closeDb();
}
