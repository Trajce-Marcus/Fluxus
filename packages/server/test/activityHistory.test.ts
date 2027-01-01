// `page.activityHistory` (docs/ACTIVITY_HISTORY.md §8, "What the tests must
// show"). Everything is asked through the call itself, in an organisation that is
// not `default`, and "not shown" always means "not in the server's answer".

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createDb, type Db } from '../src/db/client';
import { addOpUser, appointOpAdmin, bindAuthUser, ensureOperation, ensureOrg, ensureSolution, expireUser, inviteUser, putModel, putUserRoles } from '../src/host';
import { appRouter, type AppContext } from '../src/router';
import { createDbRolesResolver } from '../src/auth';
import { attachments, operations, publicAccess, records } from '../src/db/schema';
import { sha256 } from '../src/visitors';
import type { ActivityHistoryEntry, ActivityRawDef, ContextUser, SolutionModel } from '@fluxus/engine';

const ORG = 'org-two';
const SOL = 'test/activity-history';
const OP = 'test/activity-history';
const PUBLIC = 'sys_role_public';

const act = (id: string, name: string, attrs: string[] = []): ActivityRawDef => ({
  id, name, description: '', record_map: 'UPDATE', attributes: attrs.map((attribute_ref) => ({ attribute_ref })), before_hook: null, after_hook: null,
});

const config: SolutionModel = {
  access: { roles: [{ id: 'role_admin', name: 'Admin' }, { id: 'role_inspector', name: 'Inspector' }] },
  attributes: [
    { key: 'note', label: 'Note', description: '', type: 'text' },
    { key: 'reason', label: 'Why', description: '', type: 'text' },
    { key: 'amount', label: 'Amount', description: '', type: 'decimal' },
    { key: 'due', label: 'Due', description: '', type: 'datetime' },
    { key: 'customer', label: 'Customer', description: '', type: 'reference', type_config: { field: 'rt_jobs.customer' } },
    { key: 'others', label: 'Others', description: '', type: 'reference', type_config: { fk_record_type: 'rt_customers', multi: true } },
    { key: 'papers', label: 'Papers', description: '', type: 'file', type_config: { multi: true } },
    { key: 'visit', label: 'Visit', description: '', type: 'composite', type_config: { attributes: [{ attribute_ref: 'note' }, { attribute_ref: 'reason' }] } },
  ] as SolutionModel['attributes'],
  recordTypes: [
    {
      id: 'rt_jobs', name: 'Jobs', description: '', workflow_ref: 'wf_jobs', access: { read: ['role_admin', 'role_inspector'] },
      custom_fields: [{ key: 'customer', type: 'fk_ref', fk_record_type: 'rt_customers', fk_display_field: 'name' }, { key: 'stage', type: 'text' }],
    },
    { id: 'rt_customers', name: 'Customers', description: '', workflow_ref: 'wf_customers', access: { read: ['role_admin'] }, custom_fields: [{ key: 'name', type: 'text' }, { key: 'phone', type: 'text' }] },
    { id: 'rt_ledgers', name: 'Ledgers', description: '', workflow_ref: 'wf_ledgers', access: { read: ['role_admin'] }, custom_fields: [{ key: 'note', type: 'text' }] },
  ],
  activities: [
    act('act_log_jobs', 'Log', ['note', 'amount', 'due', 'customer', 'others', 'papers', 'visit']),
    act('act_cancel_jobs', 'Cancel', ['reason']),
    act('act_secret_jobs', 'Secret', ['note']),
    act('act_retired_jobs', 'Retired', ['note', 'amount']), // in no workflow
    act('act_note_customers', 'Note', ['note']),
    act('act_note_ledgers', 'Note', ['note']),
  ],
  workflows: [
    { id: 'wf_jobs', name: 'Jobs', description: '', activities: ['act_log_jobs', 'act_cancel_jobs', 'act_secret_jobs'].map((activity_ref) => ({ activity_ref })) },
    { id: 'wf_customers', name: 'Customers', description: '', activities: [{ activity_ref: 'act_note_customers' }] },
    { id: 'wf_ledgers', name: 'Ledgers', description: '', activities: [{ activity_ref: 'act_note_ledgers' }] },
    { id: 'wf_page', name: 'Page', description: '', activities: ['act_log_jobs', 'act_cancel_jobs'].map((activity_ref) => ({ activity_ref })) },
  ],
};

