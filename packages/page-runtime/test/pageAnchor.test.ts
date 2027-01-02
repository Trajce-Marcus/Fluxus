// How a page reaches the record it is about (DATA_THROUGH_ACTIVITIES step 3,
// PAGE_RECORD_DATA §3): the id the host was given, its data from the page's
// record GET — never the whole record.
//
// The client is a stub over a store that stands in for the server's, so these
// tests are about the resolution, not the wire. Note what the stub does NOT
// do: put anything in a local snapshot. Since 2026-08-16 the resolution asks
// the client for the record — a pages-only host connects with no records, and
// asking an empty snapshot whether the board exists yet would open a second
// board on every page open.

import { describe, expect, it, vi } from 'vitest';
import { MemoryAdapter, type ClientSolutionModel } from '@fluxus/engine';
import { pageRecordValue, resolvePageAnchor, startOpening } from '../src/pageAnchor';
import type { PageRuntime } from '../src/runtime';

const CONFIG: ClientSolutionModel = {
  attributes: [],
  recordTypes: [
    {
      id: 'rt_dispatch_boards',
      name: 'Dispatch Boards',
      description: 'One board per crew group — an app record, an ordinary type',
      workflow_ref: 'wf_dispatch_boards',
      custom_fields: [{ key: 'title', label: 'Title', description: 'What this board is', type: 'text' }],
    },
    {
      id: 'rt_notifications',
      name: 'Notifications',
      description: 'Raised by other workflows only',
      workflow_ref: 'wf_notifications',
      custom_fields: [],
    },
  ],
  activities: [
    {
      id: 'act_create_dispatch_boards',
      name: 'Open Dispatch Board',
      description: 'Bring the board into being',
      record_map: 'CREATE',
      attributes: [],
    },
  ],
  workflows: [
    {
      id: 'wf_dispatch_boards',
      name: 'Dispatch Boards',
      description: 'Board lifecycle',
      activities: [{ activity_ref: 'act_create_dispatch_boards' }],
    },
    {
      id: 'wf_notifications',
      name: 'Notifications',
      description: 'No way in from a page',
      activities: [],
    },
  ],
};

function harness() {
  // Stands in for the server's records, not for a browser snapshot.
  const server = new MemoryAdapter(CONFIG);
  const runActivity = vi.fn(async ({ activityId }: { activityId: string }) => {
    // What the server does, seen from the browser: the record exists
    // afterwards, and can be fetched by the id the run answered with.
    const created = server.createRecord('rt_dispatch_boards', { title: `via ${activityId}` });
    return { status: 'done' as const, warnings: [], recordId: created.id };
  });
  const fetchRecord = vi.fn(async (recordId: string) => server.getRecord(recordId));
  const fetchRecords = vi.fn(async (typeId: string) => server.getRecordTypeData(typeId));
  // The record GET, as the server answers it: whatever its `returns` built.
  let answer: unknown = { title: 'North', crew: { name: 'Ada' } };
  const query = vi.fn(async (_input: { activityId: string; recordId?: string }) => ({ data: answer, warnings: [] }));
  const runtime = {
    store: new MemoryAdapter(CONFIG), // the browser's own, deliberately empty
    client: { runActivity, fetchRecord, fetchRecords, query },
  } as unknown as PageRuntime;
  return { server, runtime, runActivity, fetchRecord, fetchRecords, query, answers: (a: unknown) => { answer = a; } };
}

const BOARD = { type: 'rt_dispatch_boards' } as const;

