// services.files.save (FILES_AND_AUTOMATION_ENTRIES Part 5), over the real
// stack — tRPC → engine → DatabaseStore → PGlite, with a stub converter and an
// in-memory file store. Finalise Report with all five parts: render, save,
// run Inspection Report with the file, which records it and maps it onto the
// job; the save's checks; what a failed run leaves on PGlite.

import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { ActivityHistoryEntry, SolutionModel, TemplateDef } from '@fluxus/engine';
import { createDb, hasOneConnection, type Db } from '../src/db/client';
import { ensureOperation, ensureSolution, insertPendingAttachment, putModel } from '../src/host';
import { appRouter } from '../src/router';
import { attachments, records } from '../src/db/schema';
import type { BlobStore } from '../src/services/blob';
import type { PdfConverter } from '../src/services/docraptor';

const SOL = 'test/files-save';
const OP = 'test/files-save';
const PDF_BYTES = new Uint8Array([37, 80, 68, 70]);

const template: TemplateDef = { id: 'tpl_report', name: 'Report', body: '<h1>{{title}}</h1>' };

const act = (id: string, name: string, record_map: string | null, attributes: string[], after: string | null = null, extra: Record<string, unknown> = {}) => ({
  id, name, description: '', sort_order: 0, record_map, before_hook: null, after_hook: after,
  attributes: attributes.map((attribute_ref) => ({ attribute_ref })), ...extra,
});

const model = (finaliseHook: string, report: Record<string, unknown> = {}): SolutionModel => ({
  attributes: [
    { key: 'job_no', label: 'Job number', description: '', type: 'text' },
    { key: 'status', label: 'Status', description: '', type: 'text' },
    { key: 'report', label: 'Report', description: '', type: 'file', ...report },
    { key: 'shot', label: 'Shot', description: '', type: 'photo' },
  ],
  recordTypes: [
    { id: 'rt_jobs', name: 'Jobs', description: '', workflow_ref: 'wf_jobs', custom_fields: [
      { key: 'job_no', type: 'text', label: 'Job number', default: '' },
      { key: 'status', type: 'text', label: 'Status', default: '' },
      { key: 'report', type: 'text', label: 'Report', default: '' },
    ] },
  ],
  activities: [
    act('act_create_jobs', 'Create Job', 'CREATE', ['job_no']),
    act('act_finalise_jobs', 'Finalise Report', null, [], finaliseHook),
    act('act_report_jobs', 'Inspection Report', 'UPDATE', ['report'], null, { show_condition: 'false' }),
  ],
  workflows: [
    { id: 'wf_jobs', name: 'Jobs', description: '', activities: ['act_create_jobs', 'act_finalise_jobs', 'act_report_jobs'].map((activity_ref) => ({ activity_ref })) },
  ],
  templates: [template],
} as unknown as SolutionModel);

const FINALISE = `let pdf = services.pdf.render('tpl_report', { title: context.record.job_no })
let file = services.files.save(pdf, 'report', context.record.job_no + ' inspection report')
context.record.addActivity('act_report_jobs', { report: file })
context.record.update({ status: 'Report Ready' })`;

let db: Db;
let objects: Map<string, { bytes: Uint8Array; type: string }>;
let configured: boolean;
const blob: BlobStore = {
  get configured() { return configured; },
  presignUpload: async (key) => `https://put.example/${key}`,
  presignGet: async (key) => `https://get.example/${key}`,
  exists: async (key) => objects.has(key),
  read: async () => null,
  write: async (key, bytes, type) => { objects.set(key, { bytes, type }); },
};
const pdfConverter: PdfConverter = async () => ({ bytes: PDF_BYTES, pages: 1 });
const caller = () => appRouter.createCaller({ db, blob, pdfConverter });

async function setUp(finaliseHook: string, report: Record<string, unknown> = {}): Promise<string> {
  await putModel(db, SOL, model(finaliseHook, report));
  return (await caller().activities.run({ operationId: OP, activityId: 'act_create_jobs', attributes: { job_no: 'J-1' } })).recordId!;
}
const finalise = (id: string) => caller().activities.run({ operationId: OP, activityId: 'act_finalise_jobs', recordId: id, attributes: {} });

async function row(id: string) {
  const [r] = await db.select().from(records).where(and(eq(records.operationId, OP), eq(records.id, id)));
  return r as { customFields: Record<string, unknown>; activityHistory: ActivityHistoryEntry[] };
}
const allAttachments = () => db.select().from(attachments).where(eq(attachments.operationId, OP));

beforeEach(async () => {
  db = await createDb();
  objects = new Map();
  configured = true;
  await ensureSolution(db, SOL, 'Files save');
  await putModel(db, SOL, model(''));
  await ensureOperation(db, OP, SOL, 'Files save');
});