const EXPRESSION = "iif('role_admin' in context.user.roles, ['act_log_jobs', 'act_cancel_jobs', 'act_gone_jobs', 'act_retired_jobs'], ['act_log_jobs'])";
const slot = (activities?: string, componentName = 'ActivityHistory') => ({
  componentName, staticConfig: {}, dynamicProps: { record: 'context.record.id' }, callbacks: {}, ...(activities === undefined ? {} : { serverProps: { activities } }),
});
const SLOTS = {
  main: slot(EXPRESSION),
  byRecord: slot("iif(context.record.stage = 'open', ['act_log_jobs'], [])"),
  byApp: slot('context.app.definition.shown'),
  byQuery: slot("iif(records.customers.count > 1, ['act_log_jobs'], [])"),
  blank: slot(),
  nothing: slot('null'),
  text: slot("'act_log_jobs'"),
  numbers: slot('[1, 2]'),
  fails: slot("context.record.stage.nothing('role_secret')"),
  other: slot(EXPRESSION, 'RecordActivities'),
};

let db: Db;
let app: string;
let publicApp: string;
const ann: ContextUser = { id: 'auth-ann', name: 'x', email: 'ann@example.com', roles: [] };
const nick: ContextUser = { id: 'auth-nick', name: 'x', email: 'nick@example.com', roles: [] };
const boss: ContextUser = { id: 'auth-boss', name: 'x', email: 'boss@example.com', roles: [] };
const base = (): AppContext => ({ db, roles: createDbRolesResolver(db), authConfigured: true });
const as = (user: ContextUser) => appRouter.createCaller({ ...base(), user });
const visitor = (accessToken: string) => appRouter.createCaller({ ...base(), anonymous: true, accessToken });

type Asked = { slotId?: string; recordId?: string; off?: string[]; search?: string; before?: string };
const ask = (user: ContextUser, asked: Asked = {}) =>
  as(user).page.activityHistory({ operationId: OP, appId: app, slotId: 'main', recordId: 'J1', ...asked });
const ids = async (user: ContextUser, asked?: Asked) => (await ask(user, asked)).entries.map((e) => e.id);

let at = 0;
const entry = (id: string, activityId: string, capturedAttributes: Record<string, unknown> = {}, extra: Partial<ActivityHistoryEntry> = {}): ActivityHistoryEntry => ({
  id, activityId, activityName: config.activities.find((a) => a.id === activityId)?.name ?? activityId, capturedAttributes,
  timestamp: new Date(Date.UTC(2026, 0, 1) + at++ * 60_000).toISOString(), ...extra,
});
const history = (entries: ActivityHistoryEntry[], recordId = 'J1') =>
  db.update(records).set({ activityHistory: entries }).where(eq(records.id, recordId));
/** The one entry of a record that has just this. */
const only = async (attributes: Record<string, unknown>, extra: Partial<ActivityHistoryEntry> = {}) => {
  await history([entry('e1', 'act_log_jobs', attributes, extra)]);
  return (await ask(ann)).entries[0];
};

