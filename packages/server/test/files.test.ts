// Slice 2 (ATTRIBUTE_TYPES_FILES_SCALARS): the files presign chokepoint and
// its cost safeguards (§6/§7), plus the by-value descriptor path end-to-end —
// capture a multi photo, then assert the reporting projection flattened it with
// positional segments (§9) and the attachments flipped pending → committed (§8).

import { beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, type Db } from '../src/db/client';
import { ensureOperation, ensureSolution, insertPendingAttachment, putModel } from '../src/host';
import { appRouter } from '../src/router';
import { attachments, rptActivities, rptAttributes } from '../src/db/schema';
import type { BlobStore } from '../src/services/blob';
import type { SolutionModel } from '@fluxus/engine';

// One id serves as both solution (config) and operation (records) for the test.
const SCOPE = 'test/files';

// A stub blob store — the presign logic under test is ours; the signed URL is
// R2's. Records the keys it was asked to sign.
const signed: string[] = [];
const blob: BlobStore = {
  configured: true,
  presignUpload: async (key) => { signed.push(key); return `https://put.example/${key}`; },
  presignGet: async (key) => `https://get.example/${key}`,
  exists: async () => false,
  read: async () => null,
  write: async () => {},
};

// Minimal self-contained SDM: a widget with a code, a multi photo attribute,
// and a single-file attribute with an accept filter.
const config: SolutionModel = {
  attributes: [
    { key: 'id', label: 'ID', description: '', type: 'text' },
    { key: 'code', label: 'Code', description: '', type: 'text' },
    { key: 'site_photos', label: 'Site photos', description: '', type: 'photo', type_config: { multi: true, max_count: 3, max_size_mb: 10 } },
    { key: 'permit', label: 'Permit', description: '', type: 'file', type_config: { accept: ['.pdf'], max_size_mb: 15 } },
    { key: 'notes', label: 'Notes', description: '', type: 'text' },
  ],
  recordTypes: [
    { id: 'rt_widgets', name: 'Widgets', description: '', workflow_ref: 'wf_widgets', custom_fields: [
      { key: 'code', type: 'text' },
    ] },
  ],
  activities: [
    { id: 'act_create_widgets', name: 'Create widget', description: '', record_map: 'CREATE', attributes: [{ attribute_ref: 'code' }], before_hook: null, after_hook: null },
    { id: 'act_log_photos', name: 'Log photos', description: '', attributes: [{ attribute_ref: 'site_photos' }], before_hook: null, after_hook: null },
  ],
  workflows: [
    { id: 'wf_widgets', name: 'Widgets', description: '', activities: [{ activity_ref: 'act_create_widgets' }, { activity_ref: 'act_log_photos' }] },
  ],
};

const photo = (storageKey: string, hash: string) => ({
  storage_key: storageKey, name: 'a.jpg', mime: 'image/jpeg', size: 1234, hash,
  width: 800, height: 600, thumb_key: `${storageKey}-thumb`,
});

let db: Db;
const caller = (withBlob = true) => appRouter.createCaller({ db, ...(withBlob ? { blob } : {}) });

beforeAll(async () => {
  db = await createDb();
  await ensureSolution(db, SCOPE, 'Test');
  await putModel(db, SCOPE, config);
  await ensureOperation(db, SCOPE, SCOPE, 'Test');
});

