// services.users.add (docs/PUBLIC_ACCESS.md §11): a hook adds a person to the
// operation, with the roles it names beside any they hold, in the activity's transaction —
// and a visitor who becomes a user is a visitor no longer.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { createDb, type Db } from '../src/db/client';
import { addOpUser, appointOpAdmin, createOperation, ensureOrg, ensureSolution, expireUser, getUser, inviteUser, isOpUser, putModel, putUserRoles, setUserStatus } from '../src/host';
import { appRouter, type AppContext } from '../src/router';
import { createDbRolesResolver } from '../src/auth';
import { publicAccess, records, userRoles } from '../src/db/schema';
import { sha256 } from '../src/visitors';
import { settleMessageSends } from '../src/services/messages';
import type { OutgoingEmail } from '../src/services/email';
import type { ActivityHistoryEntry, ActivityRawDef, ContextUser, SolutionModel } from '@fluxus/engine';

const SOL = 'test/becoming';
const OP = 'test/becoming';
const ORG = 'bayside';

const act = (id: string, record_map: ActivityRawDef['record_map'], attrs: string[], after_hook: string | null = null): ActivityRawDef => ({
  id, name: id, description: '', record_map, attributes: attrs.map((attribute_ref) => ({ attribute_ref })), before_hook: null, after_hook,
});
const ADD = `services.users.add({ email: context.record.access_email, name: 'Ann', roleIds: ['role_client'] })`;
const activities = [
  act('act_create', 'CREATE', ['access_email', 'note']),
  act('act_join', 'CREATE', ['access_email', 'note'], ADD),
  act('act_accept', 'UPDATE', ['note'], ADD),
  act('act_fails', 'UPDATE', ['note'], `${ADD}\nfail('no')`),
  // Starts the one that adds them.
  act('act_outer', 'UPDATE', ['note'], `context.record.addActivity('act_accept', { note: 'n' })`),
  act('act_mail', 'UPDATE', ['note'], `services.notify.email({ to: context.record.access_email, subject: 'Welcome', body: 'Sign in:\n\n' + services.users.signInLink() })`),
  // One email to each person who holds the role the form names.
  act('act_tell', 'UPDATE', ['note'], `for each address in services.users.withRole(attributes.note) {
    services.notify.email({ to: address, subject: 'Days off', body: 'n' })
  }`),
  // The role to give comes from the form, for the mistakes.
  act('act_role', 'UPDATE', ['note'], `services.users.add({ email: context.record.access_email, roleIds: [attributes.note] })`),
];
const workflow = (id: string) => ({ id, name: id, description: '', activities: activities.map((a) => ({ activity_ref: a.id })) });
const config: SolutionModel = {
  access: { roles: [{ id: 'role_client', name: 'Client' }, { id: 'role_staff', name: 'Staff' }] },
  attributes: ['access_email', 'note'].map((key) => ({ key, label: key, description: '', type: 'text' as const })),
  recordTypes: [{
    id: 'rt_enquiries', name: 'Enquiries', description: '', workflow_ref: 'wf_enquiries',
    custom_fields: [{ key: 'note', type: 'text' }, { key: 'access_email', type: 'text' }], access: { read: ['role_staff', 'role_client'] },
  }],
  activities,
  workflows: [workflow('wf_enquiries'), workflow('wf_public')],
};

let db: Db;
let appId: string;
let sent: OutgoingEmail[] = [];
const boss: ContextUser = { id: 'u-boss', name: 'Boss', email: 'boss@example.com', roles: [] };
const base = (): AppContext => ({
  db, roles: createDbRolesResolver(db), authConfigured: true, runtimeUrl: 'https://run.example',
  captcha: { verify: async () => true },
  emailSender: { send: async (email) => { sent.push(email); return { messageId: `m${sent.length}`, attempts: 1 }; } },
});
const visitor = (accessToken?: string) => appRouter.createCaller({ ...base(), anonymous: true, accessToken: accessToken ?? null });
const as = (user: ContextUser) => appRouter.createCaller({ ...base(), user });

async function confirmed(email: string): Promise<string> {
  const { publicAccessId } = await visitor().publicAccess.sendCode({ appId, activityId: 'act_create', attributes: { access_email: email, note: 'n' }, captchaToken: 'ok' });
  await settleMessageSends();
  const code = /Your code is (\d{6})/.exec(sent.at(-1)!.body)![1];
  return (await visitor().publicAccess.openPage({ publicAccessId, code })).accessToken;
}
const run = (token: string, activityId: string, recordId?: string, attributes: Record<string, unknown> = { note: 'n' }) =>
  visitor(token).activities.run({ operationId: OP, appId, activityId, typeId: 'rt_enquiries', recordId, attributes });