beforeAll(async () => {
  db = await createDb();
  await ensureOrg(db, ORG, 'Org two');
  await ensureSolution(db, SOL, 'History', ORG);
  await putModel(db, SOL, config);
  await ensureOperation(db, OP, SOL, 'History');
  await db.update(operations).set({ orgId: ORG }).where(eq(operations.id, OP));
  for (const [email, name] of [['ann@example.com', 'Ann Admin'], ['nick@example.com', 'Nick'], ['boss@example.com', 'Boss'], ['left@example.com', 'Lee Left'], ['noname@example.com', null]] as const) {
    await inviteUser(db, { email, name, orgId: ORG });
  }
  await appointOpAdmin(db, { operationId: OP, email: 'boss@example.com', orgId: ORG });
  for (const [email, role] of [['ann@example.com', 'role_admin'], ['nick@example.com', 'role_inspector']]) {
    await addOpUser(db, { operationId: OP, email, orgId: ORG });
    await putUserRoles(db, { operationId: OP, email, roleIds: [role], orgId: ORG });
  }
  for (const who of ['ann', 'nick', 'left', 'noname']) await bindAuthUser(db, { email: `${who}@example.com`, authUserId: `auth-${who}` });
  await expireUser(db, { email: 'left@example.com', orgId: ORG });

  const open = appRouter.createCaller({ db });
  await open.pages.put({ solutionId: SOL, path: 'pages/job', def: { workflowId: 'wf_page', record: { type: 'rt_jobs' }, slotConfigs: SLOTS } });
  await open.pages.publish({ solutionId: SOL, path: 'pages/job', readme: 'test' });
  const definition = '{"shown":["act_cancel_jobs"]}';
  app = (await open.apps.put({ operationId: OP, pageId: 'pages/job', label: 'Job', roleIds: ['role_admin', 'role_inspector'], definition })).id;
  publicApp = (await open.apps.put({ operationId: OP, pageId: 'pages/job', label: 'Portal', roleIds: [PUBLIC], definition })).id;
  await db.insert(records).values([
    { operationId: OP, id: 'J1', typeRef: 'rt_jobs', customFields: { stage: 'open' }, activityHistory: [] },
    { operationId: OP, id: 'J2', typeRef: 'rt_jobs', customFields: { stage: 'closed' }, activityHistory: [] },
    { operationId: OP, id: 'C1', typeRef: 'rt_customers', customFields: { name: 'Mary Smith', phone: '0400 555 666' }, activityHistory: [] },
    { operationId: OP, id: 'C2', typeRef: 'rt_customers', customFields: { name: '', phone: '0400 555 777' }, activityHistory: [] },
    { operationId: OP, id: 'L1', typeRef: 'rt_ledgers', customFields: { note: '' }, activityHistory: [entry('l1', 'act_log_jobs', { note: 'ledger' })] },
  ]);
});

beforeEach(async () => {
  await history([
    entry('e1', 'act_log_jobs', { note: 'first visit' }),
    entry('e2', 'act_secret_jobs', { note: 'zebra' }),
    entry('e3', 'act_cancel_jobs', { reason: 'rained out' }),
    entry('e4', 'act_log_jobs', { note: 'second visit', system_log: 'quokka' }, { warnings: ['wombat'] }),
  ]);
});

describe('which entries (§2, §5)', () => {
  it('each person gets what the expression says for them, newest first', async () => {
    expect(await ids(ann)).toEqual(['e4', 'e3', 'e1']);
    expect(await ids(nick)).toEqual(['e4', 'e1']);
  });

  it('an unlisted activity, what the platform writes and accepted warnings are not in the answer', async () => {
    const answer = JSON.stringify(await ask(ann));
    for (const word of ['zebra', 'act_secret_jobs', 'system_log', 'quokka', 'wombat']) expect(answer).not.toContain(word);
  });

  it('and a search for a word only there finds nothing', async () => {
    for (const search of ['zebra', 'quokka', 'wombat', 'Secret']) expect(await ids(ann, { search })).toEqual([]);
    expect(await ids(nick, { search: 'rained' })).toEqual([]);
  });

  it('reads the stored record, the app and the records', async () => {
    expect(await ids(ann, { slotId: 'byRecord' })).toEqual(['e4', 'e1']);
    expect(await ids(ann, { slotId: 'byRecord', recordId: 'J2' })).toEqual([]);
    expect(await ids(ann, { slotId: 'byApp' })).toEqual(['e3']);
    expect(await ids(ann, { slotId: 'byQuery' })).toEqual(['e4', 'e1']);
  });

  it('blank or null shows nothing', async () => {
    for (const slotId of ['blank', 'nothing']) expect(await ask(ann, { slotId })).toEqual({ entries: [], more: false, activities: [] });
  });

  it('a failure, or anything but a list of texts, is an error that does not quote the expression', async () => {
    for (const slotId of ['text', 'numbers', 'fails']) {
      const err = await ask(ann, { slotId }).then(() => null, (e: Error) => e);
      expect(err?.message, slotId).toMatch(/could not be shown/);
      expect(err?.message).not.toContain('role_secret');
    }
  });

  it('a slot that is gone, or holds another component, says the page has changed', async () => {
    for (const slotId of ['nowhere', 'other', 'constructor']) await expect(ask(ann, { slotId })).rejects.toThrow('This page has changed. Please reload it.');
  });
});

