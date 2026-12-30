// The operation's time zone on the server (OPERATION_TIME_ZONE §2): required
// and checked at creation, sent to the browser, and handed to every script,
// query and service that runs for the operation.

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SolutionModel } from '@fluxus/engine';
import { createDb, type Db } from '../src/db/client';
import { ensureOperation, ensureSolution, loadOperationHost, putModel } from '../src/host';
import { appRouter } from '../src/router';

const SOL = 'test/zones';
const MELBOURNE = 'test/zones-melbourne';
const PERTH = 'test/zones-perth';
const PUBLIC = 'sys_role_public';

const model = {
  attributes: [{ key: 'due', type: 'date', label: 'Due', description: '' }],
  recordTypes: [{
    id: 'rt_jobs', name: 'Jobs', description: '', workflow_ref: 'wf_jobs',
    custom_fields: [{ key: 'due', type: 'date', label: 'Due' }, { key: 'report', type: 'text', label: 'Report' }],
  }],
  activities: [
    { id: 'act_create_jobs', name: 'Create Job', description: '', record_map: 'CREATE', attributes: [{ attribute_ref: 'due' }] },
    {
      id: 'act_close_jobs', name: 'Close Job', description: '', record_map: 'UPDATE', attributes: [],
      show_condition: 'context.record.due <= now()',
      after_hook: "context.record.update({ due: context.record.due.addDays(1) })",
    },
    { id: 'act_print_jobs', name: 'Print Job', description: '', record_map: 'UPDATE', attributes: [], after_hook: "let pdf = services.pdf.render('tpl_job', { at: now() })" },
    { id: 'act_list_jobs', name: 'List Jobs', description: '', record_map: 'GET', attributes: [], returns: '{ due: records.jobs.where(due <= now()).count, today: now() }' },
  ],
  workflows: [{
    id: 'wf_jobs', name: 'Jobs', description: '',
    activities: ['act_create_jobs', 'act_close_jobs', 'act_print_jobs', 'act_list_jobs'].map((activity_ref) => ({ activity_ref })),
  }],
  templates: [{ id: 'tpl_job', name: 'Job', body: '<p>{{format at "d MMMM yyyy h:mm a"}}</p>' }],
} as unknown as SolutionModel;

let db: Db;
const printed: string[] = [];
const caller = () => appRouter.createCaller({
  db,
  pdfConverter: async (html: string) => { printed.push(html); return { bytes: new Uint8Array([37]), pages: 1 }; },
} as never);

beforeAll(async () => {
  db = await createDb();
  await ensureSolution(db, SOL, 'Zones');
  await putModel(db, SOL, model);
  await caller().operations.create({ id: MELBOURNE, solutionId: SOL, name: 'Melbourne', timeZone: 'Australia/Melbourne' });
  await caller().operations.create({ id: PERTH, solutionId: SOL, name: 'Perth', timeZone: 'Australia/Perth' });
});

afterEach(() => void vi.useRealTimers());

describe('creating an operation', () => {
  it('keeps its zone, and sends it to the browser', async () => {
    expect(await caller().operations.get({ operationId: PERTH })).toMatchObject({ timeZone: 'Australia/Perth' });
    expect((await caller().operations.list()).find((op) => op.id === MELBOURNE)).toMatchObject({ timeZone: 'Australia/Melbourne' });
  });

  it('refuses a missing zone, and a name nobody knows', async () => {
    const create = (timeZone?: string) => caller().operations.create({ id: 'test/none', solutionId: SOL, name: 'None', timeZone } as never);
    await expect(create()).rejects.toThrow(/timeZone/);
    for (const name of ['', 'Melbourne', 'Australia/Nowhere', '+10:00']) await expect(create(name)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(create('Australia/Nowhere')).rejects.toThrow("No time zone 'Australia/Nowhere'");
    await expect(caller().operations.get({ operationId: 'test/none' })).rejects.toThrow(/No operation/);
  });
});

describe("an operation's scripts", () => {
  // Half past midnight on 31 December in Melbourne; half past nine the evening before in Perth.
  const early = { toFake: ['Date' as const], now: new Date('2026-12-30T13:30:00Z') };
  const run = (operationId: string, activityId: string, recordId?: string, attributes = {}) =>
    caller().activities.run({ operationId, activityId, attributes, ...(recordId ? { recordId } : {}) } as never) as Promise<{ recordId: string }>;

  it('see the day change at midnight there: a condition, a hook, a query and a GET', async () => {
    vi.useFakeTimers(early);
    const { recordId } = await run(MELBOURNE, 'act_create_jobs', undefined, { due: '2026-12-31' });
    const west = await run(PERTH, 'act_create_jobs', undefined, { due: '2026-12-31' });

    const list = (operationId: string) => caller().activities.query({ operationId, activityId: 'act_list_jobs', attributes: {} } as never);
    expect(await list(MELBOURNE)).toMatchObject({ data: { due: 1, today: '2026-12-30T13:30:00.000Z' } });
    expect(await list(PERTH)).toMatchObject({ data: { due: 0 } });

    await expect(run(PERTH, 'act_close_jobs', west.recordId)).rejects.toThrow(/not available/);
    await run(MELBOURNE, 'act_close_jobs', recordId);
    const { store } = await loadOperationHost(db, MELBOURNE);
    expect((await store.getRecord(recordId)).customFields.due).toBe('2027-01-01');
  });

  it('answer the DSL Editor on its clock', async () => {
    vi.useFakeTimers(early);
    const ask = async (operationId: string, source: string) => (await caller().scripts.query({ operationId, source })).value;
    expect(await ask(MELBOURNE, "date('2026-12-31')")).toBe('2026-12-31');
    expect(await ask(MELBOURNE, 'now()')).toBe('2026-12-31T00:30:00');
    expect(await ask(PERTH, 'now()')).toBe('2026-12-30T21:30:00');
  });

  it('print dates in it', async () => {
    vi.useFakeTimers(early);
    for (const operationId of [MELBOURNE, PERTH]) {
      const { recordId } = await run(operationId, 'act_create_jobs', undefined, { due: '2026-12-31' });
      await run(operationId, 'act_print_jobs', recordId);
    }
    expect(printed).toEqual(['<p>31 December 2026 12:30 am</p>', '<p>30 December 2026 9:30 pm</p>']);
  });
});

describe('a public app', () => {
  it("opens with the operation's zone", async () => {
    await caller().pages.put({ solutionId: SOL, path: 'pages/enquire', def: { workflowId: 'wf_app' } });
    await putModel(db, SOL, {
      ...model,
      workflows: [...model.workflows, { id: 'wf_app', name: 'Enquire', description: '', activities: [{ activity_ref: 'act_list_jobs' }] }],
    } as unknown as SolutionModel);
    await caller().pages.publish({ solutionId: SOL, path: 'pages/enquire', readme: 'test' });
    const { id } = await caller().apps.put({ operationId: PERTH, pageId: 'pages/enquire', label: 'Enquire', roleIds: [PUBLIC], definition: '{}' });
    expect(await caller().publicAccess.open({ appId: id })).toMatchObject({ timeZone: 'Australia/Perth' });
  });
});
