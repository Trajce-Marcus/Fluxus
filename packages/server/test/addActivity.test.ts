// All-or-nothing runs and `addActivity` (FILES_AND_AUTOMATION_ENTRIES Part 4),
// over the real stack — tRPC → engine → DatabaseStore → PGlite. A hook runs
// another activity as a person's run does, marked as automation and linked to
// the entry that caused it; any failure anywhere undoes the whole run.

import { beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { createDb, type Db } from '../src/db/client';
import { ensureOperation, ensureSolution, insertPendingAttachment, putModel } from '../src/host';
import { appRouter } from '../src/router';
import { attachments, records } from '../src/db/schema';
import type { BlobStore } from '../src/services/blob';
import { createEngine, MemoryAdapter, type ActivityDef, type ActivityHistoryEntry, type SolutionModel } from '@fluxus/engine';

const SOL = 'test/add-activity';
const OP = 'test/add-activity';

const blob: BlobStore = {
  configured: true,
  presignUpload: async (key) => `https://put.example/${key}`,
  presignGet: async (key) => `https://get.example/${key}`,
  exists: async () => false,
  read: async () => null,
  write: async () => {},
};

const act = (
  id: string,
  name: string,
  record_map: string | null,
  attributes: (string | { attribute_ref: string; required?: boolean })[],
  hooks: { before?: string; after?: string; show_condition?: string } = {},
) => ({
  id, name, description: '', sort_order: 0, record_map,
  before_hook: hooks.before ?? null, after_hook: hooks.after ?? null,
  ...(hooks.show_condition ? { show_condition: hooks.show_condition } : {}),
  attributes: attributes.map((a) => (typeof a === 'string' ? { attribute_ref: a } : a)),
});

const config = {
  attributes: [
    { key: 'code', label: 'Code', description: '', type: 'text' },
    { key: 'status', label: 'Status', description: '', type: 'text' },
    { key: 'note', label: 'Note', description: '', type: 'text' },
    { key: 'qty', label: 'Qty', description: '', type: 'int' },
    { key: 'doc', label: 'Document', description: '', type: 'file' },
    { key: 'report', label: 'Report', description: '', type: 'file' },
    { key: 'name', label: 'Name', description: '', type: 'text' },
    { key: 'job_id', label: 'Job', description: '', type: 'fk_ref', type_config: { field: 'rt_parts.job_id' } },
  ],
  recordTypes: [
    { id: 'rt_jobs', name: 'Jobs', description: '', workflow_ref: 'wf_jobs', custom_fields: [
      { key: 'code', type: 'text', label: 'Code', default: '' },
      { key: 'status', type: 'text', label: 'Status', default: '' },
      { key: 'note', type: 'text', label: 'Note', default: '' },
      { key: 'qty', type: 'int', label: 'Qty', default: '' },
      { key: 'report', type: 'text', label: 'Report', default: '' },
    ] },
    { id: 'rt_parts', name: 'Parts', description: '', workflow_ref: 'wf_parts', custom_fields: [
      { key: 'name', type: 'text', label: 'Name', default: '' },
      { key: 'job_id', type: 'fk_ref', label: 'Job', fk_record_type: 'rt_jobs', fk_display_field: 'code', default: '' },
    ] },
  ],
  activities: [
    act('act_create_jobs', 'Create Job', 'CREATE', ['code']),
    // Finalise: a person's log-only run whose hook runs Inspection-Report-like
    // `act_report_jobs` with the file it was given, then reads what that run
    // changed through its own record.
    act('act_finalise_jobs', 'Finalise', null, ['doc'], {
      after: "context.record.addActivity('act_report_jobs', { report: attributes.doc })\ncontext.record.update({ note: 'after: ' + context.record.status })",
    }),
    // Hidden from people by a false condition; a hook-started run skips it.
    act('act_report_jobs', 'Report', 'UPDATE', [{ attribute_ref: 'report', required: true }], {
      show_condition: 'false',
      after: "context.record.update({ status: 'Report Ready' })\nwarn('report done')",
    }),
    act('act_mark_jobs', 'Mark', 'UPDATE', ['status', 'qty'], {
      before: "if attributes.status == 'Bad' { fail('no bad status') }\nif attributes.status == 'Careful' { warn('careful now') }",
    }),
    act('act_start_mark_jobs', 'Start Mark', null, ['status'], {
      after: "context.record.addActivity('act_mark_jobs', { status: attributes.status, qty: 5 })",
    }),
    // A chain: A starts B, B's after hook starts C.
    act('act_a_jobs', 'A', null, [], { after: "context.record.addActivity('act_b_jobs', {})" }),
    act('act_b_jobs', 'B', null, [], { after: "context.record.addActivity('act_c_jobs', {})" }),
    act('act_c_jobs', 'C', null, []),
    act('act_loop_jobs', 'Loop', null, [], { after: "context.record.addActivity('act_loop_jobs', {})" }),
    act('act_delete_jobs', 'Delete Job', 'DELETE', []),
    { ...act('act_get_jobs', 'Get Jobs', 'GET', []), returns: 'records.jobs' },
    act('act_start_delete_jobs', 'Start Delete', null, [], { after: "let id = 'act_delete_jobs'\ncontext.record.addActivity(id, {})" }),
    act('act_start_get_jobs', 'Start Get', null, [], { after: "let id = 'act_get_jobs'\ncontext.record.addActivity(id, {})" }),
    act('act_start_report_bare_jobs', 'Start Report Bare', null, [], { after: "context.record.addActivity('act_report_jobs', {})" }),
    act('act_start_report_ghost_jobs', 'Start Report Ghost', null, [], { after: "context.record.addActivity('act_report_jobs', { report: { id: '00000000-0000-0000-0000-000000000000' } })" }),
    // A create through addActivity: its before hook sees no record; the hook
    // gets the new record back and passes the job as a reference.
    act('act_create_parts', 'Create Part', 'CREATE', ['name', 'job_id'], {
      before: "if context.record is not null { fail('saw a record') }",
    }),
    act('act_add_part_jobs', 'Add Part', null, [], {
      after: "let p = context.record.addActivity('act_create_parts', { name: 'Bolt', job_id: context.record })\ncontext.record.update({ note: p.name + '@' + p.job_id.code })",
    }),
  ],
  workflows: [
    { id: 'wf_jobs', name: 'Jobs', description: '', activities: [
      'act_create_jobs', 'act_finalise_jobs', 'act_report_jobs', 'act_mark_jobs', 'act_start_mark_jobs',
      'act_a_jobs', 'act_b_jobs', 'act_c_jobs', 'act_loop_jobs', 'act_delete_jobs', 'act_get_jobs',
      'act_start_delete_jobs', 'act_start_get_jobs', 'act_start_report_bare_jobs', 'act_start_report_ghost_jobs', 'act_add_part_jobs',
    ].map((activity_ref) => ({ activity_ref })) },
    { id: 'wf_parts', name: 'Parts', description: '', activities: [{ activity_ref: 'act_create_parts' }] },
  ],
} as unknown as SolutionModel;

let db: Db;
const caller = () => appRouter.createCaller({ db, blob });
const run = (activityId: string, recordId: string | undefined, attributes: Record<string, unknown> = {}) =>
  caller().activities.run({ operationId: OP, activityId, recordId, attributes });
const job = async (code: string) => (await run('act_create_jobs', undefined, { code })).recordId!;

async function row(id: string) {
  const [r] = await db.select().from(records).where(and(eq(records.operationId, OP), eq(records.id, id)));
  return r as { customFields: Record<string, unknown>; activityHistory: ActivityHistoryEntry[] } | undefined;
}
const history = async (id: string) => (await row(id))!.activityHistory;
const file = () =>
  insertPendingAttachment(db, { storageKey: `k-${Math.random()}`, name: 'report.pdf', operationId: OP, addedBy: 'u', size: 10, mime: 'application/pdf', hash: 'h' });
async function attachment(id: string) {
  const [r] = await db.select().from(attachments).where(eq(attachments.id, id));
  return r;
}

beforeAll(async () => {
  db = await createDb();
  await ensureSolution(db, SOL, 'Add activity');
  await putModel(db, SOL, config);
  await ensureOperation(db, OP, SOL, 'Add activity');
});

describe('addActivity runs the activity as a person run does (4.2)', () => {
  it('the Finalise shape: the started run records the file, maps it, runs its hook; its entry follows, as automation', async () => {
    const id = await job('J-1');
    const doc = await file();
    const result = await run('act_finalise_jobs', id, { doc: { id: doc } });

    const saved = (await row(id))!;
    expect(saved.customFields.report).toEqual({ id: doc });
    expect(saved.customFields.status).toBe('Report Ready');
    // The hook read what the started run changed, through context.record.
    expect(saved.customFields.note).toBe('after: Report Ready');
    expect((await attachment(doc)).status).toBe('committed');

    const [, finalise, report] = saved.activityHistory;
    expect(saved.activityHistory.map((e) => e.activityId)).toEqual(['act_create_jobs', 'act_finalise_jobs', 'act_report_jobs']);
    expect(report.author).toBe('automation');
    expect(report.predecessorId).toBe(finalise.id);
    expect(finalise.predecessorId).toBeUndefined();
    expect(report.capturedAttributes.report).toEqual({ id: doc });
    expect(report.timestamp >= finalise.timestamp).toBe(true);
    // The started run's after-hook warnings join the person's result.
    expect(result.warnings).toContain('report done');
  });

  it('skips conditions: a false show_condition does not stop a hook-started run', async () => {
    const id = await job('J-2');
    await expect(run('act_report_jobs', id, { report: { id: await file() } })).rejects.toThrow(/not available/);
    await run('act_finalise_jobs', id, { doc: { id: await file() } });
    expect((await row(id))!.customFields.status).toBe('Report Ready');
  });

  it('turns typed values into what a form sends', async () => {
    const id = await job('J-3');
    await run('act_start_mark_jobs', id, { status: 'Fine' });
    const mark = (await history(id)).at(-1)!;
    expect(mark.activityId).toBe('act_mark_jobs');
    expect(mark.capturedAttributes).toMatchObject({ status: 'Fine', qty: '5' });
    expect((await row(id))!.customFields.qty).toBe(5);
  });

  it('a warn() in its before hook continues, kept on its entry as acknowledged', async () => {
    const id = await job('J-4');
    const result = await run('act_start_mark_jobs', id, { status: 'Careful' });
    expect(result.status).toBe('done');
    expect((await history(id)).at(-1)!.warnings).toEqual(['careful now']);
  });

  it('a create: the before hook sees no record, the hook gets the new record back, a record passes as its id', async () => {
    const id = await job('J-5');
    await run('act_add_part_jobs', id);
    expect((await row(id))!.customFields.note).toBe('Bolt@J-5');
    const parts = await db.select().from(records).where(and(eq(records.operationId, OP), eq(records.typeRef, 'rt_parts')));
    const part = parts.find((p) => (p.customFields as Record<string, unknown>).job_id === id)!;
    const [entry] = part.activityHistory as ActivityHistoryEntry[];
    expect(entry.author).toBe('automation');
    expect(entry.capturedAttributes.job_id).toBe(id);
    expect(entry.predecessorId).toBe((await history(id)).at(-1)!.id);
  });

  it('a chain writes its entries in the order the runs started: A, B, C', async () => {
    const id = await job('J-6');
    await run('act_a_jobs', id);
    const entries = (await history(id)).slice(1);
    expect(entries.map((e) => e.activityId)).toEqual(['act_a_jobs', 'act_b_jobs', 'act_c_jobs']);
    expect(entries[1].predecessorId).toBe(entries[0].id);
    expect(entries[2].predecessorId).toBe(entries[1].id);
  });
});

describe('what addActivity refuses', () => {
  it('an activity already running in the chain', async () => {
    const id = await job('J-7');
    await expect(run('act_loop_jobs', id)).rejects.toThrow(/'Loop' is already running/);
    expect(await history(id)).toHaveLength(1);
  });

  it('a delete activity, and a GET', async () => {
    const id = await job('J-8');
    await expect(run('act_start_delete_jobs', id)).rejects.toThrow(/Delete activities cannot be started from a hook — use r\.delete\(\)/);
    await expect(run('act_start_get_jobs', id)).rejects.toThrow(/a GET reads/);
    expect(await row(id)).toBeDefined();
  });

  it('a value the submission check refuses — a required attribute left out', async () => {
    const id = await job('J-9');
    await expect(run('act_start_report_bare_jobs', id)).rejects.toThrow(/^Start Report Bare could not be completed: Report: Report is required\. Nothing was changed\.$/);
  });

  it('a file the hook passes that names no attachment of this operation', async () => {
    const id = await job('J-10');
    await expect(run('act_start_report_ghost_jobs', id)).rejects.toThrow(/^Start Report Ghost could not be completed: Report: File not found\. Nothing was changed\.$/);
    expect(await history(id)).toHaveLength(1);
  });

  it('on the in-memory store: addActivity runs only on the server', async () => {
    const store = new MemoryAdapter(config);
    const engine = createEngine({ store, model: config });
    const created = await engine.runActivity(activity('act_create_jobs'), { code: 'M-1' }, null);
    const anchor = store.getRecord(created.recordId!);
    await expect(engine.runActivity(activity('act_start_mark_jobs'), { status: 'Fine' }, anchor)).rejects.toThrow(/addActivity runs only on the server/);
  });
});

describe('an activity run is all or nothing (4.1)', () => {
  it('a started run failing undoes everything, and the reason is given once, naming it', async () => {
    const id = await job('J-11');
    await expect(run('act_start_mark_jobs', id, { status: 'Bad' })).rejects.toThrow(/^Start Mark could not be completed: Mark: no bad status\. Nothing was changed\.$/);
    expect(await history(id)).toHaveLength(1);
    expect((await row(id))!.customFields.status ?? '').toBe('');
  });
});

describe('model save', () => {
  it('a literal id must be on a record type workflow, and not a delete or a GET', async () => {
    const bad = (after: string) => ({
      ...config,
      activities: [...(config.activities as unknown[]), act('act_bad_jobs', 'Bad', null, [], { after })],
      workflows: (config.workflows as { id: string; activities: { activity_ref: string }[] }[]).map((w) =>
        w.id === 'wf_jobs' ? { ...w, activities: [...w.activities, { activity_ref: 'act_bad_jobs' }] } : w),
    }) as unknown as SolutionModel;
    await expect(putModel(db, SOL, bad("context.record.addActivity('act_nowhere', {})"))).rejects.toThrow(/addActivity\('act_nowhere'\) — no such activity/);
    await expect(putModel(db, SOL, bad("context.record.addActivity('act_delete_jobs', {})"))).rejects.toThrow(/delete activities cannot be started from a hook/);
    await expect(putModel(db, SOL, bad("context.record.addActivity('act_get_jobs', {})"))).rejects.toThrow(/a GET reads/);
    await expect(putModel(db, SOL, bad("records.jobs.where(true).addActivity('act_c_jobs', {})"))).rejects.toThrow(/one record, not a list/);
  });
});

function activity(id: string): ActivityDef {
  const store = new MemoryAdapter(config);
  for (const rt of store.listRecordTypes()) {
    const found = store.getRecordTypeDef(rt.id).workflow.activities.find((a) => a.id === id);
    if (found) return found;
  }
  throw new Error(id);
}
