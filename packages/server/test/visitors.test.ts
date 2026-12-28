// Public access Part 2 (docs/PUBLIC_ACCESS.md §7): visitor calls. A call with
// no sign-in token reaches only the visitor calls; everyone on a public app is
// a visitor, signed in or not; a visitor's session (a `public_access` row,
// made by Part 3's code — inserted directly here) reaches only its record.

import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createDb, type Db } from '../src/db/client';
import { addOpUser, appointOpAdmin, ensureOperation, ensureSolution, inviteUser, putModel, putUserRoles } from '../src/host';
import { appRouter, type AppContext } from '../src/router';
import { createDbRolesResolver } from '../src/auth';
import { publicAccess, records } from '../src/db/schema';
import { VISITOR_CALLS } from '../src/trpc';
import { sha256 } from '../src/visitors';
import { MemoryAdapter, type ActivityRawDef, type ContextUser, type SolutionModel } from '@fluxus/engine';

const SOL = 'test/visitors';
const OP = 'test/visitors';
const PUBLIC = 'sys_role_public';

const act = (id: string, record_map: ActivityRawDef['record_map'], attrs: string[] = [], extra: Partial<ActivityRawDef> = {}): ActivityRawDef => ({
  id, name: id, description: '', record_map, attributes: attrs.map((attribute_ref) => ({ attribute_ref })), before_hook: null, after_hook: null, ...extra,
});

const config: SolutionModel = {
  access: { roles: [{ id: 'role_staff', name: 'Staff' }] },
  attributes: [
    { key: 'access_email', label: 'Email', description: '', type: 'text' },
    { key: 'note', label: 'Note', description: '', type: 'text' },
  ],
  recordTypes: [
    {
      id: 'rt_enquiries', name: 'Enquiries', description: '', workflow_ref: 'wf_enquiries',
      custom_fields: [{ key: 'note', type: 'text' }, { key: 'access_email', type: 'text' }, { key: 'internal', type: 'text' }],
      access: { read: ['role_staff'] },
    },
    { id: 'rt_prices', name: 'Prices', description: '', workflow_ref: 'wf_prices', custom_fields: [{ key: 'amount', type: 'number' }], access: { read: ['role_staff'] } },
  ],
  activities: [
    act('act_create_enquiries', 'CREATE', ['access_email', 'note'], { after_hook: 'let secret = 1' }),
    act('act_note_enquiries', 'UPDATE', ['note']),
    act('act_staff_enquiries', 'UPDATE', ['note']),
    { ...act('act_get_enquiry', 'GET'), returns: 'context.record.note' },
    { ...act('act_list_prices', 'GET'), returns: 'records.prices.count', reads_all_records: true },
    { ...act('act_count_enquiries', 'GET'), returns: 'records.enquiries.count' },
    { ...act('act_costs_prices', 'GET'), returns: 'records.prices.count' },
  ],
  workflows: [
    { id: 'wf_enquiries', name: 'Enquiries', description: '', activities: ['act_create_enquiries', 'act_note_enquiries', 'act_staff_enquiries', 'act_get_enquiry', 'act_count_enquiries'].map((activity_ref) => ({ activity_ref })) },
    { id: 'wf_prices', name: 'Prices', description: '', activities: ['act_list_prices', 'act_costs_prices'].map((activity_ref) => ({ activity_ref })) },
    { id: 'wf_public', name: 'Public list', description: '', activities: ['act_create_enquiries', 'act_note_enquiries', 'act_get_enquiry', 'act_list_prices', 'act_costs_prices', 'act_count_enquiries'].map((activity_ref) => ({ activity_ref })) },
    { id: 'wf_staff', name: 'Staff list', description: '', activities: ['act_staff_enquiries', 'act_count_enquiries'].map((activity_ref) => ({ activity_ref })) },
  ],
};

let db: Db;
let publicApp: string;
let staffApp: string;
const boss: ContextUser = { id: 'u-boss', name: 'Boss', email: 'boss@example.com', roles: [] };
const staff: ContextUser = { id: 'u-staff', name: 'Staff', email: 'staff@example.com', roles: [] };

