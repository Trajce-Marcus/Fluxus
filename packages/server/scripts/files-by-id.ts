// Files held by id — a one-off script (FILES_AND_AUTOMATION_ENTRIES 3.7). Run
// it on dev once, after migrations 0026–0027 and with the code that holds
// files by id live: until it has run, stored files are still the old by-value
// descriptors, which nothing gives details to or checks downloads against.
//
//   npx tsx scripts/files-by-id.ts            # prints what it would do; writes nothing
//   npx tsx scripts/files-by-id.ts --apply    # writes it, in one transaction
//
// 1. Walk every record's fields and activity history. For each object carrying
//    a `storage_key`: find its `attachments` row by storage key, or make one
//    from the object; fill whichever of `name`, `thumb_key`, `operation_id`
//    (the record's) and `added_by` it lacks — the author of the first entry
//    holding it, "unknown" for an entry with none or for a value found only in
//    a field; set `committed`; replace the object with `{ id }`. The same file
//    in two places gets one row.
// 2. Delete every row nothing holds, whatever its status — pending orphans and
//    rows whose record was deleted. Their files stay in storage.
// 3. Report: rows made, rows filled, values replaced, rows deleted, rows still
//    missing a value (must be none).
//
// A value already stored as `{ id }` is left as it is and keeps its row. A
// second run finds nothing to replace. Migrations are not applied: the script
// reads the database as it stands, and refuses to run before 0027. Run on dev
// 2026-12-21; 0028 has since made name/added_by/operation_id required.

import { fileURLToPath, pathToFileURL } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import type { ActivityHistoryEntry } from '@fluxus/engine';
import { createDb, closeDb, type DbOrTx } from '../src/db/client';
import { attachments, records } from '../src/db/schema';
import { isStoredFile } from '../src/files';

type Bag = Record<string, unknown>;
type Row = typeof attachments.$inferSelect;
const isBag = (v: unknown): v is Bag => v !== null && typeof v === 'object' && !Array.isArray(v);

/** What the plan does to one attachment. */
interface RowPlan {
  /** The row, when one exists; null for a row the plan makes. */
  existing: Row | null;
  storageKey: string;
  /** Values for a row the plan makes, or for the columns an existing row lacks. */
  fill: { name: string | null; thumbKey: string | null; operationId: string; addedBy: string };
  /** The made row's other columns, from the first object found. */
  from: Bag;
  /** Its id: the existing row's, or one made now. */
  id: string;
}

export interface Plan {
  rows: Map<string, RowPlan>; // by storage key
  records: { operationId: string; id: string; customFields: Bag; activityHistory: ActivityHistoryEntry[] }[];
  valuesReplaced: number;
  /** Rows nothing holds, to be deleted. */
  unheld: Row[];
}

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export async function planFilesById(db: DbOrTx): Promise<Plan> {
  const stored = await db.select().from(attachments);
  const byKey = new Map(stored.map((r) => [r.storageKey, r]));
  const byId = new Map(stored.map((r) => [r.id, r]));
  const rows = new Map<string, RowPlan>();
  const held = new Set<string>();
  let valuesReplaced = 0;

  const rowFor = (bag: Bag, operationId: string, addedBy: string): string => {
    const key = bag.storage_key as string;
    let plan = rows.get(key);
    if (!plan) {
      const existing = byKey.get(key) ?? null;
      plan = {
        existing,
        storageKey: key,
        fill: { name: str(bag.name), thumbKey: str(bag.thumb_key), operationId, addedBy },
        from: bag,
        id: existing?.id ?? crypto.randomUUID(),
      };
      rows.set(key, plan);
    }
    held.add(plan.id);
    valuesReplaced++;
    return plan.id;
  };

  const walk = (v: unknown, operationId: string, addedBy: string): { value: unknown; changed: boolean } => {
    if (Array.isArray(v)) {
      let changed = false;
      const out = v.map((item) => {
        const r = walk(item, operationId, addedBy);
        changed ||= r.changed;
        return r.value;
      });
      return { value: out, changed };
    }
    if (!isBag(v)) return { value: v, changed: false };
    if (typeof v.storage_key === 'string') return { value: { id: rowFor(v, operationId, addedBy) }, changed: true };
    if (isStoredFile(v)) {
      held.add(v.id);
      return { value: v, changed: false };
    }
    let changed = false;
    const out: Bag = {};
    for (const [k, x] of Object.entries(v)) {
      const r = walk(x, operationId, addedBy);
      changed ||= r.changed;
      out[k] = r.value;
    }
    return { value: out, changed };
  };

  const changedRecords: Plan['records'] = [];
  const all = await db.select().from(records);
  // Entries first, in order, so a file's row is credited to the first entry
  // holding it; a value found only in a field is "unknown".
  for (const r of all) {
    let changed = false;
    const history = (r.activityHistory ?? []).map((entry) => {
      const w = walk(entry.capturedAttributes, r.operationId, entry.author ?? 'unknown');
      changed ||= w.changed;
      return w.changed ? { ...entry, capturedAttributes: w.value as Bag } : entry;
    });
    (r as { activityHistory: ActivityHistoryEntry[] }).activityHistory = history;
    if (changed) changedRecords.push({ operationId: r.operationId, id: r.id, customFields: r.customFields, activityHistory: history });
  }
  for (const r of all) {
    const w = walk(r.customFields, r.operationId, 'unknown');
    if (!w.changed) continue;
    const existing = changedRecords.find((c) => c.operationId === r.operationId && c.id === r.id);
    if (existing) existing.customFields = w.value as Bag;
    else changedRecords.push({ operationId: r.operationId, id: r.id, customFields: w.value as Bag, activityHistory: r.activityHistory });
  }

  const unheld = stored.filter((r) => !held.has(r.id));
  // A `{ id }` naming no row is reported, not invented.
  for (const id of held) if (!byId.has(id) && ![...rows.values()].some((p) => p.id === id)) console.warn(`  a stored file names no row: ${id}`);
  return { rows, records: changedRecords, valuesReplaced, unheld };
}

