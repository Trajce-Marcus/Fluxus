// A page's record GET (PAGE_RECORD_DATA §3), checked when the page is
// published: it exists, is a GET, is on the page's list and in the record
// type's workflow, and takes no
// required parameters — the page runs it with none when it opens.

import { beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../src/db/client';
import { ensureSolution, putModel } from '../src/host';
import { appRouter } from '../src/router';
import type { ActivityRawDef, SolutionModel, WorkflowRawDef } from '@fluxus/engine';

const SOL = 'test/record-get';

const act = (id: string, record_map?: ActivityRawDef['record_map'], attributes: ActivityRawDef['attributes'] = []): ActivityRawDef => ({
  id, name: id, description: '', ...(record_map ? { record_map } : {}), attributes, before_hook: null, after_hook: null,
  ...(record_map === 'GET' ? { returns: '{ status: context.record.status }' } : {}),
});
const wf = (id: string, refs: string[]): WorkflowRawDef => ({
  id, name: id, description: '', activities: refs.map((activity_ref) => ({ activity_ref })),
});

const config: SolutionModel = {
  access: { roles: [] },
  attributes: [
    { key: 'region', label: 'Region', description: '', type: 'text' },
    { key: 'note', label: 'Note', description: '', type: 'text' },
  ],
  recordTypes: [
    { id: 'rt_jobs', name: 'Jobs', description: '', workflow_ref: 'wf_jobs', custom_fields: [{ key: 'status', type: 'text' }] },
  ],
  activities: [
    act('act_get_job', 'GET', [{ attribute_ref: 'note' }]),
    act('act_get_by_region', 'GET', [{ attribute_ref: 'region', required: true }]),
    act('act_get_elsewhere', 'GET'),
    act('act_start_jobs', 'UPDATE'),
    act('act_get_unowned', 'GET'),
    act('act_fill_calendar'),
    { ...act('act_count_jobs', 'GET'), returns: 'records.jobs.count' },
    act('act_ask_first', undefined, [{ attribute_ref: 'note' }]),
    act('act_off_list'),
  ],
  workflows: [
    wf('wf_jobs', ['act_get_job', 'act_get_by_region', 'act_get_elsewhere', 'act_start_jobs']),
    wf('wf_app_job', ['act_get_job', 'act_get_by_region', 'act_start_jobs', 'act_get_unowned']),
  ],
};

let db: Db;
const open = () => appRouter.createCaller({ db });
const publishWith = async (recordGetActivityId: string) => {
  await open().pages.put({ solutionId: SOL, path: 'pages/job', def: { workflowId: 'wf_app_job', record: { type: 'rt_jobs', recordGetActivityId } } });
  return open().pages.publish({ solutionId: SOL, path: 'pages/job', readme: 'x' });
};

beforeAll(async () => {
  db = await createDb();
  await ensureSolution(db, SOL, 'Record GET');
  await putModel(db, SOL, config);
});

describe("publishing a page's record GET", () => {
  it('publishes a GET on the list whose parameters are all optional', async () => {
    await expect(publishWith('act_get_job')).resolves.toMatchObject({ version: expect.any(Number) });
  });

  it('refuses one that is not an activity, or not a GET', async () => {
    await expect(publishWith('act_ghost')).rejects.toThrow(/no such activity/);
    await expect(publishWith('act_start_jobs')).rejects.toThrow(/not a GET/);
  });

  it("refuses one not on the page's list", async () => {
    await expect(publishWith('act_get_elsewhere')).rejects.toThrow(/not on the page's list/);
  });

  it("refuses one not in the page's record type's workflow — it would be the app's own, refused a record", async () => {
    await expect(publishWith('act_get_unowned')).rejects.toThrow(/not in rt_jobs's workflow/);
  });

  it('refuses one on a page with no list', async () => {
    await open().pages.put({ solutionId: SOL, path: 'pages/no-list', def: { record: { type: 'rt_jobs', recordGetActivityId: 'act_get_job' } } });
    await expect(open().pages.publish({ solutionId: SOL, path: 'pages/no-list', readme: 'x' })).rejects.toThrow(/the page has no list/);
  });

  it('refuses one with a required parameter', async () => {
    await expect(publishWith('act_get_by_region')).rejects.toThrow(/requires region/);
  });
});

// What a page starts as it opens (BOOKING §8.6), checked when it is published:
// one of the app's own activities, on the page's list, asking for nothing.
describe('publishing what a page starts as it opens', () => {
  const publishStarting = async (openingActivityId: unknown) => {
    await open().pages.put({ solutionId: SOL, path: 'pages/opens', def: { workflowId: 'wf_app_job', openingActivityId } });
    return open().pages.publish({ solutionId: SOL, path: 'pages/opens', readme: 'x' });
  };

  beforeAll(async () => {
    // Only a list a page names may hold an app's own activities.
    await publishWith('act_get_job');
    await open().model.putWorkflow({
      solutionId: SOL,
      def: wf('wf_app_job', ['act_get_job', 'act_get_by_region', 'act_start_jobs', 'act_count_jobs', 'act_fill_calendar', 'act_ask_first']),
    });
  });

  it("publishes one of the app's own that asks for nothing", async () => {
    await expect(publishStarting('act_fill_calendar')).resolves.toMatchObject({ version: expect.any(Number) });
  });

  it('refuses one that is not an activity, not on the list, or on a page with no list', async () => {
    await expect(publishStarting('act_ghost')).rejects.toThrow(/no such activity/);
    await expect(publishStarting(7)).rejects.toThrow(/no such activity/);
    await expect(publishStarting('act_off_list')).rejects.toThrow(/not on the page's list/);
    await open().pages.put({ solutionId: SOL, path: 'pages/bare', def: { openingActivityId: 'act_fill_calendar' } });
    await expect(open().pages.publish({ solutionId: SOL, path: 'pages/bare', readme: 'x' })).rejects.toThrow(/the page has no list/);
  });

  it("refuses a record type's activity, a GET, and one that asks for something", async () => {
    await expect(publishStarting('act_start_jobs')).rejects.toThrow(/in rt_jobs's workflow/);
    await expect(publishStarting('act_count_jobs')).rejects.toThrow(/is a GET/);
    await expect(publishStarting('act_ask_first')).rejects.toThrow(/asks for attributes/);
  });
});