const base = (): AppContext => ({ db, roles: createDbRolesResolver(db), authConfigured: true });
/** A call with no sign-in token, optionally carrying a session token. */
const visitor = (accessToken?: string) => appRouter.createCaller({ ...base(), anonymous: true, accessToken: accessToken ?? null });
const as = (user: ContextUser, accessToken?: string) => appRouter.createCaller({ ...base(), user, accessToken: accessToken ?? null });

async function session(opts: { recordId?: string | null; expiresInMs?: number; appId?: string } = {}): Promise<string> {
  const token = randomUUID();
  await db.insert(publicAccess).values({
    operationId: OP, appId: opts.appId ?? publicApp, email: 'ann@example.com',
    recordId: opts.recordId ?? null, sessionHash: sha256(token),
    sessionExpiresAt: new Date(Date.now() + (opts.expiresInMs ?? 2 * 60 * 60 * 1000)),
  });
  return token;
}

beforeAll(async () => {
  db = await createDb();
  await ensureSolution(db, SOL, 'Visitors');
  await putModel(db, SOL, config);
  await ensureOperation(db, OP, SOL, 'Visitors');
  for (const email of ['boss@example.com', 'staff@example.com']) await inviteUser(db, { email });
  await appointOpAdmin(db, { operationId: OP, email: 'boss@example.com' });
  await addOpUser(db, { operationId: OP, email: 'staff@example.com' });
  await putUserRoles(db, { operationId: OP, email: 'staff@example.com', roleIds: ['role_staff'] });
  const open = appRouter.createCaller({ db });
  await open.pages.put({ solutionId: SOL, path: 'pages/enquire', def: { workflowId: 'wf_public', record: { type: 'rt_enquiries' }, exampleDefinition: '{}', roleIds: [PUBLIC] } });
  await open.pages.publish({ solutionId: SOL, path: 'pages/enquire', readme: 'test' });
  await open.pages.put({ solutionId: SOL, path: 'pages/staff', def: { workflowId: 'wf_staff' } });
  await open.pages.publish({ solutionId: SOL, path: 'pages/staff', readme: 'test' });
  publicApp = (await as(boss).apps.put({ operationId: OP, pageId: 'pages/enquire', label: 'Enquire', roleIds: [PUBLIC], definition: '{}' })).id;
  staffApp = (await as(boss).apps.put({ operationId: OP, pageId: 'pages/staff', label: 'Staff', roleIds: ['role_staff'], definition: '{}' })).id;
  await db.insert(records).values([
    { operationId: OP, id: 'E1', typeRef: 'rt_enquiries', customFields: { note: 'mine', access_email: 'ann@example.com', internal: 'x' }, activityHistory: [] },
    { operationId: OP, id: 'E2', typeRef: 'rt_enquiries', customFields: { note: 'theirs', access_email: 'bob@example.com', internal: 'y' }, activityHistory: [] },
    { operationId: OP, id: 'P1', typeRef: 'rt_prices', customFields: { amount: 10 }, activityHistory: [] },
  ]);
});

