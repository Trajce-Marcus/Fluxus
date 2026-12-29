// Any workflow may carry a condition on its activities (BLUEPRINT "Workflows —
// one kind"). Reached with no app, a record type's workflow's apply; through an
// app, its page's list's — each beside the activity's own, never both
// workflows'.

import { beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../src/db/client';
import { ensureOperation, ensureSolution, getSolutionModel, putModel } from '../src/host';
import { appRouter } from '../src/router';
import { records } from '../src/db/schema';
import type { ActivityRawDef, SolutionModel, WorkflowRawDef } from '@fluxus/engine';

const SOL = 'test/workflow-conditions';
const OP = 'test/workflow-conditions';

const act = (id: string, more: Partial<ActivityRawDef> = {}): ActivityRawDef => ({
  id, name: id, description: '', attributes: [], before_hook: null, after_hook: null, ...more,
});
const wf = (id: string, refs: (string | [string, string])[]): WorkflowRawDef => ({
  id, name: id, description: '',
  activities: refs.map((r) => (typeof r === 'string' ? { activity_ref: r } : { activity_ref: r[0], show_condition: r[1] })),
});

// `act_close` is shared: a job must be reported first, a quote need not be. It
// also carries its own condition, which holds for both.
const jobs = ['act_create_jobs', ['act_close', "context.record.report = 'done'"], ['act_get_jobs', "context.record.report = 'done'"]] as (string | [string, string])[];
const model: SolutionModel = {
  attributes: [],
  recordTypes: [
    { id: 'rt_jobs', name: 'Jobs', description: '', workflow_ref: 'wf_jobs', custom_fields: [{ key: 'status', type: 'text' }, { key: 'report', type: 'text' }] },
    { id: 'rt_quotes', name: 'Quotes', description: '', workflow_ref: 'wf_quotes', custom_fields: [{ key: 'status', type: 'text' }] },
  ],
  activities: [
    act('act_create_jobs', { record_map: 'CREATE' }),
    act('act_create_quotes', { record_map: 'CREATE' }),
    act('act_close', { show_condition: "context.record.status <> 'closed'" }),
    act('act_get_jobs', { record_map: 'GET', returns: 'records.jobs.select(id: id)' }),
  ],
  workflows: [
    wf('wf_jobs', jobs),
    wf('wf_quotes', [['act_create_quotes', 'false'], 'act_close']),
    wf('wf_app_close', ['act_close', 'act_get_jobs']),
  ],
};

let db: Db;
let appId: string;
const open = () => appRouter.createCaller({ db });
const offered = async (item: { recordId: string } | { typeId: string }, app?: string) =>
  (await open().page.activities({ operationId: OP, appId: app, items: [item] }))[0].map((a) => a.id);
const close = (recordId: string) => open().activities.run({ operationId: OP, activityId: 'act_close', recordId });

beforeAll(async () => {
  db = await createDb();
  await ensureSolution(db, SOL, 'Workflow conditions');
  await putModel(db, SOL, model);
  await ensureOperation(db, OP, SOL, 'Workflow conditions');
  await open().pages.put({ solutionId: SOL, path: 'pages/close', def: { workflowId: 'wf_app_close' } });
  await open().pages.publish({ solutionId: SOL, path: 'pages/close', readme: 'v1' });
  ({ id: appId } = await open().apps.put({ operationId: OP, pageId: 'pages/close', label: 'Close', roleIds: [], definition: '{}' }));
  const record = (id: string, typeRef: string, customFields: Record<string, unknown>) => ({ operationId: OP, id, typeRef, customFields, activityHistory: [] });
  await db.insert(records).values([
    record('J1', 'rt_jobs', { status: 'open', report: 'none' }),
    record('J2', 'rt_jobs', { status: 'open', report: 'done' }),
    record('J3', 'rt_jobs', { status: 'closed', report: 'done' }),
    record('Q1', 'rt_quotes', { status: 'open' }),
  ]);
});

describe('a condition on a record type\'s workflow, with no app', () => {
  it('decides what is offered, per record type, beside the activity\'s own', async () => {
    expect(await offered({ recordId: 'J1' })).toEqual(['act_create_jobs']);
    expect(await offered({ recordId: 'J2' })).toEqual(['act_create_jobs', 'act_close']);
    expect(await offered({ recordId: 'J3' })).toEqual(['act_create_jobs']); // its own condition fails
    expect(await offered({ recordId: 'Q1' })).toEqual(['act_close']);
  });

  it('decides what runs', async () => {
    await expect(close('J1')).rejects.toThrow(/not available/);
    await expect(close('J2')).resolves.toMatchObject({ status: 'done' });
    await expect(close('J3')).rejects.toThrow(/not available/);
    await expect(close('Q1')).resolves.toMatchObject({ status: 'done' });
  });

  it('applies to a CREATE, on its button and its run', async () => {
    expect(await offered({ typeId: 'rt_jobs' })).toEqual(['act_create_jobs']);
    expect(await offered({ typeId: 'rt_quotes' })).toEqual([]);
    await expect(open().activities.run({ operationId: OP, activityId: 'act_create_quotes' })).rejects.toThrow(/not available/);
    await expect(open().activities.run({ operationId: OP, activityId: 'act_create_jobs' })).resolves.toMatchObject({ status: 'done' });
  });

  it('applies to a GET and to the values a form starts with', async () => {
    const get = (recordId: string) => open().activities.query({ operationId: OP, activityId: 'act_get_jobs', recordId });
    await expect(get('J1')).rejects.toThrow(/not available/);
    await expect(get('J2')).resolves.toHaveProperty('data');
    const values = (recordId: string) => open().activities.activityValues({ operationId: OP, activityId: 'act_close', recordId });
    await expect(values('J1')).rejects.toThrow(/not available/);
    await expect(values('J2')).resolves.toMatchObject({ id: 'J2' });
  });
});

describe('through an app, only its page\'s list decides', () => {
  it('leaves the record type\'s workflow\'s condition out, and keeps the activity\'s own', async () => {
    expect(await offered({ recordId: 'J1' }, appId)).toEqual(['act_close']);
    expect(await offered({ recordId: 'J3' }, appId)).toEqual([]);
    await expect(open().activities.run({ operationId: OP, appId, activityId: 'act_close', typeId: 'rt_jobs', recordId: 'J1' }))
      .resolves.toMatchObject({ status: 'done' });
  });
});

describe('checked at model save', () => {
  it('against the record types pointing at the workflow, not every type the activity is on', async () => {
    // `report` is a job's field only: fine on wf_jobs (saved above), not on wf_quotes.
    await expect(open().model.putWorkflow({ solutionId: SOL, def: wf('wf_quotes', ['act_create_quotes', ['act_close', "context.record.report = 'done'"]]) }))
      .rejects.toThrow(/wf_quotes' → 'act_close' condition/);
  });

  it('on a workflow nothing uses yet', async () => {
    await expect(open().model.putWorkflow({ solutionId: SOL, def: wf('wf_spare', [['act_close', "context.record.status = 'open'"]]) })).resolves.toEqual({ ok: true });
    expect((await getSolutionModel(db, SOL)).workflows.find((w) => w.id === 'wf_spare')?.activities[0].show_condition).toBe("context.record.status = 'open'");
    await expect(open().model.putWorkflow({ solutionId: SOL, def: wf('wf_spare', [['act_close', 'context.record.(']]) })).rejects.toThrow();
  });
});