describe('Finalise Report with all five parts', () => {
  it('renders, saves, runs Inspection Report with the file: the job points at it, its entry holds it, the row is committed', async () => {
    const id = await setUp(FINALISE);
    expect((await finalise(id)).status).toBe('done');

    const [saved] = await allAttachments();
    expect(saved).toMatchObject({
      name: 'J-1 inspection report.pdf',
      mime: 'application/pdf',
      size: PDF_BYTES.byteLength,
      hash: createHash('sha256').update(PDF_BYTES).digest('hex'),
      addedBy: 'automation',
      operationId: OP,
      thumbKey: null,
      status: 'committed',
    });
    expect(saved.storageKey).toMatch(/\/J-1_inspection_report\.pdf$/);
    expect(objects.get(saved.storageKey)).toEqual({ bytes: PDF_BYTES, type: 'application/pdf' });

    const job = await row(id);
    expect(job.customFields.report).toEqual({ id: saved.id });
    expect(job.customFields.status).toBe('Report Ready');
    const report = job.activityHistory.at(-1)!;
    expect(report.activityId).toBe('act_report_jobs');
    expect(report.author).toBe('automation');
    expect(report.capturedAttributes.report).toEqual({ id: saved.id });

    // Handed out with its details.
    const got = await caller().records.get({ operationId: OP, recordId: id });
    expect(got.customFields.report).toMatchObject({ id: saved.id, storage_key: saved.storageKey, name: 'J-1 inspection report.pdf' });
  });

  it('adds the extension only when the name lacks it, ignoring case', async () => {
    const id = await setUp(FINALISE.replace("context.record.job_no + ' inspection report'", "'Report.PDF'"));
    await finalise(id);
    expect((await allAttachments())[0].name).toBe('Report.PDF');
  });

  it('a file only on a field, in no entry, stays pending', async () => {
    const id = await setUp(`let file = services.files.save(services.pdf.render('tpl_report', {}), 'report', 'r')
context.record.update({ report: file })`);
    await finalise(id);
    const [saved] = await allAttachments();
    expect(saved.status).toBe('pending');
    expect((await row(id)).customFields.report).toEqual({ id: saved.id });
  });

  it('on PGlite, one connection: a failed run takes the row with it, the bytes stay in storage', async () => {
    expect(hasOneConnection(db)).toBe(true);
    const id = await setUp(`let file = services.files.save(services.pdf.render('tpl_report', {}), 'report', 'r')
fail('later failure')`);
    await expect(finalise(id)).rejects.toThrow(/^Finalise Report could not be completed: later failure.*Nothing was changed\.$/);
    expect(await allAttachments()).toEqual([]);
    expect(objects.size).toBe(1);
    expect((await row(id)).activityHistory).toHaveLength(1);
  });
});

describe('the checks, each naming what was wrong', () => {
  const fails = async (hook: string, message: RegExp, report: Record<string, unknown> = {}) => {
    const id = await setUp(hook, report);
    await expect(finalise(id)).rejects.toThrow(message);
    expect(await allAttachments()).toEqual([]);
    expect(objects.size).toBe(0);
  };
  const save = (attribute = "'report'", name = "'r'") =>
    `services.files.save(services.pdf.render('tpl_report', {}), ${attribute}, ${name})`;

  it('a file value', () => fails("services.files.save('text', 'report', 'r')", /files\.save needs a file to save/));
  it('a non-blank name', () => fails(save("'report'", "'  '"), /files\.save needs a name/));
  it('an attribute of the model', () => fails(save("'nowhere'"), /no attribute 'nowhere' in the model/));
  it('a file attribute — not a photo', () => fails(save("'shot'"), /'shot' is a photo attribute — the server does not save photos yet/));
  it('a file attribute — not text', () => fails(save("'status'"), /'status' is not a file attribute/));
  it('its accept list', () => fails(save(), /'r\.pdf' is not an accepted type for 'Report'/, { type_config: { accept: ['.docx'] } }));
  it('the accept list allows it', async () => {
    const id = await setUp(save(), { type_config: { accept: ['application/pdf'] } });
    await finalise(id);
    expect(await allAttachments()).toHaveLength(1);
  });
  it("the attribute's size limit", () => fails(save(), /exceeds the 1e-7 MB limit for 'Report'/, { type_config: { max_size_mb: 0.0000001 } }));
  it('the storage limit', async () => {
    await insertPendingAttachment(db, { storageKey: 'huge', name: 'huge', operationId: OP, addedBy: 'u', size: 8 * 1024 * 1024 * 1024, mime: 'x' });
    const id = await setUp(save());
    await expect(finalise(id)).rejects.toThrow(/Storage limit reached/);
    expect((await allAttachments()).map((a) => a.storageKey)).toEqual(['huge']);
  });
  it('storage configured', async () => {
    configured = false;
    await fails(save(), /Blob storage is not configured/);
  });
});

describe('model save', () => {
  const refused = (hook: string, message: RegExp, before = false) => {
    const m = model('') as unknown as { activities: Record<string, unknown>[] };
    m.activities[1] = { ...m.activities[1], [before ? 'before_hook' : 'after_hook']: hook };
    return expect(putModel(db, SOL, m as unknown as SolutionModel)).rejects.toThrow(message);
  };
  it('refuses files.save queued, and in a before hook', async () => {
    await refused("queue services.files.save(1, 'report', 'r')", /cannot be queued/);
    await refused("let f = services.files.save(1, 'report', 'r')", /Before hooks validate only/, true);
  });
  it('refuses a wrong argument count', () => refused("services.files.save(1, 'report')", /takes 3/));
});