describe('who reaches what with no sign-in token (§7.1, §7.2)', () => {
  it('every procedure not marked visitor-callable refuses before any work', async () => {
    const caller = visitor() as unknown as Record<string, Record<string, (input: unknown) => Promise<unknown>>>;
    const paths = Object.keys((appRouter as unknown as { _def: { procedures: Record<string, unknown> } })._def.procedures);
    expect(paths.length).toBeGreaterThan(50);
    for (const path of paths.filter((p) => !VISITOR_CALLS.has(p))) {
      const parts = path.split('.');
      let fn: unknown = caller;
      for (const part of parts) fn = (fn as Record<string, unknown>)[part];
      await expect((fn as (input: unknown) => Promise<unknown>)({}), path).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    }
  });

  it('a visitor call naming no app, or an app that is not public, is refused — never the demo user', async () => {
    await expect(visitor().activities.query({ operationId: OP, activityId: 'act_list_prices', attributes: {} })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(visitor().activities.query({ operationId: OP, appId: staffApp, activityId: 'act_count_enquiries', attributes: {} })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(visitor().activities.query({ operationId: OP, appId: 'no-such-app', activityId: 'act_list_prices', attributes: {} })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });
});

describe('publicAccess.open (§7.2, §4 B)', () => {
  it('opens a public app by its id alone, with its page and only the model it needs', async () => {
    const opened = await visitor().publicAccess.open({ appId: publicApp });
    expect(opened).toMatchObject({ operationId: OP, solutionId: SOL, operationName: 'Visitors', app: { id: publicApp, label: 'Enquire', pageId: 'pages/enquire' }, page: { path: 'pages/enquire' } });
    // Authoring-only parts of the page stay behind.
    expect(opened.page.def).not.toHaveProperty('exampleDefinition');
    expect(opened.page.def).not.toHaveProperty('roleIds');
    const model = opened.model;
    expect(model.activities.map((a) => a.id).sort()).toEqual(['act_costs_prices', 'act_count_enquiries', 'act_create_enquiries', 'act_get_enquiry', 'act_list_prices', 'act_note_enquiries']);
    // Workflows trimmed to the list; fields trimmed to those used; no hooks, no access.
    expect(model.workflows.find((w) => w.id === 'wf_enquiries')?.activities.map((u) => u.activity_ref)).not.toContain('act_staff_enquiries');
    const enquiries = model.recordTypes.find((rt) => rt.id === 'rt_enquiries')!;
    expect(enquiries.custom_fields.map((f) => f.key).sort()).toEqual(['access_email', 'note']);
    expect(JSON.stringify(model)).not.toMatch(/after_hook|"access"|secret|reads_all_records|internal/);
    // Usable as a model.
    expect(() => new MemoryAdapter(model)).not.toThrow();
  });

  it('answers one "not available" for an app that is not public, missing or expired', async () => {
    await expect(visitor().publicAccess.open({ appId: staffApp })).rejects.toThrow(/This app is not available/);
    await expect(visitor().publicAccess.open({ appId: 'ghost' })).rejects.toThrow(/This app is not available/);
    const { id } = await as(boss).apps.put({ operationId: OP, pageId: 'pages/enquire', label: 'Old', roleIds: [PUBLIC], definition: '{}' });
    await as(boss).apps.expire({ operationId: OP, appId: id });
    await expect(visitor().publicAccess.open({ appId: id })).rejects.toThrow(/This app is not available/);
  });
});

describe('GETs for visitors (§4 A, §7.3)', () => {
  const q = (caller: ReturnType<typeof visitor>, activityId: string, recordId?: string) =>
    caller.activities.query({ operationId: OP, appId: publicApp, activityId, attributes: {}, ...(recordId ? { recordId } : {}) });

  it('a GET marked Reads all records needs no session', async () => {
    await expect(q(visitor(), 'act_list_prices')).resolves.toMatchObject({ data: 1 });
  });

  it('an unmarked GET is refused with no record', async () => {
    await expect(q(visitor(), 'act_count_enquiries')).rejects.toThrow(/does not read all records/);
  });

  it("an unmarked GET runs on the session's record, and on no other", async () => {
    const token = await session({ recordId: 'E1' });
    await expect(q(visitor(token), 'act_get_enquiry', 'E1')).resolves.toMatchObject({ data: 'mine' });
    await expect(q(visitor(token), 'act_get_enquiry', 'E2')).rejects.toThrow(/Record access denied/);
    await expect(q(visitor(), 'act_get_enquiry', 'E1')).rejects.toThrow(/session has ended/);
  });

  it("an unmarked GET of another record type is refused, even naming the session's record", async () => {
    const token = await session({ recordId: 'E1' });
    await expect(q(visitor(token), 'act_costs_prices', 'E1')).rejects.toThrow(/not in rt_enquiries's workflow/);
    await expect(q(visitor(token), 'act_list_prices', 'E1')).resolves.toMatchObject({ data: 1 });
  });

  it('a session before the enquiry exists reaches no record', async () => {
    const token = await session({ recordId: null });
    await expect(q(visitor(token), 'act_get_enquiry', 'E1')).rejects.toThrow(/Record access denied/);
  });

  it('an expired session, or one for another app, is no session', async () => {
    const expired = await session({ recordId: 'E1', expiresInMs: -1000 });
    await expect(q(visitor(expired), 'act_get_enquiry', 'E1')).rejects.toThrow(/session has ended/);
    const other = await session({ recordId: 'E1', appId: staffApp });
    await expect(q(visitor(other), 'act_get_enquiry', 'E1')).rejects.toThrow(/session has ended/);
  });

  it("a signed-in user on a public app is a visitor: their own roles are not used", async () => {
    // Staff read enquiries everywhere else — not here.
    await expect(as(staff).activities.query({ operationId: OP, appId: publicApp, activityId: 'act_count_enquiries', attributes: {} }))
      .rejects.toThrow(/does not read all records/);
    await expect(as(staff).activities.query({ operationId: OP, appId: publicApp, activityId: 'act_list_prices', attributes: {} }))
      .resolves.toMatchObject({ data: 1 });
    // Through their own app, as before.
    await expect(as(staff).activities.query({ operationId: OP, appId: staffApp, activityId: 'act_count_enquiries', attributes: {} }))
      .resolves.toMatchObject({ data: 2 });
  });
});

describe('activityValues and page.activities for visitors (§7.3)', () => {
  it("activityValues: the session's record only", async () => {
    const token = await session({ recordId: 'E1' });
    const values = (caller: ReturnType<typeof visitor>, recordId: string) =>
      caller.activities.activityValues({ operationId: OP, appId: publicApp, activityId: 'act_note_enquiries', recordId });
    await expect(values(visitor(token), 'E1')).resolves.toMatchObject({ id: 'E1', values: { note: 'mine' } });
    await expect(values(visitor(token), 'E2')).rejects.toThrow(/Record access denied/);
    await expect(values(visitor(), 'E1')).rejects.toThrow(/session has ended/);
  });

  it("page.activities: nothing with no record; the session's record offers its list's actions", async () => {
    const token = await session({ recordId: 'E1' });
    const ask = (caller: ReturnType<typeof visitor>, items: ({ recordId: string } | { typeId: string } | Record<string, never>)[]) =>
      caller.page.activities({ operationId: OP, appId: publicApp, items });
    await expect(ask(visitor(), [{}, { typeId: 'rt_enquiries' }])).resolves.toEqual([[], []]);
    const [mine, theirs] = await ask(visitor(token), [{ recordId: 'E1' }, { recordId: 'E2' }]);
    expect(mine.map((a) => a.id)).toEqual(['act_note_enquiries']);
    expect(theirs).toEqual([]);
    await expect(ask(visitor(), [{ recordId: 'E1' }])).rejects.toThrow(/session has ended/);
  });
});

describe('files for visitors (§2)', () => {
  it('presignGet needs no session; past the checks this test server has no blob store', async () => {
    await expect(visitor().files.presignGet({ solutionId: SOL, operationId: OP, appId: publicApp, key: 'k' })).rejects.toThrow(/not configured/);
    await expect(visitor().files.presignGet({ solutionId: 'other', operationId: OP, appId: publicApp, key: 'k' })).rejects.toThrow(/does not run solution/);
  });
});

describe('the table (§5)', () => {
  it('deleting the record deletes its row', async () => {
    await db.insert(records).values({ operationId: OP, id: 'E9', typeRef: 'rt_enquiries', customFields: {}, activityHistory: [] });
    await session({ recordId: 'E9' });
    const { eq } = await import('drizzle-orm');
    await db.delete(records).where(eq(records.id, 'E9'));
    const left = await db.select().from(publicAccess).where(eq(publicAccess.recordId, 'E9'));
    expect(left).toEqual([]);
  });
});