/** The operation's code sign-in address. */
const CODE_SIGN_IN = 'https://run.example/?operation=test%2Fbecoming&sign-in=code';
/** A visitor in a session about their record. */
async function enquired(email: string) {
  const token = await confirmed(email);
  const { recordId } = await run(token, 'act_create', undefined, { access_email: email, note: 'n' });
  await settleMessageSends();
  return { token, recordId: recordId! };
}
const lastEntry = async (recordId: string) =>
  ((await db.select().from(records).where(and(eq(records.operationId, OP), eq(records.id, recordId))))[0].activityHistory as ActivityHistoryEntry[]).at(-1)!;
const rolesOf = async (email: string) => (await db.select().from(userRoles).where(and(eq(userRoles.operationId, OP), eq(userRoles.email, email)))).map((r) => r.roleIds);

beforeAll(async () => {
  db = await createDb();
  await ensureOrg(db, ORG, 'Bayside');
  await ensureSolution(db, SOL, 'Becoming', ORG);
  await putModel(db, SOL, config);
  await createOperation(db, { id: OP, solutionId: SOL, name: 'Bayside office', timeZone: 'Australia/Melbourne' });
  await inviteUser(db, { email: 'boss@example.com', orgId: ORG });
  await appointOpAdmin(db, { operationId: OP, email: 'boss@example.com', orgId: ORG });
  const open = appRouter.createCaller({ db });
  await open.pages.put({ solutionId: SOL, path: 'p', def: { workflowId: 'wf_public', record: { type: 'rt_enquiries' } } });
  await open.pages.publish({ solutionId: SOL, path: 'p', readme: 'test' });
  appId = (await as(boss).apps.put({ operationId: OP, pageId: 'p', label: 'Enquire', roleIds: ['sys_role_public'], definition: '{}' })).id;
});
beforeEach(() => { sent = []; });