describe('resolvePageAnchor', () => {
  it('gives a pure view no record at all', async () => {
    const { runtime, runActivity } = harness();
    expect(await resolvePageAnchor(runtime, {})).toBeNull();
    expect(runActivity).not.toHaveBeenCalled();
  });

  it('opens the record named in the URL as its id alone when the page names no record GET', async () => {
    const { runtime, runActivity, fetchRecord, query } = harness();
    const record = await resolvePageAnchor(runtime, { record: BOARD }, 'B1');
    expect(record).toEqual({ id: 'B1', typeRef: 'rt_dispatch_boards', customFields: {}, activityHistory: [] });
    // Nothing of the record is fetched: no whole record reaches the browser.
    expect(fetchRecord).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
    expect(runActivity).not.toHaveBeenCalled();
  });

  it("runs the record GET on the record, and its answer is the record's data, as it came", async () => {
    const { runtime, fetchRecord, query } = harness();
    const record = await resolvePageAnchor(runtime, { record: { ...BOARD, recordGetActivityId: 'act_get_board' } }, 'B1');
    expect(query).toHaveBeenCalledExactlyOnceWith({ activityId: 'act_get_board', recordId: 'B1' });
    expect(record).toEqual({ id: 'B1', typeRef: 'rt_dispatch_boards', customFields: { title: 'North', crew: { name: 'Ada' } }, activityHistory: [] });
    expect(fetchRecord).not.toHaveBeenCalled();
  });

  it('a record GET answering null means the record is not available; anything but one object is an error', async () => {
    const { runtime, answers } = harness();
    const def = { record: { ...BOARD, recordGetActivityId: 'act_get_board' } };
    answers(null);
    await expect(resolvePageAnchor(runtime, def, 'B1')).rejects.toThrow(/not available/);
    answers([{ title: 'North' }]);
    await expect(resolvePageAnchor(runtime, def, 'B1')).rejects.toThrow(/must answer one object/);
    answers('North');
    await expect(resolvePageAnchor(runtime, def, 'B1')).rejects.toThrow(/must answer one object/);
  });

  it('expressions see the record as a plain object plus its id', () => {
    expect(pageRecordValue({ id: 'B1', typeRef: 'rt_dispatch_boards', customFields: { crew: { name: 'Ada' } }, activityHistory: [] }))
      .toEqual({ id: 'B1', crew: { name: 'Ada' } });
    expect(pageRecordValue(null)).toBeNull();
  });

  // A single record per operation, found or created at open (`instances:
  // 'one'`), went with apps Part 2 step 2: the operation's app does its job.
  it('refuses to guess which record the page meant', async () => {
    const { runtime, runActivity, fetchRecords } = harness();
    await expect(resolvePageAnchor(runtime, { record: BOARD })).rejects.toThrow(/open it with a record id/);
    expect(fetchRecords).not.toHaveBeenCalled();
    expect(runActivity).not.toHaveBeenCalled();
  });

  it('on a public app, opens with no record when none is named (PUBLIC_ACCESS §2)', async () => {
    const { runtime, query } = harness();
    (runtime.client as { visitor: boolean }).visitor = true;
    const def = { record: { ...BOARD, recordGetActivityId: 'act_get_board' } };
    expect(await resolvePageAnchor(runtime, def)).toBeNull();
    expect(query).not.toHaveBeenCalled();
    expect(await resolvePageAnchor(runtime, def, 'B1')).toMatchObject({ id: 'B1' });
  });

  it('refuses a record type the model does not have', async () => {
    const { runtime } = harness();
    await expect(resolvePageAnchor(runtime, { record: { type: 'rt_gone' } }, 'x'))
      .rejects.toThrow(/not a record type in this model/);
  });
});

// What a page starts as it opens (BOOKING §8.6). Whether it runs is the
// server's to decide; the browser only asks, once, and never without an app.
describe('startOpening', () => {
  const runtimeWith = (startOpening: () => Promise<string[]>, appId: string | null = 'app1') =>
    ({ client: { appId, startOpening } }) as unknown as PageRuntime;

  it('asks the server to start it', async () => {
    const ask = vi.fn(async () => []);
    expect(await startOpening(runtimeWith(ask), 'act_fill')).toEqual({ failure: null, warnings: [] });
    expect(ask).toHaveBeenCalledExactlyOnceWith('act_fill');
  });

  it("starts nothing when the page names nothing, or with no app open, as in the Console's preview", async () => {
    const ask = vi.fn(async () => []);
    expect(await startOpening(runtimeWith(ask), undefined)).toEqual({ failure: null, warnings: [] });
    expect(await startOpening(runtimeWith(ask, null), 'act_fill')).toEqual({ failure: null, warnings: [] });
    expect(ask).not.toHaveBeenCalled();
  });

  it('answers what went wrong instead of throwing, so the page still opens', async () => {
    expect(await startOpening(runtimeWith(async () => { throw new Error('The calendar could not be filled'); }), 'act_fill'))
      .toEqual({ failure: 'The calendar could not be filled', warnings: [] });
  });

  it('answers what its after hook said', async () => {
    expect(await startOpening(runtimeWith(async () => ['Only half the days were filled']), 'act_fill'))
      .toEqual({ failure: null, warnings: ['Only half the days were filled'] });
  });
});
