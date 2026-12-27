// Read-only. PAGE_RECORD_DATA step 1: what on dev reads a page's record or an
// activity's record beyond what the change will still send. SELECTs only.
//
// - Pages (draft and latest published) with a Page Record, and every
//   `context.record…` / `context.page.record…` path their expressions read.
// - Activity attributes whose source, show condition, validation or
//   datasource reads `context.record…` beyond the activity's own fields, or
//   follows a reference, and any reading `context.page.record…`.

import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { createDb, closeDb } from '../src/db/client';
import { getSolutionModel } from '../src/host';
import { pages } from '../src/db/schema';

if (!process.env.DATABASE_URL) {
  try { process.loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url))); } catch { /* PGlite */ }
}

const db = await createDb({ dataDir: process.env.PGLITE_DATA_DIR ?? '.data/fluxus' });
console.log(`database: ${process.env.DATABASE_URL ? 'DATABASE_URL (Neon)' : 'PGlite'}\n`);

const PATH = /context\.(page\.)?record((?:\.[A-Za-z_]\w*)*)/g;

/** Every context.record / context.page.record path in any string inside `v`. */
function paths(v: unknown, out = new Set<string>()): Set<string> {
  if (typeof v === 'string') {
    for (const m of v.matchAll(PATH)) out.add(m[0]);
  } else if (Array.isArray(v)) {
    v.forEach((x) => paths(x, out));
  } else if (v && typeof v === 'object') {
    Object.values(v).forEach((x) => paths(x, out));
  }
  return out;
}

// ── Pages ────────────────────────────────────────────────────────────────
const drafts = await db.select().from(pages);
const published = (await db.execute(sql`
  select distinct on (solution_id, path) solution_id, path, version, def
  from page_versions order by solution_id, path, version desc`)) as unknown as
  { rows?: { solution_id: string; path: string; version: number; def: unknown }[] } | { solution_id: string; path: string; version: number; def: unknown }[];
const pubRows = Array.isArray(published) ? published : published.rows ?? [];

console.log('═══ PAGES ═══');
const report = (label: string, solutionId: string, path: string, def: unknown) => {
  const d = def as { record?: unknown };
  const found = [...paths(def)].sort();
  if (!d.record && found.length === 0) return;
  console.log(`── [${label}] ${solutionId} · ${path}  record: ${d.record ? JSON.stringify(d.record) : '(none)'}`);
  for (const p of found) console.log(`     ${p}`);
};
for (const r of drafts) report('draft', r.solutionId, r.path, r.def);
for (const r of pubRows) report(`published v${r.version}`, r.solution_id, r.path, r.def);

// ── Activity attributes ──────────────────────────────────────────────────
console.log('\n═══ ACTIVITY ATTRIBUTES ═══');
const solutionIds = [...new Set(drafts.map((r) => r.solutionId).concat(pubRows.map((r) => r.solution_id)))];
const sols = (await db.execute(sql`select id from solutions`)) as unknown as { rows?: { id: string }[] } | { id: string }[];
for (const s of Array.isArray(sols) ? sols : sols.rows ?? []) if (!solutionIds.includes(s.id)) solutionIds.push(s.id);

let beyond = 0;
for (const solutionId of solutionIds) {
  let model;
  try { model = await getSolutionModel(db, solutionId); } catch (e) { console.log(`(skip ${solutionId}: ${(e as Error).message})`); continue; }
  // An activity's attributes are refs into the pool, which may carry the
  // expressions too; the ref's own fields win, as the engine resolves them.
  const pool = new Map((model.attributes ?? []).map((a) => [a.key, a as unknown as Record<string, unknown>]));
  for (const act of model.activities ?? []) {
    const refs = (act.attributes ?? []) as unknown as Record<string, unknown>[];
    const keyOf = (a: Record<string, unknown>) => String(a.key ?? a.attribute_ref);
    const own = new Set(refs.map(keyOf));
    for (const ref of refs) {
      const attr = { ...(pool.get(keyOf(ref)) ?? {}), ...ref, key: keyOf(ref) };
      const { source, show_condition, validation, validations, datasource, type_config } = attr as Record<string, unknown>;
      const found = paths({ source, show_condition, validation, validations, datasource, type_config });
      for (const p of found) {
        const segs = p.replace(/^context\.(page\.)?record/, '').split('.').filter(Boolean);
        const isPage = p.startsWith('context.page.record');
        let verdict: string;
        if (isPage) verdict = segs.length === 0 || (segs.length === 1 && segs[0] === 'id') ? 'page record id — fine' : 'PAGE RECORD FIELD — needs the record GET';
        else if (segs.length === 0 || (segs.length === 1 && segs[0] === 'id')) verdict = 'record id — fine';
        else if (segs.length === 1 && own.has(segs[0])) verdict = 'own field — fine';
        else { verdict = segs.length > 1 ? 'FOLLOWS / READS INTO — null on a page' : 'NOT OWN — null on a page'; beyond++; }
        console.log(`   ${solutionId} · ${act.id} (${act.record_map ?? '-'}) · ${attr.key}: ${p}  → ${verdict}`);
      }
    }
  }
}
console.log(`\n${beyond} activity-attribute reads beyond own fields.`);
await closeDb(db);
