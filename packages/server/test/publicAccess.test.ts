// Public access Part 1 (docs/PUBLIC_ACCESS.md §6): the built-in role Public
// user, what a public app must satisfy at app save and page publish, the
// `reads_all_records` mark, and the index finding an app by id alone.

import { beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createDb, type Db } from '../src/db/client';
import { appointOpAdmin, ensureOperation, ensureSolution, getSolutionModel, inviteUser, putModel, putUserRoles } from '../src/host';
import { appRouter } from '../src/router';
import { createDbRolesResolver } from '../src/auth';
import { projectModel } from '../src/projection';
import type { ActivityRawDef, ContextUser, SolutionModel } from '@fluxus/engine';

const SOL = 'test/public-access';
const OP = 'test/public-access';
const PUBLIC = 'sys_role_public';

const act = (id: string, record_map: ActivityRawDef['record_map'], attrs: string[] = []): ActivityRawDef => ({
  id, name: id, description: '', record_map, attributes: attrs.map((attribute_ref) => ({ attribute_ref })), before_hook: null, after_hook: null,
});

const config: SolutionModel = {
  access: { roles: [{ id: 'role_staff', name: 'Staff' }] },
  attributes: [
    { key: 'access_email', label: 'Email', description: '', type: 'text' },
    { key: 'note', label: 'Note', description: '', type: 'text' },
  ],
  recordTypes: [
    { id: 'rt_enquiries', name: 'Enquiries', description: '', workflow_ref: 'wf_enquiries', custom_fields: [{ key: 'note', type: 'text' }], access: { read: ['role_staff'] } },
  ],
  activities: [
    act('act_create_enquiries', 'CREATE', ['access_email', 'note']),
    act('act_draft_enquiries', 'CREATE', ['note']),
    act('act_note_enquiries', 'UPDATE', ['note']),
    { ...act('act_list_enquiries', 'GET'), returns: 'records.enquiries' },
  ],
  workflows: [
    { id: 'wf_enquiries', name: 'Enquiries', description: '', activities: ['act_create_enquiries', 'act_draft_enquiries', 'act_note_enquiries', 'act_list_enquiries'].map((activity_ref) => ({ activity_ref })) },
    { id: 'wf_good', name: 'Good list', description: '', activities: ['act_create_enquiries', 'act_note_enquiries', 'act_list_enquiries'].map((activity_ref) => ({ activity_ref })) },
    { id: 'wf_bad', name: 'Bad list', description: '', activities: ['act_draft_enquiries'].map((activity_ref) => ({ activity_ref })) },
  ],
};

let db: Db;
const open = () => appRouter.createCaller({ db });
const boss: ContextUser = { id: 'u-boss', name: 'Boss', email: 'boss@example.com', roles: [] };
const as = (user: ContextUser) => appRouter.createCaller({ db, user, roles: createDbRolesResolver(db), authConfigured: true });

async function publish(path: string, workflowId: string, roleIds?: string[]): Promise<void> {
  await open().pages.put({ solutionId: SOL, path, def: { workflowId, ...(roleIds ? { roleIds } : {}) } });
  await open().pages.publish({ solutionId: SOL, path, readme: 'test' });
}
const app = (pageId: string, roleIds: string[]) => ({ operationId: OP, pageId, label: `App on ${pageId}`, roleIds, definition: '{}' });

beforeAll(async () => {
  db = await createDb();
  await ensureSolution(db, SOL, 'Public access');
  await putModel(db, SOL, config);
  await ensureOperation(db, OP, SOL, 'Public access');
  await inviteUser(db, { email: 'boss@example.com' });
  await appointOpAdmin(db, { operationId: OP, email: 'boss@example.com' });
  await publish('pages/good', 'wf_good', [PUBLIC]);
  await publish('pages/bad', 'wf_bad');
  await publish('pages/later', 'wf_good');
});