describe('services.users.add', () => {
  it('adds the person to the org and the operation with the roles named, and records it on the entry', async () => {
    const { token, recordId } = await enquired('ann@example.com');
    await expect(run(token, 'act_accept', recordId)).resolves.toMatchObject({ status: 'done' });
    expect(await getUser(db, { email: 'ann@example.com', orgId: ORG })).toMatchObject({ name: 'Ann', status: 'invited' });
    expect(await isOpUser(db, { operationId: OP, email: 'ann@example.com', orgId: ORG })).toBe(true);
    expect(await rolesOf('ann@example.com')).toEqual([['role_client']]);
    expect((await lastEntry(recordId)).capturedAttributes.system_users).toEqual({ 'ann@example.com': ['role_client'] });
    // Signed in, they enter — in an organisation that is not the default one.
    const ann = as({ id: 'u-ann', name: 'Ann', email: 'ann@example.com', roles: [] });
    expect(await ann.me({ operationId: OP })).toMatchObject({ roles: ['role_client'], opAdmin: false });
    await expect(as({ id: 'u-no', name: 'No', email: 'nobody@example.com', roles: [] }).me({ operationId: OP })).rejects.toThrow(/not a user of operation/);
    await expect(ann.me({ operationId: 'no/such' })).rejects.toThrow(/not a user of operation/);
    // What signing in then looks up.
    expect(await createDbRolesResolver(db).runtimeRoles('ann@example.com', OP)).toEqual(['role_client']);
  });

  it('answers becameUser to the visitor whose activity did it, and to nobody else', async () => {
    const { token, recordId } = await enquired('ivy@example.com');
    expect(await run(token, 'act_mail', recordId)).not.toHaveProperty('becameUser');
    // An administrator adds them meanwhile: their session runs on.
    await inviteUser(db, { email: 'ivy@example.com', orgId: ORG });
    await addOpUser(db, { operationId: OP, email: 'ivy@example.com', orgId: ORG });
    expect(await run(token, 'act_mail', recordId)).not.toHaveProperty('becameUser');
    expect(await run(token, 'act_accept', recordId)).toMatchObject({ status: 'done', becameUser: 'ivy@example.com' });

    const joe = await confirmed('joe@example.com');
    expect(await run(joe, 'act_join', undefined, { access_email: 'joe@example.com', note: 'n' })).toMatchObject({ becameUser: 'joe@example.com' });
    const kim = await enquired('kim@example.com');
    expect(await run(kim.token, 'act_outer', kim.recordId)).toMatchObject({ becameUser: 'kim@example.com' });
  });

  it('ends their visitor session, saying why, and their link says to sign in', async () => {
    const { token, recordId } = await enquired('bea@example.com');
    const key = /access=([A-Za-z0-9_-]+)/.exec(sent.at(-1)!.body)![1];
    await run(token, 'act_accept', recordId);
    await expect(run(token, 'act_accept', recordId)).rejects.toThrow(/now a user of Bayside office — please sign in/);
    await expect(visitor(token).page.activities({ operationId: OP, appId, items: [{ recordId }] })).rejects.toThrow(/now a user/);
    await visitor().publicAccess.sendCode({ key, captchaToken: 'ok' });
    await settleMessageSends();
    expect(sent.at(-1)).toMatchObject({ to: 'bea@example.com', subject: 'Please sign in instead' });
    expect(sent.at(-1)!.body).toContain(CODE_SIGN_IN);
  });

  it('a create that makes its visitor a user gets no magic link', async () => {
    const token = await confirmed('cat@example.com');
    const { recordId } = await run(token, 'act_join', undefined, { access_email: 'cat@example.com', note: 'n' });
    await settleMessageSends();
    expect(await isOpUser(db, { operationId: OP, email: 'cat@example.com', orgId: ORG })).toBe(true);
    expect(sent.at(-1)!.subject).toBe('Your code');
    const [row] = await db.select().from(publicAccess).where(eq(publicAccess.sessionHash, sha256(token)));
    expect(row).toMatchObject({ recordId, keyHash: null });
  });

  it('a failed activity adds nobody, and leaves the session', async () => {
    const { token, recordId } = await enquired('dan@example.com');
    await expect(run(token, 'act_fails', recordId)).rejects.toThrow(/no/);
    expect(await getUser(db, { email: 'dan@example.com', orgId: ORG })).toBeNull();
    expect(await rolesOf('dan@example.com')).toEqual([]);
    await expect(run(token, 'act_accept', recordId)).resolves.toMatchObject({ status: 'done' });
  });

  it('takes only a plain address', async () => {
    const { token, recordId } = await enquired('hal@example.com');
    await db.update(records).set({ customFields: { access_email: 'x<staff@example.com>' } }).where(and(eq(records.operationId, OP), eq(records.id, recordId)));
    await expect(run(token, 'act_accept', recordId)).rejects.toThrow(/email/);
    expect(await getUser(db, { email: 'x<staff@example.com>', orgId: ORG })).toBeNull();
  });

  it('refuses Public user and a role the solution does not declare', async () => {
    const { token, recordId } = await enquired('eve@example.com');
    await expect(run(token, 'act_role', recordId, { note: 'sys_role_public' })).rejects.toThrow(/never granted to a person/);
    await expect(run(token, 'act_role', recordId, { note: 'role_nope' })).rejects.toThrow(/declares no role 'role_nope'/);
    expect(await getUser(db, { email: 'eve@example.com', orgId: ORG })).toBeNull();
  });

  it('someone already known keeps their name and the roles they hold, and gains the ones named, in one row', async () => {
    await inviteUser(db, { email: 'fay@example.com', name: 'Fay Hill', orgId: ORG });
    await putUserRoles(db, { operationId: OP, email: 'fay@example.com', roleIds: ['role_staff'] }); // as the Console saves
    const { token, recordId } = await enquired('fay@example.com');
    await run(token, 'act_accept', recordId);
    expect(await getUser(db, { email: 'fay@example.com', orgId: ORG })).toMatchObject({ name: 'Fay Hill' });
    expect(await rolesOf('fay@example.com')).toEqual([['role_staff', 'role_client']]);
  });

  it('someone an administrator has expired is refused', async () => {
    await inviteUser(db, { email: 'gus@example.com', orgId: ORG });
    await expireUser(db, { email: 'gus@example.com', orgId: ORG });
    const { token, recordId } = await enquired('gus@example.com');
    await expect(run(token, 'act_accept', recordId)).rejects.toThrow(/is expired in this organisation/);
  });

  it('model save checks it: in the after hook, without queue, its keys', async () => {
    const saving = (hook: string, where: 'after_hook' | 'before_hook' = 'after_hook') =>
      putModel(db, SOL, { ...config, activities: activities.map((a) => (a.id === 'act_accept' ? { ...a, after_hook: null, [where]: hook } : a)) });
    await expect(saving(`queue ${ADD}`)).rejects.toThrow(/without queue/);
    await expect(saving(ADD, 'before_hook')).rejects.toThrow(/after hook/);
    await expect(saving(`services.users.add({ email: 'a@b.c', roles: [] })`)).rejects.toThrow(/no key 'roles'|needs 'roleIds'/);
  });
});

