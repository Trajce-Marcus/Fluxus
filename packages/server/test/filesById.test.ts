// Files held by id (FILES_AND_AUTOMATION_ENTRIES Part 3), over the real stack —
// tRPC → engine → DatabaseStore → PGlite. What is stored is `{ id }`; what is
// handed out is the row's details; what the browser sends beside the id is
// never believed; ids name rows of this operation only.

import { beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { createDb, type Db } from '../src/db/client';
import { ensureOperation, ensureSolution, insertPendingAttachment, loadOperationHost, putModel } from '../src/host';
import { appRouter } from '../src/router';
import { attachments, records } from '../src/db/schema';
import type { BlobStore } from '../src/services/blob';
import type { ActivityHistoryEntry, SolutionModel } from '@fluxus/engine';

const SOL = 'test/files-by-id';
const OP = 'test/files-by-id';
const OTHER = 'test/files-by-id-other';

const blob: BlobStore = {
  configured: true,
  presignUpload: async (key) => `https://put.example/${key}`,
  presignGet: async (key) => `https://get.example/${key}`,
  exists: async () => false,
  read: async () => null,
  write: async () => {},
};

const act = (id: string, record_map: string | null, attributes: string[], after: string | null = null) => ({
  id, name: id, description: '', sort_order: 0, record_map, before_hook: null, after_hook: after,
  attributes: attributes.map((a) => ({ attribute_ref: a })),
});

const config = {
  attributes: [
    { key: 'code', label: 'Code', description: '', type: 'text' },
    { key: 'doc', label: 'Document', description: '', type: 'file' },
    { key: 'shot', label: 'Shot', description: '', type: 'photo' },
    { key: 'cell_photo', label: 'Cell photo', description: '', type: 'photo' },
    { key: 'check', label: 'Check', description: '', type: 'composite', type_config: { attributes: [{ attribute_ref: 'cell_photo' }] } },
  ],
  recordTypes: [
    { id: 'rt_jobs', name: 'Jobs', description: '', workflow_ref: 'wf_jobs', custom_fields: [
      { key: 'code', type: 'text', label: 'Code', default: '' },
      { key: 'doc', type: 'text', label: 'Document', default: '' },
    ] },
  ],
  activities: [
    act('act_create_jobs', 'CREATE', ['code']),
    // The record map puts the file on the job; the after hook reports what the
    // run's attributes say about it. (A record field's members cannot be read
    // in a script that passes model save yet — the deferred descriptor typing —
    // so what the store hands a hook is tested on the store below.)
    act('act_attach_jobs', 'UPDATE', ['doc'], "warn('attr:' + attributes.doc.storage_key + '|' + attributes.doc.name)"),
    act('act_shoot_jobs', null, ['shot', 'check']),
  ],
  workflows: [
    { id: 'wf_jobs', name: 'Jobs', description: '', activities: ['act_create_jobs', 'act_attach_jobs', 'act_shoot_jobs'].map((activity_ref) => ({ activity_ref })) },
  ],
} as unknown as SolutionModel;

let db: Db;
const caller = () => appRouter.createCaller({ db, blob });
const run = (activityId: string, recordId: string | undefined, attributes: Record<string, unknown> = {}, operationId = OP) =>
  caller().activities.run({ operationId, activityId, recordId, attributes });

async function row(id: string) {
  const [r] = await db.select().from(records).where(and(eq(records.operationId, OP), eq(records.id, id)));
  return r as { customFields: Record<string, unknown>; activityHistory: ActivityHistoryEntry[] };
}
async function attachment(id: string) {
  const [r] = await db.select().from(attachments).where(eq(attachments.id, id));
  return r;
}
const file = (storageKey: string, operationId = OP, extra: { thumbKey?: string; mime?: string } = {}) =>
  insertPendingAttachment(db, { storageKey, name: `${storageKey}.pdf`, operationId, addedBy: 'u', size: 10, mime: extra.mime ?? 'application/pdf', hash: 'h', thumbKey: extra.thumbKey });

beforeAll(async () => {
  db = await createDb();
  await ensureSolution(db, SOL, 'Files by id');
  await putModel(db, SOL, config);
  await ensureOperation(db, OP, SOL, 'Files by id');
  await ensureOperation(db, OTHER, SOL, 'Files by id — other');
});

describe('files coming in (3.2)', () => {
  it('replaces what the browser sent with the row, stores { id }, and commits the row', async () => {
    const job = (await run('act_create_jobs', undefined, { code: 'J-1' })).recordId!;
    const id = await file('real-key');
    const result = await run('act_attach_jobs', job, { doc: { id, storage_key: 'forged-key', name: 'forged.pdf', size: 1, mime: 'x', hash: 'x' } });

    // The hook sees the row's details, never the browser's.
    expect(result.warnings).toContain('attr:real-key|real-key.pdf');
    const stored = await row(job);
    expect(stored.customFields.doc).toEqual({ id });
    expect(stored.activityHistory.at(-1)!.capturedAttributes.doc).toEqual({ id });
    expect((await attachment(id)).status).toBe('committed');
  });

  it('refuses an id that names no row — "File not found", nothing written', async () => {
    const job = (await run('act_create_jobs', undefined, { code: 'J-2' })).recordId!;
    await expect(run('act_attach_jobs', job, { doc: { id: '00000000-0000-0000-0000-000000000000' } })).rejects.toThrow(/File not found/);
    await expect(run('act_attach_jobs', job, { doc: { id: 'not-a-uuid' } })).rejects.toThrow(/File not found/);
    expect((await row(job)).activityHistory).toHaveLength(1); // the create's only
  });

  it("refuses another operation's file", async () => {
    const job = (await run('act_create_jobs', undefined, { code: 'J-3' })).recordId!;
    const theirs = await file('their-key', OTHER);
    await expect(run('act_attach_jobs', job, { doc: { id: theirs } })).rejects.toThrow(/File not found/);
    expect((await attachment(theirs)).status).toBe('pending');
  });

  it('refuses a photo or file value that carries no id', async () => {
    const job = (await run('act_create_jobs', undefined, { code: 'J-4' })).recordId!;
    await expect(run('act_attach_jobs', job, { doc: { storage_key: 'k', name: 'a.pdf', mime: 'application/pdf', size: 1, hash: 'h' } }))
      .rejects.toThrow(/not a valid file/);
  });

  it('fills composite cells, sent nested or flat', async () => {
    const job = (await run('act_create_jobs', undefined, { code: 'J-5' })).recordId!;
    const shot = await file('shot-key', OP, { thumbKey: 'shot-thumb', mime: 'image/jpeg' });
    const nested = await file('nested-key', OP, { thumbKey: 'nested-thumb', mime: 'image/jpeg' });
    const flat = await file('flat-key', OP, { thumbKey: 'flat-thumb', mime: 'image/jpeg' });
    await run('act_shoot_jobs', job, { shot: { id: shot }, check: { cell_photo: { id: nested } } });
    await run('act_shoot_jobs', job, { 'check.cell_photo': { id: flat } });
    const entries = (await row(job)).activityHistory;
    expect(entries.at(-2)!.capturedAttributes).toMatchObject({ shot: { id: shot }, check: { cell_photo: { id: nested } } });
    expect(entries.at(-1)!.capturedAttributes).toMatchObject({ check: { cell_photo: { id: flat } } });
    for (const id of [shot, nested, flat]) expect((await attachment(id)).status).toBe('committed');
  });
});

describe('the message for missing files (3.2)', () => {
  it('is "File not found" however many are missing', async () => {
    const job = (await run('act_create_jobs', undefined, { code: 'J-many' })).recordId!;
    const attempt = run('act_shoot_jobs', job, { shot: { id: 'zz1' }, check: { cell_photo: { id: 'zz2' } } });
    await expect(attempt).rejects.toThrow(/^File not found$/);
  });
});

describe('a bare { id } written by a hook (3.2, 3.5)', () => {
  it("is checked against the operation, and committed when an entry holds it", async () => {
    const job = (await run('act_create_jobs', undefined, { code: 'J-bare' })).recordId!;
    const mine = await file('bare-mine');
    const theirs = await file('bare-theirs', OTHER);
    const host = await loadOperationHost(db, OP);
    await host.store.begin();
    try {
      await expect(host.store.updateRecord(job, { doc: { id: theirs } })).rejects.toThrow(/File not found/);
      await expect(host.store.appendActivity(job, {
        id: crypto.randomUUID(), activityId: 'act_attach_jobs', activityName: 'Attach', capturedAttributes: { doc: { id: theirs } }, timestamp: new Date().toISOString(),
      })).rejects.toThrow(/File not found/);
      await host.store.updateRecord(job, { doc: { id: mine } });
      await host.store.appendActivity(job, {
        id: crypto.randomUUID(), activityId: 'act_attach_jobs', activityName: 'Attach', capturedAttributes: { doc: { id: mine } }, timestamp: new Date().toISOString(),
      });
      await host.store.commit();
    } catch (err) {
      await host.store.rollback();
      throw err;
    }
    expect((await row(job)).customFields.doc).toEqual({ id: mine });
    expect((await attachment(mine)).status).toBe('committed');
    expect((await attachment(theirs)).status).toBe('pending');
  });
});

describe('files going out (3.3)', () => {
  let job: string;
  let id: string;
  beforeAll(async () => {
    job = (await run('act_create_jobs', undefined, { code: 'J-out' })).recordId!;
    id = await file('out-key');
    await run('act_attach_jobs', job, { doc: { id } });
  });

  it("the store hands a script the file's details, and its held copy keeps them after a write", async () => {
    const id2 = await file('second-key'); // before begin: PGlite serves one connection
    const host = await loadOperationHost(db, OP);
    await host.store.begin();
    try {
      const read = await host.store.getRecord(job);
      expect(read.customFields.doc).toMatchObject({ id, storage_key: 'out-key', name: 'out-key.pdf' });
      // Write the handed-out file back onto another field: the database gets
      // { id }, the held record keeps the details.
      const second = (await host.store.findRecord(job))!;
      await host.store.updateRecord(job, { code: 'J-out', doc: { id: id2, storage_key: 'second-key', name: 'second-key.pdf' } });
      expect(second.customFields.doc).toMatchObject({ id: id2, storage_key: 'second-key' });
      const [raw] = await host.store.connection.select().from(records).where(and(eq(records.operationId, OP), eq(records.id, job)));
      expect((raw.customFields as Record<string, unknown>).doc).toEqual({ id: id2 });
      // A write naming a file of no row fails.
      await expect(host.store.updateRecord(job, { doc: { id: 'nope', storage_key: 'k' } })).rejects.toThrow(/File not found/);
    } finally {
      await host.store.rollback();
    }
  });

  it('records.get hands out the field and the entry with details', async () => {
    const got = await caller().records.get({ operationId: OP, recordId: job });
    expect(got.customFields.doc).toMatchObject({ id, storage_key: 'out-key', name: 'out-key.pdf', mime: 'application/pdf', size: 10, hash: 'h' });
    const entry = got.activityHistory.find((e) => e.activityId === 'act_attach_jobs')!;
    expect(entry.capturedAttributes.doc).toMatchObject({ id, storage_key: 'out-key' });
  });

  it('records.list hands out the field with details', async () => {
    const { rows } = await caller().records.list({ operationId: OP, typeId: 'rt_jobs' });
    expect(rows.find((r) => r.id === job)!.customFields.doc).toMatchObject({ id, storage_key: 'out-key' });
  });

  it('an { id } naming nothing is handed out as it is', async () => {
    await db.insert(records).values({ operationId: OP, id: 'stray', typeRef: 'rt_jobs', customFields: { code: 'S', doc: { id: 'gone' } }, activityHistory: [] });
    const got = await caller().records.get({ operationId: OP, recordId: 'stray' });
    expect(got.customFields.doc).toEqual({ id: 'gone' });
  });
});

describe('download links checked by operation (3.6)', () => {
  it("signs this operation's storage and thumbnail keys, and nothing else", async () => {
    await file('mine', OP, { thumbKey: 'mine-thumb', mime: 'image/jpeg' });
    await file('yours', OTHER);
    const get = (key: string) => caller().files.presignGet({ solutionId: SOL, operationId: OP, key });
    await expect(get('mine')).resolves.toEqual({ url: 'https://get.example/mine' });
    await expect(get('mine-thumb')).resolves.toEqual({ url: 'https://get.example/mine-thumb' });
    await expect(get('yours')).rejects.toThrow(/File not found/);
    await expect(get('nobody')).rejects.toThrow(/File not found/);
  });
});