describe('a public app (§6.1, §6.2)', () => {
  it('Public user is accepted on an app though no solution declares it', async () => {
    const { id } = await as(boss).apps.put(app('pages/good', [PUBLIC]));
    await expect(as(boss).apps.get({ operationId: OP, appId: id })).resolves.toMatchObject({ roleIds: [PUBLIC] });
  });

  it('carries no other role', async () => {
    await expect(as(boss).apps.put(app('pages/good', [PUBLIC, 'role_staff']))).rejects.toThrow(/Public user is an app's only role/);
  });

  it("refuses a create activity on its list without access_email; activities about a record and GETs need none", async () => {
    await expect(as(boss).apps.put(app('pages/bad', [PUBLIC]))).rejects.toThrow(/'act_draft_enquiries' creates a record on a public app, so it needs the attribute 'access_email'/);
    // The same page is fine for a signed-in app.
    await expect(as(boss).apps.put(app('pages/bad', ['role_staff']))).resolves.toMatchObject({ id: expect.any(String) });
  });

  it("a page's default roles may hold Public user", async () => {
    await expect(open().pages.appDefaults({ solutionId: SOL, path: 'pages/good' })).resolves.toMatchObject({ roleIds: [PUBLIC] });
  });

  it("publishing refuses to give a public app a list it can't run", async () => {
    await as(boss).apps.put(app('pages/later', [PUBLIC]));
    await open().pages.put({ solutionId: SOL, path: 'pages/later', def: { workflowId: 'wf_bad' } });
    await expect(open().pages.publish({ solutionId: SOL, path: 'pages/later', readme: 'x' }))
      .rejects.toThrow(/'pages\/later' is the page of the public app "App on pages\/later": 'act_draft_enquiries' creates a record/);
  });

  it('an expired public app no longer holds its page back', async () => {
    const { id } = await as(boss).apps.put(app('pages/good', [PUBLIC]));
    const { apps } = await as(boss).apps.list({ operationId: OP });
    for (const a of apps.filter((x) => x.pageId === 'pages/good' && x.status === 'active')) await as(boss).apps.expire({ operationId: OP, appId: a.id });
    expect(id).toBeTruthy();
    await open().pages.put({ solutionId: SOL, path: 'pages/good', def: { workflowId: 'wf_bad' } });
    await expect(open().pages.publish({ solutionId: SOL, path: 'pages/good', readme: 'x' })).resolves.toMatchObject({ version: 2 });
  });
});

describe('Public user is never granted or read-listed (§6.1)', () => {
  it('is never granted to a person', async () => {
    await expect(putUserRoles(db, { operationId: OP, email: 'boss@example.com', roleIds: [PUBLIC] })).rejects.toThrow(/never granted to a person/);
    await expect(as(boss).userRoles.put({ operationId: OP, email: 'boss@example.com', roleIds: ['role_staff', PUBLIC] })).rejects.toThrow(/never granted/);
  });

  it('a solution may not declare it', async () => {
    await expect(open().model.putRole({ solutionId: SOL, def: { id: PUBLIC, name: 'Public' } })).rejects.toThrow(/built in — a solution does not declare it/);
  });

  it('is never on a record type\'s read list', async () => {
    const rt = config.recordTypes[0];
    await expect(open().model.putRecordType({ solutionId: SOL, def: { ...rt, access: { read: ['role_staff', PUBLIC] } } }))
      .rejects.toThrow(/record type 'rt_enquiries': Public user is never on a read list/);
  });

  it('is not among the roles an operation admin grants', async () => {
    const roles = await as(boss).userRoles.roles({ operationId: OP });
    expect(roles.map((r) => r.id)).not.toContain(PUBLIC);
  });
});

describe('reads_all_records (§6.3)', () => {
  it('is saved with a GET', async () => {
    await open().model.putActivity({ solutionId: SOL, def: { ...config.activities[3], reads_all_records: true } });
    const model = await getSolutionModel(db, SOL);
    expect(model.activities.find((a) => a.id === 'act_list_enquiries')?.reads_all_records).toBe(true);
  });

  it('belongs to GETs only', async () => {
    await expect(open().model.putActivity({ solutionId: SOL, def: { ...config.activities[2], reads_all_records: true } }))
      .rejects.toThrow(/'Reads all records' belongs to GET activities; this one is UPDATE/);
  });

  it('never reaches the browser', async () => {
    const projected = projectModel(await getSolutionModel(db, SOL), { roles: undefined, enforced: false });
    expect(projected.activities.some((a) => a.id === 'act_list_enquiries')).toBe(true);
    expect(JSON.stringify(projected)).not.toContain('reads_all_records');
  });
});

describe('finding an app by id alone (§6.4)', () => {
  it('has a partial index on records(id) for apps', async () => {
    const result = await db.execute(sql`SELECT indexdef FROM pg_indexes WHERE indexname = 'records_apps_id'`);
    const rows = (result as unknown as { rows: { indexdef: string }[] }).rows;
    expect(rows[0]?.indexdef).toMatch(/WHERE \(type_ref = 'rt_sys_apps'::text\)/);
  });
});