describe('who may ask (§5)', () => {
  it('a record of a type the caller may not read, and an app\'s own record, are refused', async () => {
    await expect(ask(nick, { recordId: 'L1' })).rejects.toThrow('Record access denied');
    await expect(ask(ann, { recordId: app })).rejects.toThrow('Record access denied');
    expect(await ids(ann, { recordId: 'L1' })).toEqual(['l1']);
  });

  it('an app and an expression together are refused; with no app, only an operation admin may ask', async () => {
    await expect(as(ann).page.activityHistory({ operationId: OP, appId: app, slotId: 'main', recordId: 'J1', expression: "['act_secret_jobs']" })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    const preview = { operationId: OP, recordId: 'J1', expression: "['act_secret_jobs']" };
    await expect(as(ann).page.activityHistory(preview)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await as(boss).page.activityHistory(preview)).entries.map((e) => e.id)).toEqual(['e2']);
  });

  it('a visitor gets their session\'s record only', async () => {
    const token = randomUUID();
    await db.insert(publicAccess).values({ operationId: OP, appId: publicApp, email: 'cust@example.com', recordId: 'J1', sessionHash: sha256(token), sessionExpiresAt: new Date(Date.now() + 3_600_000) });
    const input = { operationId: OP, appId: publicApp, slotId: 'main' };
    expect((await visitor(token).page.activityHistory({ ...input, recordId: 'J1' })).entries.map((e) => e.id)).toEqual(['e4', 'e1']);
    await expect(visitor(token).page.activityHistory({ ...input, recordId: 'J2' })).rejects.toThrow();
  });

  it('the expression is in no page sent, signed in or public', async () => {
    const opened = await visitor(randomUUID()).publicAccess.open({ appId: publicApp }).catch(async () => appRouter.createCaller({ ...base(), anonymous: true }).publicAccess.open({ appId: publicApp }));
    const sent = await as(ann).apps.user({ operationId: OP });
    for (const answer of [opened, sent]) {
      const text = JSON.stringify(answer);
      expect(text).not.toContain('serverProps');
      expect(text).not.toContain('role_admin');
    }
    expect(JSON.stringify(opened)).toContain('context.record.id');
  });

  it('leaves no entry on the record', async () => {
    const before = await db.select().from(records).where(eq(records.id, 'J1'));
    await ask(ann);
    await ask(ann, { search: 'visit' });
    await ask(ann, { before: 'e4' });
    expect(await db.select().from(records).where(eq(records.id, 'J1'))).toEqual(before);
  });
});

describe('people (§4)', () => {
  it('every kind of author, by name only', async () => {
    const who: [string | undefined, string | null][] = [
      ['auth-ann', 'Ann Admin'], ['auth-left', 'Lee Left'], ['auth-noname', 'Unnamed user'], ['automation', 'Automation'],
      ['Nick@Example.com', 'Nick'], ['cust@example.com', 'Visitor'], ['visitor', 'Visitor'], ['auth-nobody', 'Unknown user'], ['demo', null], [undefined, null],
    ];
    await history(who.map(([author], i) => entry(`p${i}`, 'act_log_jobs', { note: 'n' }, { author })));
    const answer = await ask(ann);
    expect([...answer.entries].reverse().map((e) => e.person)).toEqual(who.map(([, name]) => name));
    const text = JSON.stringify(answer);
    for (const hidden of ['auth-', 'example.com', 'Example.com']) expect(text).not.toContain(hidden);
  });

  it('a person of another organisation only is unknown here', async () => {
    await inviteUser(db, { email: 'else@example.com', name: 'Elsewhere' });
    await bindAuthUser(db, { email: 'else@example.com', authUserId: 'auth-else' });
    expect((await only({ note: 'n' }, { author: 'auth-else' })).person).toBe('Unknown user');
  });

  it('the workbench\'s read answers them by id, a visitor by email', async () => {
    await history([entry('p1', 'act_log_jobs', {}, { author: 'auth-ann' }), entry('p2', 'act_log_jobs', {}, { author: 'cust@example.com' })]);
    const read = await as(boss).records.get({ operationId: OP, recordId: 'J1' });
    expect(read.people).toEqual({ 'auth-ann': 'Ann Admin', 'cust@example.com': 'cust@example.com' });
  });
});

