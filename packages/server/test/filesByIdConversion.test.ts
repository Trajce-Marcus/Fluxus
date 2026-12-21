// The one-off conversion of stored files to `{ id }` (FILES_AND_AUTOMATION_ENTRIES
// 3.7, scripts/files-by-id.ts), over rows written the old by-value way.

import { beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { createDb, type Db } from '../src/db/client';
import { ensureOperation, ensureSolution, insertPendingAttachment } from '../src/host';
import { attachments, records } from '../src/db/schema';
import { applyFilesById, planFilesById } from '../scripts/files-by-id';
import type { ActivityHistoryEntry } from '@fluxus/engine';

const OP = 'test/files-conversion';
let db: Db;

const photo = (key: string) => ({ storage_key: key, name: `${key}.jpg`, mime: 'image/jpeg', size: 100, hash: `h-${key}`, width: 8, height: 6, thumb_key: `${key}-thumb`, taken_at: '2026-01-02T03:04:05.000Z' });
const entry = (author: string | undefined, captured: Record<string, unknown>): ActivityHistoryEntry =>
  ({ id: crypto.randomUUID(), activityId: 'act_x', activityName: 'X', ...(author ? { author } : {}), capturedAttributes: captured, timestamp: '2026-01-01T00:00:00Z' });

async function record(id: string) {
  const [r] = await db.select().from(records).where(and(eq(records.operationId, OP), eq(records.id, id)));
  return r as { customFields: Record<string, unknown>; activityHistory: ActivityHistoryEntry[] };
}
const byKey = async (key: string) => (await db.select().from(attachments).where(eq(attachments.storageKey, key)))[0];

let keptId: string;
let alreadyId: string;

beforeAll(async () => {
  db = await createDb();
  await ensureSolution(db, OP, 'Conversion');
  await ensureOperation(db, OP, OP, 'Conversion');
  // The data the script converts is from before 0028, when a row could lack a
  // name, an operation and an author — so this database goes back to that.
  await db.execute(sql`ALTER TABLE attachments ALTER COLUMN name DROP NOT NULL, ALTER COLUMN added_by DROP NOT NULL, ALTER COLUMN operation_id DROP NOT NULL`);
  const oldRow = async (storageKey: string, size: number, mime: string) => {
    const result = await db.execute(sql`INSERT INTO attachments (storage_key, size, mime) VALUES (${storageKey}, ${size}, ${mime}) RETURNING id`);
    return (result as unknown as { rows: { id: string }[] }).rows[0].id;
  };
  // A row from before Part 2 (no name, no operation, no author), whose file is
  // on a record; and a row presigned since, already held by { id }.
  await oldRow('recorded', 100, 'image/jpeg');
  alreadyId = await insertPendingAttachment(db, { storageKey: 'already', name: 'already.pdf', operationId: OP, addedBy: 'u1', size: 5, mime: 'application/pdf' });
  // Orphans: a pending upload nothing holds, and a committed row whose record was deleted.
  await oldRow('orphan-pending', 1, 'x');
  keptId = await oldRow('orphan-committed', 1, 'x');
  await db.update(attachments).set({ status: 'committed' }).where(eq(attachments.id, keptId));

  await db.insert(records).values([
    {
      operationId: OP, id: 'r1', typeRef: 'rt_x',
      // The same file on the field and in two entries; a list of photos in a composite cell.
      customFields: { report: photo('recorded'), only_field: photo('field-only') },
      activityHistory: [
        entry('alice', { report: photo('recorded') }),
        entry(undefined, { check: { cell: [photo('unrecorded'), photo('recorded')] } }),
        entry('carol', { doc: { id: alreadyId } }),
      ] as never,
    },
    { operationId: OP, id: 'r2', typeRef: 'rt_x', customFields: { note: 'nothing here' }, activityHistory: [] },
  ]);

  const plan = await planFilesById(db);
  await db.transaction(async (tx) => applyFilesById(tx, plan));
});

describe('converting stored files to { id } (3.7)', () => {
  it('fills an existing row, credits the first entry holding it, and replaces every copy with its id', async () => {
    const row = await byKey('recorded');
    expect(row).toMatchObject({ name: 'recorded.jpg', thumbKey: 'recorded-thumb', operationId: OP, addedBy: 'alice', status: 'committed' });
    const r1 = await record('r1');
    expect(r1.customFields.report).toEqual({ id: row.id });
    expect(r1.activityHistory[0].capturedAttributes.report).toEqual({ id: row.id });
    expect((r1.activityHistory[1].capturedAttributes.check as { cell: unknown[] }).cell[1]).toEqual({ id: row.id });
  });

  it('makes a row from the object when none exists — "unknown" for an entry with no author', async () => {
    const row = await byKey('unrecorded');
    expect(row).toMatchObject({ name: 'unrecorded.jpg', mime: 'image/jpeg', size: 100, hash: 'h-unrecorded', width: 8, height: 6, operationId: OP, addedBy: 'unknown', status: 'committed' });
    expect(row.takenAt?.toISOString()).toBe('2026-01-02T03:04:05.000Z');
    expect(((await record('r1')).activityHistory[1].capturedAttributes.check as { cell: unknown[] }).cell[0]).toEqual({ id: row.id });
  });

  it('a value found only in a field is "unknown"', async () => {
    const row = await byKey('field-only');
    expect(row).toMatchObject({ addedBy: 'unknown', operationId: OP, status: 'committed' });
    expect((await record('r1')).customFields.only_field).toEqual({ id: row.id });
  });

  it('keeps a value already held by { id } and its row', async () => {
    expect((await record('r1')).activityHistory[2].capturedAttributes.doc).toEqual({ id: alreadyId });
    expect(await byKey('already')).toMatchObject({ id: alreadyId, addedBy: 'u1' });
  });

  it('deletes every row nothing holds, whatever its status', async () => {
    expect(await byKey('orphan-pending')).toBeUndefined();
    expect(await byKey('orphan-committed')).toBeUndefined();
  });

  it('leaves a record holding no file alone, and a second run finds nothing to do', async () => {
    expect((await record('r2')).customFields).toEqual({ note: 'nothing here' });
    const again = await planFilesById(db);
    expect(again.valuesReplaced).toBe(0);
    expect(again.records).toHaveLength(0);
    expect(again.unheld).toHaveLength(0);
  });
});