describe('services.users.signInLink (CODE_SIGN_IN §6)', () => {
  it("is the operation's code sign-in address", async () => {
    const { token, recordId } = await enquired('lea@example.com');
    await run(token, 'act_mail', recordId);
    await settleMessageSends();
    expect(sent.at(-1)).toMatchObject({ subject: 'Welcome', body: `Sign in:\n\n${CODE_SIGN_IN}` });
  });

  it("fails the activity when the Runtime's address is not set", async () => {
    const { token, recordId } = await enquired('max@example.com');
    const unset = appRouter.createCaller({ ...base(), anonymous: true, accessToken: token, runtimeUrl: null });
    await expect(unset.activities.run({ operationId: OP, appId, activityId: 'act_mail', typeId: 'rt_enquiries', recordId, attributes: { note: 'n' } }))
      .rejects.toThrow(/FLUXUS_RUNTIME_URL/);
  });

  it('is for an after hook only, without queue', async () => {
    const saving = (change: Partial<ActivityRawDef>) =>
      putModel(db, SOL, { ...config, activities: activities.map((a) => (a.id === 'act_accept' ? { ...a, after_hook: null, ...change } : a)) });
    await expect(saving({ before_hook: `let a = services.users.signInLink()` })).rejects.toThrow(/after hook/);
    await expect(saving({ after_hook: `queue services.users.signInLink()` })).rejects.toThrow(/without queue/);
    await expect(saving({ show_condition: `services.users.signInLink() != ''` })).rejects.toThrow(/signInLink|after hook/i);
  });
});

describe('services.users.withRole (BOOKING §8.7)', () => {
  const ELSEWHERE = 'test/becoming-elsewhere';
  const give = async (email: string, roleIds: string[], operationId = OP) => {
    await inviteUser(db, { email, orgId: ORG });
    await addOpUser(db, { operationId, email, orgId: ORG });
    await putUserRoles(db, { operationId, email, roleIds });
  };
  async function told(note: string, about: string): Promise<string[]> {
    const { token, recordId } = await enquired(about);
    sent = [];
    await run(token, 'act_tell', recordId, { note });
    await settleMessageSends();
    return sent.map((email) => email.to as string).sort();
  }

  it('is the people who hold the role in this operation and can enter it', async () => {
    await db.delete(userRoles).where(eq(userRoles.operationId, OP));
    expect(await told('role_staff', 'w1@example.com')).toEqual([]);

    await createOperation(db, { id: ELSEWHERE, solutionId: SOL, name: 'Elsewhere', timeZone: 'Australia/Melbourne' });
    await give('staff-a@example.com', ['role_staff', 'role_client']);
    await give('staff-b@example.com', ['role_staff']);
    await give('client-only@example.com', ['role_client']);
    await give('paused@example.com', ['role_staff']);
    await setUserStatus(db, { email: 'paused@example.com', status: 'suspended', orgId: ORG });
    await give('elsewhere@example.com', ['role_staff'], ELSEWHERE);
    // A role with no entry to the operation, and an administrator who holds one.
    await inviteUser(db, { email: 'no-entry@example.com', orgId: ORG });
    await putUserRoles(db, { operationId: OP, email: 'no-entry@example.com', roleIds: ['role_staff'] });
    await putUserRoles(db, { operationId: OP, email: 'boss@example.com', roleIds: ['role_staff'] });

    expect(await told('role_staff', 'w2@example.com')).toEqual(['boss@example.com', 'staff-a@example.com', 'staff-b@example.com']);
  });

  it('refuses a role the solution does not declare, and Public user', async () => {
    const { token, recordId } = await enquired('w3@example.com');
    await expect(run(token, 'act_tell', recordId, { note: 'role_nobody' })).rejects.toThrow(/declares no role 'role_nobody'/);
    await expect(run(token, 'act_tell', recordId, { note: 'sys_role_public' })).rejects.toThrow(/never granted/);
  });

  it('is for an after hook only, without queue', async () => {
    const saving = (change: Partial<ActivityRawDef>) =>
      putModel(db, SOL, { ...config, activities: activities.map((a) => (a.id === 'act_accept' ? { ...a, after_hook: null, ...change } : a)) });
    await expect(saving({ before_hook: `let a = services.users.withRole('role_staff')` })).rejects.toThrow(/after hook/);
    await expect(saving({ after_hook: `queue services.users.withRole('role_staff')` })).rejects.toThrow(/without queue/);
  });
});
