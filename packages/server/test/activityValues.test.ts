// What an activity needs to start on a record (PAGE_RECORD_DATA §4): the
// record's id and type, its fields matching the activity's attributes by key,
// file details filled, and labels for the records its references point to —
// with the same checks as running the activity, and nothing else of the record.

import { beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../src/db/client';
import { addOpUser, ensureOperation, ensureSolution, inviteUser, putModel, putUserRoles } from '../src/host';
import { appRouter } from '../src/router';
import { createDbRolesResolver } from '../src/auth';
import { attachments, records } from '../src/db/schema';
import type { ActivityRawDef, AttributeDef, ContextUser, SolutionModel, WorkflowRawDef } from '@fluxus/engine';

const SOL = 'test/activity-values';
const OP = 'test/activity-values';

const act = (id: string, attributes: string[], record_map?: 'UPDATE' | 'CREATE' | 'DELETE' | 'GET'): ActivityRawDef => ({
  id, name: id, description: '', ...(record_map ? { record_map } : {}), attributes: attributes.map((attribute_ref) => ({ attribute_ref })),
  before_hook: null, after_hook: null, ...(record_map === 'GET' ? { returns: 'records.jobs' } : {}),
});
const wf = (id: string, refs: (string | { activity_ref: string; show_condition?: string })[]): WorkflowRawDef => ({
  id, name: id, description: '', activities: refs.map((r) => (typeof r === 'string' ? { activity_ref: r } : r)),
});
const attr = (key: string, type: string, type_config?: Record<string, unknown>): AttributeDef => ({
  key, label: key, description: '', type, ...(type_config ? { type_config } : {}),
} as AttributeDef);

const config: SolutionModel = {
  access: { roles: [{ id: 'role_crew', name: 'Crew' }] },
  attributes: [
    attr('status', 'text'),
    attr('customer', 'reference', { field: 'rt_jobs.customer' }),
    attr('helpers', 'reference', { field: 'rt_jobs.helpers', multi: true }),
    attr('secret', 'reference', { field: 'rt_jobs.secret' }),
    attr('shot', 'photo'),
  ],
  functions: [],
  recordTypes: [
    {
      id: 'rt_jobs', name: 'Jobs', description: '', workflow_ref: 'wf_jobs', access: { read: ['role_crew'] },
      custom_fields: [
        { key: 'status', type: 'text' },
        { key: 'internal_note', type: 'text' },
        { key: 'customer', type: 'fk_ref', fk_record_type: 'rt_customers', fk_display_field: 'name' },
        { key: 'helpers', type: 'fk_ref', fk_record_type: 'rt_customers', fk_display_field: 'name' },
        { key: 'secret', type: 'fk_ref', fk_record_type: 'rt_secrets', fk_display_field: 'name' },
        { key: 'shot', type: 'photo' },
      ],
    },
    { id: 'rt_customers', name: 'Customers', description: '', workflow_ref: 'wf_customers', access: { read: ['role_crew'] }, custom_fields: [{ key: 'name', type: 'text' }] },
    { id: 'rt_secrets', name: 'Secrets', description: '', workflow_ref: 'wf_secrets', access: { read: [] }, custom_fields: [{ key: 'name', type: 'text' }] },
  ],
  activities: [
    act('act_update_jobs', ['status', 'customer', 'helpers', 'secret', 'shot'], 'UPDATE'),
    act('act_close_jobs', ['status'], 'UPDATE'),
    { ...act('act_hidden_jobs', ['status'], 'UPDATE'), show_condition: 'false' },
    act('act_create_jobs', ['status'], 'CREATE'),
    act('act_list_jobs', [], 'GET'),
    act('act_rename_customers', [], 'UPDATE'),
    act('act_unlisted_jobs', ['status'], 'UPDATE'),
  ],
  workflows: [
    wf('wf_jobs', ['act_update_jobs', 'act_close_jobs', 'act_hidden_jobs', 'act_create_jobs', 'act_list_jobs', 'act_unlisted_jobs']),
    wf('wf_customers', ['act_rename_customers']),
    wf('wf_secrets', []),
    wf('wf_app_jobs', ['act_update_jobs', 'act_close_jobs', 'act_hidden_jobs', 'act_create_jobs', 'act_list_jobs', 'act_rename_customers']),
  ],
};
const jobsList = wf('wf_app_jobs', [
  'act_update_jobs',
  { activity_ref: 'act_close_jobs', show_condition: "context.record.status = 'new'" },
  'act_hidden_jobs', 'act_create_jobs', 'act_list_jobs', 'act_rename_customers',
]);

const PHOTO = '0193f000-0000-7000-8000-000000000001';

let db: Db;
let appId: string;
const crew: ContextUser = { id: 'u-crew', name: 'Crew', email: 'crew@example.com', roles: [] };
const as = () => appRouter.createCaller({ db, user: crew, roles: createDbRolesResolver(db), authConfigured: true });
const open = () => appRouter.createCaller({ db });
const values = (activityId: string, recordId: string, app: string | undefined = appId) =>
  as().activities.activityValues({ operationId: OP, ...(app ? { appId: app } : {}), activityId, recordId });

beforeAll(async () => {
  db = await createDb();
  await ensureSolution(db, SOL, 'Activity values');
  await putModel(db, SOL, config);
  await ensureOperation(db, OP, SOL, 'Activity values');
  await open().pages.put({ solutionId: SOL, path: 'pages/job', def: { workflowId: 'wf_app_jobs' } });
  await open().pages.publish({ solutionId: SOL, path: 'pages/job', readme: 'v1' });
  await open().model.putWorkflow({ solutionId: SOL, def: jobsList });
  ({ id: appId } = await open().apps.put({ operationId: OP, pageId: 'pages/job', label: 'Job', roleIds: ['role_crew'], definition: '{}' }));
  await inviteUser(db, { email: 'crew@example.com' });
  await addOpUser(db, { operationId: OP, email: 'crew@example.com' });
  await putUserRoles(db, { operationId: OP, email: 'crew@example.com', roleIds: ['role_crew'] });
  await db.insert(attachments).values({
    id: PHOTO, storageKey: 'k/shot.jpg', name: 'shot.jpg', addedBy: 'crew@example.com', operationId: OP, size: 10, mime: 'image/jpeg', status: 'committed',
  });
  await db.insert(records).values([
    { operationId: OP, id: 'C1', typeRef: 'rt_customers', customFields: { name: 'Ada' }, activityHistory: [] },
    { operationId: OP, id: 'C2', typeRef: 'rt_customers', customFields: { name: 'Grace' }, activityHistory: [] },
    { operationId: OP, id: 'S1', typeRef: 'rt_secrets', customFields: { name: 'Hush' }, activityHistory: [] },
    {
      operationId: OP, id: 'J1', typeRef: 'rt_jobs',
      customFields: { status: 'new', internal_note: 'staff only', customer: 'C1', helpers: ['C1', 'C2'], secret: 'S1', shot: { id: PHOTO } },
      activityHistory: [{ activity_id: 'act_update_jobs', at: '2026-12-28T00:00:00Z', by: 'staff@example.com' }],
    },
    { operationId: OP, id: 'J2', typeRef: 'rt_jobs', customFields: { status: 'started' }, activityHistory: [] },
  ]);
});

describe('what it sends', () => {
  it("the record's id and type, and only the fields matching the activity's attributes", async () => {
    const answer = await values('act_update_jobs', 'J1');
    expect(answer.id).toBe('J1');
    expect(answer.typeRef).toBe('rt_jobs');
    expect(Object.keys(answer.values).sort()).toEqual(['customer', 'helpers', 'secret', 'shot', 'status']);
    expect(answer.values).not.toHaveProperty('internal_note');
    expect(answer).not.toHaveProperty('activityHistory');
    expect(answer).not.toHaveProperty('references');
  });

  it("an activity with fewer attributes gets fewer fields", async () => {
    const answer = await values('act_close_jobs', 'J1');
    expect(answer.values).toEqual({ status: 'new' });
    expect(answer.labels).toEqual([]);
  });

  it('file fields come with their details', async () => {
    const answer = await values('act_update_jobs', 'J1');
    expect(answer.values.shot).toMatchObject({ id: PHOTO, name: 'shot.jpg', mime: 'image/jpeg' });
  });

  // Whatever the caller may read (PUBLIC_ACCESS §10): reference fields are
  // not read-checked, for anyone.
  it('labels for single and multi-valued references, a record the caller may not read included', async () => {
    const answer = await values('act_update_jobs', 'J1');
    const byId = Object.fromEntries(answer.labels.map((l) => [l.id, l]));
    expect(byId.C1).toEqual({ id: 'C1', typeRef: 'rt_customers', field: 'name', label: 'Ada' });
    expect(byId.C2).toEqual({ id: 'C2', typeRef: 'rt_customers', field: 'name', label: 'Grace' });
    expect(byId.S1).toEqual({ id: 'S1', typeRef: 'rt_secrets', field: 'name', label: 'Hush' });
    expect(answer.labels).toHaveLength(3);
  });
});

describe('the same checks as running the activity', () => {
  it('refuses an activity not on the app\'s list', async () => {
    await expect(values('act_unlisted_jobs', 'J1')).rejects.toThrow(/not on the list of 'Job'/);
  });

  it("refuses when the record's type's workflow does not list the activity", async () => {
    await expect(values('act_rename_customers', 'J1')).rejects.toThrow(/not in rt_jobs's workflow/);
  });

  it("refuses when the activity's own condition fails", async () => {
    await expect(values('act_hidden_jobs', 'J1')).rejects.toThrow(/not available/);
  });

  it("refuses when the list item's condition fails, and answers while it passes", async () => {
    await expect(values('act_close_jobs', 'J1')).resolves.toMatchObject({ id: 'J1' });
    await expect(values('act_close_jobs', 'J2')).rejects.toThrow(/not available/);
  });

  it('refuses a record the caller may not read', async () => {
    await expect(values('act_rename_customers', 'S1')).rejects.toThrow(/Record access denied/);
  });

  it('refuses a CREATE or a GET, which start on no record', async () => {
    await expect(values('act_create_jobs', 'J1')).rejects.toThrow(/CREATE/);
    await expect(values('act_list_jobs', 'J1')).rejects.toThrow(/GET/);
  });

  it('with no app, answers an operation admin (the Console page preview)', async () => {
    await expect(open().activities.activityValues({ operationId: OP, activityId: 'act_update_jobs', recordId: 'J1' }))
      .resolves.toMatchObject({ id: 'J1' });
  });
});