describe('files.presignUpload — cost safeguards (§7)', () => {
  const good = { solutionId: SCOPE, operationId: SCOPE, attributeKey: 'site_photos', name: 'a.jpg', mime: 'image/jpeg', size: 1234 };

  it('refuses when the blob store is unconfigured', async () => {
    await expect(caller(false).files.presignUpload(good)).rejects.toThrow(/not configured/);
  });
  it('rejects an unknown attribute', async () => {
    await expect(caller().files.presignUpload({ ...good, attributeKey: 'nope' })).rejects.toThrow(/Unknown attribute/);
  });
  it('rejects a non-file/photo attribute', async () => {
    await expect(caller().files.presignUpload({ ...good, attributeKey: 'notes' })).rejects.toThrow(/not a file\/photo/);
  });
  it('rejects over the platform ceiling (20 MB)', async () => {
    await expect(caller().files.presignUpload({ ...good, size: 21 * 1024 * 1024 })).rejects.toThrow(/platform limit/);
  });
  it('rejects over the per-attribute max_size_mb', async () => {
    await expect(caller().files.presignUpload({ ...good, size: 11 * 1024 * 1024 })).rejects.toThrow(/10 MB limit/);
  });
  it('rejects a non-image for a photo attribute', async () => {
    await expect(caller().files.presignUpload({ ...good, mime: 'application/pdf', name: 'a.pdf' })).rejects.toThrow(/JPEG, PNG or WebP photos only/);
  });
  it('rejects a HEIC photo (PDF_SERVICE §4.1)', async () => {
    await expect(caller().files.presignUpload({ ...good, mime: 'image/heic', name: 'IMG_1.heic' })).rejects.toThrow(/JPEG, PNG or WebP photos only/);
  });
  it('accepts PNG and WebP photos', async () => {
    for (const [mime, name] of [['image/png', 'a.png'], ['image/webp', 'a.webp']]) {
      await expect(caller().files.presignUpload({ ...good, mime, name })).resolves.toHaveProperty('thumbKey');
    }
  });
  it('rejects a file outside its accept filter', async () => {
    await expect(caller().files.presignUpload({ solutionId: SCOPE, operationId: SCOPE, attributeKey: 'permit', name: 'a.png', mime: 'image/png', size: 10 })).rejects.toThrow(/not an accepted type/);
  });

  it('signs a photo (full + thumb) and records a pending attachment', async () => {
    const res = await caller().files.presignUpload(good);
    expect(res.storageKey).toMatch(/\/a\.jpg$/);
    expect(res.uploadUrl).toContain(res.storageKey);
    expect('thumbKey' in res && res.thumbKey).toBeTruthy();
    const rows = await db.select().from(attachments).where(eq(attachments.storageKey, res.storageKey));
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('pending');
    expect(rows[0].size).toBe(1234);
  });

  // FILES_AND_AUTOMATION_ENTRIES Part 2: the row carries the file's details
  // and its id goes back with the keys.
  it('fills name, thumb_key, added_by and operation_id, and returns the row id', async () => {
    const res = await caller().files.presignUpload(good);
    expect(res.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    const [row] = await db.select().from(attachments).where(eq(attachments.id, res.id));
    expect(row).toMatchObject({
      storageKey: res.storageKey, name: 'a.jpg', thumbKey: 'thumbKey' in res ? res.thumbKey : undefined,
      addedBy: 'demo', operationId: SCOPE, status: 'pending',
    });
  });

  it('a file has no thumb_key', async () => {
    const res = await caller().files.presignUpload({ solutionId: SCOPE, operationId: SCOPE, attributeKey: 'permit', name: 'p.pdf', mime: 'application/pdf', size: 10 });
    expect('thumbKey' in res).toBe(false);
    const [row] = await db.select().from(attachments).where(eq(attachments.id, res.id));
    expect(row).toMatchObject({ name: 'p.pdf', thumbKey: null, addedBy: 'demo', operationId: SCOPE });
  });
});

describe('file pipeline — projection (§9) + attachments committed (§8)', () => {
  // Since FILES_AND_AUTOMATION_ENTRIES Part 3 a file is held by its
  // attachment's id: the reporting copy gets the stored form, a row `<key>.id`.
  it('captures a multi photo: positional rpt rows of the ids, attachments committed', async () => {
    // Two pending blobs of this operation, as if presigned earlier.
    const id1 = await insertPendingAttachment(db, { storageKey: 'K1', name: 'a.jpg', addedBy: 'u', operationId: SCOPE, size: 1234, mime: 'image/jpeg', hash: 'h1' });
    const id2 = await insertPendingAttachment(db, { storageKey: 'K2', name: 'b.jpg', addedBy: 'u', operationId: SCOPE, size: 5678, mime: 'image/jpeg', hash: 'h2' });

    const created = await caller().activities.run({ operationId: SCOPE, activityId: 'act_create_widgets', attributes: { code: 'W-1' } });
    expect(created.recordId).toBeTruthy();

    await caller().activities.run({
      operationId: SCOPE,
      activityId: 'act_log_photos',
      recordId: created.recordId!,
      attributes: { site_photos: [{ ...photo('K1', 'h1'), id: id1 }, { id: id2 }] },
    });

    // Projection: the stored form, positional segment for the array.
    const [act] = await db.select().from(rptActivities).where(eq(rptActivities.activityId, 'act_log_photos'));
    const attrRows = await db.select().from(rptAttributes).where(eq(rptAttributes.activityRowId, act.id));
    const byKey = new Map(attrRows.map((r) => [r.key, r.value]));
    expect(byKey.get('site_photos.0.id')).toBe(id1);
    expect(byKey.get('site_photos.1.id')).toBe(id2);
    expect([...byKey.keys()].filter((k) => k.startsWith('site_photos.'))).toHaveLength(2);

    // Attachments: both flipped to committed.
    for (const id of [id1, id2]) {
      const [row] = await db.select().from(attachments).where(eq(attachments.id, id));
      expect(row.status).toBe('committed');
    }
  });
});