describe('attributes (§3)', () => {
  const lines = async (attributes: Record<string, unknown>, extra?: Partial<ActivityHistoryEntry>) => (await only(attributes, extra)).lines;

  it('in the activity\'s order, then a hook\'s; blanks left out', async () => {
    expect(await lines({ extra: 'by hook', amount: 2400, note: 'hello', due: '' })).toEqual([
      { key: 'note', label: 'Note', type: 'text', value: 'hello' },
      { key: 'amount', label: 'Amount', type: 'decimal', value: 2400 },
      { key: 'extra', label: 'extra', type: null, value: 'by hook' },
    ]);
  });

  it('a value not provided carries its reason, in a composite too', async () => {
    expect(await lines({ visit: { note: 'ok' } }, { waived: { amount: 'no receipt', 'visit.reason': 'not asked' } })).toEqual([
      { key: 'amount', label: 'Amount', type: 'decimal', value: null, waived: 'no receipt' },
      { key: 'visit.note', label: 'Visit: Note', type: 'text', value: 'ok' },
      { key: 'visit.reason', label: 'Visit: Why', type: 'text', value: null, waived: 'not asked' },
    ]);
  });

  it('a composite its activity does not ask for has the model\'s labels', async () => {
    await history([entry('e1', 'act_cancel_jobs', { visit: { reason: 'late', note: 'by hook' } })]);
    expect((await ask(ann)).entries[0].lines.map((l) => [l.label, l.type])).toEqual([['Visit: Note', 'text'], ['Visit: Why', 'text']]);
  });

  it('references are names, several and inside a composite too', async () => {
    const got = await lines({ customer: 'C1', others: ['C1', 'C2', 'C9'], visit: { met: { targetType: 'rt_customers', id: 'C1' } } });
    expect(got.map((l) => [l.key, l.value])).toEqual([['customer', 'Mary Smith'], ['others', ['Mary Smith', 'Record', 'Deleted record']], ['visit.met', 'Mary Smith']]);
    expect(JSON.stringify(got)).not.toMatch(/"C\d"/);
  });

  it('a record a hook put in an attribute is its name, with none of its fields', async () => {
    const got = await lines({
      whole: { id: 'C1', type: 'rt_customers', fields: { name: 'Old name', phone: '0400 555 666' } },
      pointer: { targetType: 'rt_customers', id: 'C1' },
      several: [{ id: 'C1', type: 'rt_customers', fields: { phone: '0400 555 666' } }],
    });
    expect(got.map((l) => l.value)).toEqual(['Mary Smith', 'Mary Smith', ['Mary Smith']]);
    // As a GET answers them: flattened, alone, in a list, and inside another object.
    const flat = { id: 'C1', name: 'Old name', phone: '0400 555 666' };
    const fromGet = await lines({ one: flat, many: [flat, flat], within: { total: 1, rows: [flat] }, visit: flat, gone: { ...flat, id: 'C9' } });
    expect(fromGet.map((l) => [l.key, l.value])).toEqual([
      ['visit', 'Mary Smith'], ['one', 'Mary Smith'], ['gone', 'Deleted record'], ['many', ['Mary Smith', 'Mary Smith']],
      ['within.rows', ['Mary Smith']], ['within.total', 1],
    ]);
    expect(JSON.stringify(fromGet)).not.toMatch(/0400|Old name|C1|C9/);
    expect(await ids(ann, { search: '0400' })).toEqual([]);
    expect(JSON.stringify(got)).not.toMatch(/0400|Old name|C1/);
  });
});

