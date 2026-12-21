// Activity history entries get an id (FILES_AND_AUTOMATION_ENTRIES Part 1).
// Migration 0026 gives every stored entry without one a uuid, keeping order,
// leaving an entry that has one alone, and an empty history []. Re-run here
// over rows written without ids, since a fresh database has none to fill.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { createDb, type Db } from '../src/db/client';
import { ensureOperation, ensureSolution } from '../src/host';
import { records } from '../src/db/schema';
import type { ActivityHistoryEntry } from '@fluxus/engine';

const SOL = 'test/entry-ids';
const OP = 'test/entry-ids';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const migration = readFileSync(fileURLToPath(new URL('../migrations/0026_entry_ids.sql', import.meta.url)), 'utf8');

let db: Db;

const old = (activityId: string) => ({ activityId, activityName: activityId, capturedAttributes: {}, timestamp: '2026-12-01T00:00:00Z' });

async function history(id: string) {
  const [r] = await db.select().from(records).where(and(eq(records.operationId, OP), eq(records.id, id)));
  return r.activityHistory as ActivityHistoryEntry[];
}

beforeAll(async () => {
  db = await createDb(); // in-memory PGlite, migrations applied
  await ensureSolution(db, SOL, 'Entry ids');
  await ensureOperation(db, OP, SOL, 'Entry ids');
  await db.insert(records).values([
    { operationId: OP, id: 'r-old', typeRef: 'rt_x', customFields: {}, activityHistory: [old('a'), old('b'), old('c')] as never },
    { operationId: OP, id: 'r-mixed', typeRef: 'rt_x', customFields: {}, activityHistory: [{ id: 'kept', ...old('a') }, old('b')] as never },
    { operationId: OP, id: 'r-empty', typeRef: 'rt_x', customFields: {}, activityHistory: [] },
  ]);
  await db.execute(sql.raw(migration));
});

describe('migration 0026', () => {
  it('gives every entry without an id a uuid, in the same order', async () => {
    const entries = await history('r-old');
    expect(entries.map((e) => e.activityId)).toEqual(['a', 'b', 'c']);
    for (const e of entries) expect(e.id).toMatch(UUID);
    expect(new Set(entries.map((e) => e.id)).size).toBe(3);
    expect(entries[0]).toMatchObject(old('a'));
  });

  it('leaves an id already there alone', async () => {
    const entries = await history('r-mixed');
    expect(entries[0].id).toBe('kept');
    expect(entries[1].id).toMatch(UUID);
  });

  it('keeps an empty history empty', async () => {
    expect(await history('r-empty')).toEqual([]);
  });
});