export async function applyFilesById(db: DbOrTx, plan: Plan): Promise<void> {
  for (const p of plan.rows.values()) {
    if (p.existing) {
      const e = p.existing;
      await db.update(attachments).set({
        name: e.name ?? p.fill.name,
        thumbKey: e.thumbKey ?? p.fill.thumbKey,
        operationId: e.operationId ?? p.fill.operationId,
        addedBy: e.addedBy ?? p.fill.addedBy,
        status: 'committed',
      }).where(eq(attachments.id, e.id));
    } else {
      const f = p.from;
      // Name is required since 0028; the report's "still missing" says which.
      if (p.fill.name === null) throw new Error(`No name for ${p.storageKey} — nothing written`);
      await db.insert(attachments).values({
        id: p.id,
        storageKey: p.storageKey,
        name: p.fill.name,
        thumbKey: p.fill.thumbKey,
        operationId: p.fill.operationId,
        addedBy: p.fill.addedBy,
        size: num(f.size) ?? 0,
        mime: str(f.mime) ?? 'application/octet-stream',
        hash: str(f.hash),
        width: num(f.width),
        height: num(f.height),
        lat: num(f.lat),
        lng: num(f.lng),
        takenAt: str(f.taken_at) && !Number.isNaN(Date.parse(f.taken_at as string)) ? new Date(f.taken_at as string) : null,
        status: 'committed',
      });
    }
  }
  for (const r of plan.records) {
    await db.update(records)
      .set({ customFields: r.customFields, activityHistory: r.activityHistory })
      .where(sql`${records.operationId} = ${r.operationId} AND ${records.id} = ${r.id}`);
  }
  for (const r of plan.unheld) await db.delete(attachments).where(eq(attachments.id, r.id));
}

function report(plan: Plan): void {
  const made = [...plan.rows.values()].filter((p) => !p.existing);
  const filled = [...plan.rows.values()].filter((p) => p.existing && (
    p.existing.name === null || p.existing.operationId === null || p.existing.addedBy === null
    || (p.existing.thumbKey === null && p.fill.thumbKey !== null)));
  const missing = [...plan.rows.values()].filter((p) => {
    const e = p.existing;
    return (e?.name ?? p.fill.name) === null || (e?.operationId ?? p.fill.operationId) === null || (e?.addedBy ?? p.fill.addedBy) === null;
  });
  console.log(`rows made:          ${made.length}`);
  console.log(`rows filled:        ${filled.length}`);
  console.log(`values replaced:    ${plan.valuesReplaced}  (on ${plan.records.length} records)`);
  console.log(`rows deleted:       ${plan.unheld.length}  (${plan.unheld.filter((r) => r.status === 'pending').length} pending, ${plan.unheld.filter((r) => r.status !== 'pending').length} committed; their files stay in storage)`);
  console.log(`rows still missing: ${missing.length}${missing.length > 0 ? ' — ' + missing.map((p) => p.storageKey).join(', ') : ''}`);
}

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    try { process.loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url))); } catch { /* PGlite */ }
  }
  const apply = process.argv.includes('--apply');
  const db = await createDb({ dataDir: process.env.PGLITE_DATA_DIR ?? '.data/fluxus', applyMigrations: false });
  console.log(`database: ${process.env.DATABASE_URL ? 'DATABASE_URL' : 'PGlite'} — ${apply ? 'WRITING' : 'dry run, nothing is written'}`);
  const has0027 = await db.execute(sql`SELECT 1 FROM information_schema.columns WHERE table_name = 'attachments' AND column_name = 'operation_id'`);
  if ((has0027 as unknown as { rows: unknown[] }).rows.length === 0) {
    console.error('Migration 0027 has not been applied to this database — start the server once (it applies migrations on connect), then run this again.');
    await closeDb(db);
    process.exit(1);
  }
  const plan = await planFilesById(db);
  report(plan);
  if (!apply) {
    console.log('\nNothing written. Run again with --apply to write it.');
  } else {
    await db.transaction(async (tx) => applyFilesById(tx, plan));
    console.log('\nWritten.');
  }
  await closeDb(db);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