describe('search, buttons and more (§3, §5, §6)', () => {
  it('finds by activity, person, text, number as saved, file name, reference name and reason, whatever the capitals', async () => {
    const [file] = await db.insert(attachments).values({ storageKey: 'k/1', name: 'Roof Plan.pdf', addedBy: 'auth-ann', operationId: OP, size: 1, mime: 'application/pdf', status: 'committed' }).returning({ id: attachments.id });
    await history([
      entry('s1', 'act_log_jobs', { note: 'Leaking gutter', amount: 2400, due: '2026-03-04T00:00:00Z', customer: 'C1', papers: [{ id: file.id }] }, { author: 'auth-ann', waived: { others: 'Nobody else there' } }),
      entry('s2', 'act_cancel_jobs', { reason: 'x' }),
    ]);
    for (const search of ['LOG', 'ann adm', 'gutter', '2400', 'roof plan', 'mary', 'nobody else']) expect(await ids(ann, { search }), search).toEqual(['s1']);
    await history([entry('s1', 'act_log_jobs', { extra: '2026-03-04 gate locked', moment: '2026-05-06T01:02:03.000Z' })]);
    expect(await ids(ann, { search: 'gate' })).toEqual(['s1']);
    expect(await ids(ann, { search: '2026-05' })).toEqual([]);
  });

  it('does not find a date, a number as written, or an id', async () => {
    const [file] = await db.insert(attachments).values({ storageKey: 'k/2', name: 'a.pdf', addedBy: 'auth-ann', operationId: OP, size: 1, mime: 'application/pdf', status: 'committed' }).returning({ id: attachments.id });
    await history([entry('s1', 'act_log_jobs', { amount: 2400, due: '2026-03-04T00:00:00Z', customer: 'C1', papers: [{ id: file.id }] }, { author: 'auth-ann' })]);
    for (const search of ['2,400', '2026-03', 'C1', file.id, 'auth-ann', 'k/2']) expect(await ids(ann, { search }), search).toEqual([]);
  });

  it('a button for each listed activity the record has, and none works when there is only one', async () => {
    expect((await ask(ann)).activities).toEqual([{ id: 'act_log_jobs', name: 'Log' }, { id: 'act_cancel_jobs', name: 'Cancel' }]);
    expect(await ids(ann, { off: ['act_log_jobs'] })).toEqual(['e3']);
    const none = await ask(ann, { off: ['act_log_jobs', 'act_cancel_jobs'] });
    expect([none.entries, none.activities.length]).toEqual([[], 2]);
    expect(await ids(nick, { off: ['act_log_jobs'] })).toEqual(['e4', 'e1']);
  });

  it('a deleted activity still shows, its button named by its newest entry', async () => {
    await history([entry('g1', 'act_gone_jobs', { note: 'a' }, { activityName: 'Old' }), entry('g2', 'act_gone_jobs', { note: 'b' }, { activityName: 'Newer' }), entry('g3', 'act_log_jobs')]);
    const answer = await ask(ann);
    expect(answer.activities).toContainEqual({ id: 'act_gone_jobs', name: 'Newer' });
    expect(answer.entries.map((e) => e.name)).toEqual(['Log', 'Newer', 'Old']);
  });

  it('an activity no longer in any workflow is not a deleted one', async () => {
    await history([entry('r1', 'act_retired_jobs', { amount: 1, note: 'a' }, { activityName: 'Saved name' }), entry('r2', 'act_log_jobs')]);
    const answer = await ask(ann);
    expect(answer.activities).toContainEqual({ id: 'act_retired_jobs', name: 'Retired' });
    expect([answer.entries[1].name, answer.entries[1].lines.map((l) => l.key)]).toEqual(['Saved name', ['note', 'amount']]);
  });

  it('20 at a time, neither repeating nor skipping when an activity is done in between', async () => {
    const same = '2026-02-02T00:00:00.000Z'; // newest first is by place, not time
    const many = Array.from({ length: 45 }, (_, i) => entry(`m${i}`, i % 3 === 0 ? 'act_secret_jobs' : 'act_log_jobs', { note: `visit ${i}` }, { timestamp: same }));
    const expected = many.filter((e) => e.activityId === 'act_log_jobs').map((e) => e.id).reverse();
    for (const search of [undefined, 'visit']) {
      await history(many);
      const first = await ask(ann, { search });
      expect([first.entries.length, first.more]).toEqual([20, true]);
      await history([...many, entry('new', 'act_log_jobs', { note: 'visit new' })]);
      const second = await ask(ann, { search, before: first.entries[19].id });
      expect([second.entries.length, second.more]).toEqual([10, false]);
      expect([...first.entries, ...second.entries].map((e) => e.id)).toEqual(expected);
    }
  });
});
