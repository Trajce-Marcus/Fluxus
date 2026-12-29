// Reading a workflow (docs/WORKFLOW_VIEWER.md §4): one made-up model, a lending
// library, with a test for each rule. Nothing here runs an activity.

import { describe, expect, it } from 'vitest';
import { createWorkflowReading } from '../src/workflowReading';
import type { ReadingApp, ReadingSelection, WorkflowReading } from '../src/workflowReading';
import type { ActivityRawDef, AttributeDef, SolutionModel, WorkflowActivityRef } from '../src/types';

const act = (id: string, over: Partial<ActivityRawDef> = {}): ActivityRawDef => ({
  id: `act_${id}`, name: id, description: '', attributes: [], before_hook: null, after_hook: null, record_map: 'UPDATE', ...over,
});
const uses = (...refs: (string | [string, string])[]): WorkflowActivityRef[] =>
  refs.map((r) => (typeof r === 'string' ? { activity_ref: `act_${r}` } : { activity_ref: `act_${r[0]}`, show_condition: r[1] }));
const setStatus = (status: string) => `context.record.update({ status: '${status}' })`;

const LIBRARIAN = `'role_librarian' in context.user.roles`;
const MEMBER = `'role_member' in context.user.roles`;

const activities: ActivityRawDef[] = [
  act('request', { record_map: 'CREATE', show_condition: MEMBER, after_hook: setStatus('Requested') }),
  act('lend', { show_condition: `context.record.status = 'requested' and ${LIBRARIAN}`, before_hook: `if context.record.item.status <> 'Available' { fail('Not on the shelf') }`, after_hook: [setStatus('On loan'), `context.record.item.update({ status: 'Out' })`] as unknown as string }),
  act('renew', { show_condition: `context.record.status = 'On loan' and ${MEMBER}`, after_hook: `context.record.update({ renewals: 1 })` }),
  act('return', { show_condition: `context.record.status = 'On loan' and ${LIBRARIAN}`, after_hook: [setStatus('Returned'), `context.record.item.update({ status: 'Available' })`] as unknown as string }),
  act('cancel', { show_condition: `context.record.status = 'Requested'`, after_hook: setStatus('Cancelled') }),
  act('list_loans', { record_map: 'GET', returns: 'records.loans.count' }),
  act('add_item', { record_map: 'CREATE' }),
  act('withdraw', { show_condition: `context.record.status in ['Available', 'Lost']`, after_hook: setStatus('Withdrawn') }),
  act('delete_item', { record_map: 'DELETE', after_hook: `records.loans.create({ status: 'Never' })` }),
  act('join', { record_map: 'CREATE' }),
];

const attributes: AttributeDef[] = [];

function library(over: { activities?: ActivityRawDef[]; loans?: WorkflowActivityRef[]; attributes?: AttributeDef[]; functions?: SolutionModel['functions'] } = {}): SolutionModel {
  const replaced = new Map((over.activities ?? []).map((a) => [a.id, a]));
  const base = activities.map((a) => ({ ...(replaced.get(a.id) ?? a) }));
  const added = (over.activities ?? []).filter((a) => !activities.some((b) => b.id === a.id));
  return {
    attributes: over.attributes ?? attributes,
    activities: [...base, ...added],
    functions: over.functions,
    recordTypes: [
      { id: 'rt_items', name: 'Items', description: '', workflow_ref: 'wf_items', access: { read: ['role_librarian', 'role_member'] }, custom_fields: [{ key: 'status', type: 'text', default: 'Available' }] },
      { id: 'rt_members', name: 'Members', description: '', workflow_ref: 'wf_members', custom_fields: [{ key: 'name', type: 'text' }] },
      {
        id: 'rt_loans', name: 'Loans', description: '', workflow_ref: 'wf_loans', access: { read: ['role_librarian', 'role_member'] },
        custom_fields: [{ key: 'status', type: 'text' }, { key: 'renewals', type: 'number' }, { key: 'item', type: 'fk_ref', fk_record_type: 'rt_items' }, { key: 'renews', type: 'fk_ref', fk_record_type: 'rt_loans' }],
      },
    ],
    workflows: [
      { id: 'wf_items', name: 'Items', description: '', activities: uses('add_item', 'withdraw', 'delete_item') },
      { id: 'wf_members', name: 'Members', description: '', activities: uses('join') },
      { id: 'wf_loans', name: 'Loans', description: '', activities: over.loans ?? uses('request', 'lend', 'renew', 'return', 'cancel', 'list_loans', ...(added.map((a) => a.id.slice(4)))) },
      { id: 'wf_desk', name: 'Desk', description: '', activities: uses('lend', 'return', ['cancel', LIBRARIAN], 'list_loans') },
      { id: 'wf_my_loans', name: 'My loans', description: '', activities: uses('request', 'renew') },
    ],
    access: { roles: [{ id: 'role_librarian', name: 'Librarian' }, { id: 'role_member', name: 'Member' }] },
  } as SolutionModel;
}

const DESK: ReadingApp = { id: 'a1', label: 'Desk', pageId: 'pages/desk', roleIds: ['role_librarian'] };
const MY_LOANS: ReadingApp = { id: 'a2', label: 'My loans', pageId: 'pages/my-loans', roleIds: ['role_member'] };
const pageLists = [{ pageId: 'pages/desk', workflowId: 'wf_desk' }, { pageId: 'pages/my-loans', workflowId: 'wf_my_loans' }];

const read = (over: Parameters<typeof library>[0] = {}, apps: ReadingApp[] | null = [DESK, MY_LOANS]) =>
  createWorkflowReading({ model: library(over), pageLists, apps });

const listed = (r: WorkflowReading, on: Partial<ReadingSelection>, workflowId = 'wf_loans') =>
  [...r.listed(workflowId, { noRecord: false, statuses: {}, roleIds: [], ...on })].map((id) => id.slice(4));
const loans = (...keys: string[]) => ({ rt_loans: keys });
const names = (l: { activityId: string }[]) => l.map((x) => x.activityId.slice(4)).sort();
const made = (f: ReturnType<WorkflowReading['successors']>) => names(f.list.filter((x) => x.madePossible));
const also = (f: ReturnType<WorkflowReading['successors']>) => names(f.list.filter((x) => !x.madePossible));
/** What an extra activity on loans, with this after hook, leaves. */
const leaves = (hook: string, over: Partial<ActivityRawDef> = {}, more: Parameters<typeof library>[0] = {}) => {
  const e = read({ ...more, activities: [act('x', { after_hook: hook, ...over }), ...(more.activities ?? [])] }).effects('wf_loans', 'act_x');
  return { ...e, statuses: [...e.own.values.values()], unknown: [...e.own.unknown] };
};

describe('statuses (§4.1)', () => {
  it('come from hooks, in alphabetical order', () => {
    expect(read().statuses('wf_loans')[0]).toEqual({ typeId: 'rt_loans', typeName: 'Loans', statuses: ['Cancelled', 'On loan', 'Requested', 'Returned'] });
  });

  it('come from the default, from other records’ hooks and from conditions', () => {
    expect(read().statuses('wf_items')[0].statuses).toEqual(['Available', 'Lost', 'Out', 'Withdrawn']);
  });

  it('are one status whatever the capitals', () => {
    // `lend` tests 'requested', `request` sets 'Requested'.
    expect(read().statuses('wf_loans')[0].statuses.filter((s) => s?.toLowerCase() === 'requested')).toEqual(['Requested']);
  });

  it('include Blank, last, when a create leaves the field empty', () => {
    const r = read({ activities: [act('request', { record_map: 'CREATE' })] });
    expect(r.statuses('wf_loans')[0].statuses.at(-1)).toBeNull();
  });

  it('include what a form chooses from a plain list: the stored values', () => {
    const status: AttributeDef = { key: 'status', label: 'Status', type: 'select', type_config: { datasource: `[{ id: 'Lost', label: 'Gone missing' }, { id: 'Damaged', label: 'Damaged' }]` } } as AttributeDef;
    const x = act('report', { attributes: [{ attribute_ref: 'status', required: true }] });
    expect(read({ activities: [x], attributes: [status] }).statuses('wf_loans')[0].statuses).toEqual(expect.arrayContaining(['Lost', 'Damaged']));
  });

  it('have no group for a type without a status', () => {
    expect(read().statuses('wf_members')).toEqual([]);
  });
});

describe('whether it could run (§4.3)', () => {
  const withCondition = (show_condition: string) => read({ activities: [act('x', { show_condition })] }, null);
  const at = (condition: string, status: string) => listed(withCondition(condition), { statuses: loans(status) }).includes('x');

  it.each([
    [`context.record.status = 'on loan'`, true],
    [`context.record.status <> 'Requested'`, true],
    [`context.record.status in ['Returned', 'Cancelled']`, false],
    [`not (context.record.status = 'On loan')`, false],
    [`lower(context.record.status) like 'on%'`, true],
    [`context.record.renewals < 3`, true],
    [`context.record.renewals < 3 and context.record.status = 'Requested'`, false],
    [`context.record.renewals < 3 or context.record.status = 'Requested'`, true],
    [`context.record.status`, false],
    [`context.record.status = `, false],
    [`context.record.renewals < 3 and context.record.status`, false],
  ])('on loan: %s → %s', (condition, expected) => {
    expect(at(condition, 'on loan')).toBe(expected);
  });

  it('reads a create with no record', () => {
    const could = (show_condition: string) => listed(read({ activities: [act('x', { record_map: 'CREATE', show_condition })] }, null), { noRecord: true }).includes('x');
    expect(could('context.record is null')).toBe(true);
    expect(could(`context.record.status = 'On loan'`)).toBe(false);
  });

  it('reads the status of a record it points to', () => {
    const r = withCondition(`context.record.item.status = 'Available'`);
    expect(r.statuses('wf_loans').map((t) => t.typeId)).toEqual(['rt_loans', 'rt_items']);
    expect(listed(r, { statuses: { rt_items: ['available'] } })).toEqual(['x']);
    expect(listed(r, { statuses: { rt_items: ['out'] } })).toEqual([]);
  });

  it('tries a status on each of two records of one type', () => {
    const model = library({ activities: [act('x', { show_condition: `context.record.item.status = 'Out' and context.record.spare.status = 'Available'` })] });
    model.recordTypes[2].custom_fields.push({ key: 'spare', type: 'fk_ref', fk_record_type: 'rt_items' });
    const r = createWorkflowReading({ model, pageLists, apps: null });
    for (const status of ['out', 'available']) expect(listed(r, { statuses: { rt_items: [status] } })).toContain('x');
    expect(listed(r, { statuses: { rt_items: ['lost'] } })).not.toContain('x');
  });

  it('counts an activity shared by two types for both', () => {
    const model = library();
    model.workflows[0].activities.push({ activity_ref: 'act_cancel' });
    const r = createWorkflowReading({ model, pageLists, apps: null });
    expect(r.statuses('wf_items')[0].statuses).toContain('Cancelled');
    expect(names(r.predecessors('wf_items', 'act_cancel').list)).toContain('request');
  });

  it('leaves a pointed-to record of its own type open', () => {
    expect(at(`context.record.renews.status = 'Returned'`, 'requested')).toBe(true);
  });
});

describe('what the buttons list (§4.4)', () => {
  it('nothing on: everything', () => {
    expect(listed(read(), {})).toEqual(['request', 'lend', 'renew', 'return', 'cancel', 'list_loans']);
  });

  it('no record yet: the creates, and beside a status, both', () => {
    expect(listed(read(), { noRecord: true })).toEqual(['request']);
    expect(listed(read(), { noRecord: true, statuses: loans('requested') })).toEqual(['request', 'lend', 'cancel', 'list_loans']);
  });

  it('a status, and two of one type meaning either', () => {
    expect(listed(read(), { statuses: loans('on loan') })).toEqual(['renew', 'return', 'list_loans']);
    expect(listed(read(), { statuses: loans('on loan', 'requested') })).toEqual(['lend', 'renew', 'return', 'cancel', 'list_loans']);
  });

  it('statuses of two types must both hold, for an activity that looks at both', () => {
    const r = read({ activities: [act('x', { show_condition: `context.record.status = 'Requested' and context.record.item.status = 'Available'` })] });
    expect(listed(r, { statuses: { ...loans('requested'), rt_items: ['available'] } })).toContain('x');
    expect(listed(r, { statuses: { ...loans('requested'), rt_items: ['out'] } })).not.toContain('x');
    expect(listed(r, { statuses: { ...loans('requested'), rt_items: ['out'] } })).toContain('lend');
  });

  it('a role: what a person with only that role could do, through the apps', () => {
    expect(listed(read(), { roleIds: ['role_librarian'] })).toEqual(['lend', 'return', 'cancel', 'list_loans']);
    expect(listed(read(), { roleIds: ['role_member'] })).toEqual(['request', 'renew']);
  });

  it('two roles: one person holding both', () => {
    const r = read({ activities: [act('renew', { show_condition: `${MEMBER} and ${LIBRARIAN}` })] });
    expect(listed(r, { roleIds: ['role_member'] })).not.toContain('renew');
    expect(listed(r, { roleIds: ['role_member', 'role_librarian'] })).toContain('renew');
  });

  it('a status and a role: that person, at that status', () => {
    expect(listed(read(), { statuses: loans('on loan'), roleIds: ['role_member'] })).toEqual(['renew']);
  });
});

describe('ways in (§4.2)', () => {
  it('needs the right to read the type, except for a create or a visitor', () => {
    const model = library();
    model.recordTypes[2].access = { read: ['role_librarian'] };
    const visitors: ReadingApp = { ...MY_LOANS, id: 'a3', roleIds: ['sys_role_public'] };
    model.activities.find((a) => a.id === 'act_renew')!.show_condition = null;
    const r = createWorkflowReading({ model, pageLists, apps: [MY_LOANS, visitors] });
    expect(listed(r, { roleIds: ['role_member'] })).toEqual(['request']);
    expect(listed(r, { roleIds: ['sys_role_public'] })).toContain('renew');
    expect(r.offeredBy('act_renew')[0].roles[0]).toEqual({ roleId: 'role_member', name: 'Member', can: false, reason: 'cannot read Loans' });
  });

  it('lets an app run a search its forms call, though its page does not list it', () => {
    const status = { key: 'pick', label: 'Pick', type: 'list', type_config: { datasource: `invoke('act_find_items')` } } as AttributeDef;
    const model = library({ attributes: [status], activities: [act('find_items', { record_map: 'GET', returns: 'records.items.count' }), act('renew', { attributes: [{ attribute_ref: 'pick' }] })] });
    model.workflows[0].activities.push({ activity_ref: 'act_find_items' });
    const r = createWorkflowReading({ model, pageLists, apps: [DESK, MY_LOANS] });
    expect(r.offeredBy('act_find_items').map((o) => [o.app.label, o.roles[0].can])).toEqual([['My loans', true]]);
    expect(listed(r, { roleIds: ['role_member'] }, 'wf_items')).toEqual(['find_items']);
  });

  it('reads a GET with a record or without one', () => {
    const r = read({ activities: [act('list_loans', { record_map: 'GET', returns: '1', show_condition: 'context.record is null' })] });
    expect(r.offeredBy('act_list_loans')[0].roles[0].can).toBe(true);
    expect(listed(r, { roleIds: ['role_librarian'] })).toContain('list_loans');
  });

  it('says when a condition rules a role out', () => {
    const both = { ...DESK, roleIds: ['role_librarian', 'role_member'] };
    expect(read({}, [both]).offeredBy('act_lend')[0].roles).toEqual([
      { roleId: 'role_librarian', name: 'Librarian', can: true },
      { roleId: 'role_member', name: 'Member', can: false, reason: 'its condition rules it out' },
    ]);
  });

  it('counts only the page’s own apps on a page’s list, and every way in on a record type’s', () => {
    expect(listed(read(), { roleIds: ['role_librarian'] }, 'wf_my_loans')).toEqual([]);
    expect(listed(read({}, [DESK]), { statuses: loans('on loan') }, 'wf_my_loans')).toEqual([]);
    expect(listed(read({}, [DESK]), { statuses: loans('on loan') })).toContain('renew'); // the workbench
  });

  it('goes by the workflow on screen when the apps are not known', () => {
    expect(listed(read({}, null), { roleIds: ['role_member'] }, 'wf_desk')).toEqual(['list_loans']);
    expect(listed(read({}, null), { roleIds: ['role_librarian'] }, 'wf_desk')).toEqual(['lend', 'return', 'cancel', 'list_loans']);
  });

  it('ignores a page list that a record type points to', () => {
    const r = createWorkflowReading({ model: library(), pageLists: [{ pageId: 'pages/desk', workflowId: 'wf_loans' }], apps: [DESK] });
    expect(r.summary('wf_loans').pageIds).toEqual([]);
  });
});

describe('the role counts (§3.2)', () => {
  it('count the activities naming a role, in their own condition or this workflow’s', () => {
    expect(read().roles('wf_loans').map((r) => [r.name, r.count])).toEqual([['Librarian', 2], ['Member', 2], ['Public user', 0]]);
    expect(read().roles('wf_desk')[0].count).toBe(3);
  });
});

describe('what an activity does (§4.5)', () => {
  it('leaves the last status its hook sets', () => {
    expect(leaves(`${setStatus('Requested')}\n${setStatus('Returned')}`)).toMatchObject({ statuses: ['Returned'], own: { unchanged: false } });
  });

  it('may: one branch of an if, or both', () => {
    expect(leaves(`if context.record.renewals > 3 { ${setStatus('Lost')} }`)).toMatchObject({ statuses: ['Lost'], own: { unchanged: true } });
    expect(leaves(`if context.record.renewals > 3 { ${setStatus('Lost')} } else { ${setStatus('Returned')} }`)).toMatchObject({ statuses: ['Returned', 'Lost'], own: { unchanged: false } });
  });

  it('may: after an if that can return early, and inside a for each', () => {
    expect(leaves(`if context.record.renewals > 3 { return }\n${setStatus('Lost')}`).own.unchanged).toBe(true);
    expect(leaves(`for each i in records.items { ${setStatus('Lost')} }`).own.unchanged).toBe(true);
  });

  it('nothing is kept of a branch that refuses', () => {
    expect(leaves(`if context.record.renewals > 3 { ${setStatus('Lost')}\nfail('No') }\n${setStatus('Returned')}`)).toMatchObject({ statuses: ['Returned'], own: { unchanged: false } });
  });

  it('follows variables and iif, and says when a script works the status out', () => {
    expect(leaves(`let s = iif(context.record.renewals > 3, 'Lost', 'Returned')\ncontext.record.update({ status: s })`).statuses.sort()).toEqual(['Lost', 'Returned']);
    expect(leaves(`context.record.update({ status: context.record.item.name })`)).toMatchObject({ statuses: [], unknown: ['script'] });
  });

  it('a form: its values when they can be read, and Blank when not required', () => {
    const status = (datasource: string): AttributeDef[] => [{ key: 'status', label: 'Status', type: 'select', type_config: { datasource } } as AttributeDef];
    const form = (over: object) => ({ attributes: [{ attribute_ref: 'status', ...over }] });
    expect(leaves('', form({ required: true }), { attributes: status(`['Lost']`) })).toMatchObject({ statuses: ['Lost'], unknown: [] });
    expect(leaves('', form({}), { attributes: status(`['Lost']`) }).statuses).toEqual([null, 'Lost']);
    expect(leaves('', form({ required: true }), { attributes: status('records.items') })).toMatchObject({ statuses: [], unknown: ['form'] });
    expect(leaves('', form({ source: `'Lost'` }), { attributes: status('records.items') })).toMatchObject({ statuses: ['Lost'], unknown: [] });
  });

  it('a value an object or the form was given later is not known', () => {
    expect(leaves(`let o = { status: 'Lost' }\no.status = 'Found'\ncontext.record.update(o)`)).toMatchObject({ statuses: [], unknown: ['script'] });
    expect(leaves(`let o = { renewals: 1 }\nlet p = o\np.status = 'Found'\ncontext.record.update(o)`).unknown).toEqual(['script']);
    const outcome = [{ key: 'outcome', label: 'Outcome', type: 'list', type_config: { datasource: `['Lost']` } } as AttributeDef];
    const form = { attributes: [{ attribute_ref: 'outcome', required: true }] };
    const use = `context.record.update({ status: attributes.outcome })`;
    expect(leaves(use, form, { attributes: outcome }).statuses).toEqual(['Lost']);
    expect(leaves(`attributes.outcome = 'Found'\n${use}`, form, { attributes: outcome }).unknown).toEqual(['script']);
    expect(leaves(use, { ...form, before_hook: `attributes.outcome = 'Found'` }, { attributes: outcome }).unknown).toEqual(['script']);
  });

  it('a hidden question is blank to a script, and leaves the form’s own field alone', () => {
    const def = (key: string) => [{ key, label: key, type: 'list', type_config: { datasource: `['Lost']` } } as AttributeDef];
    const form = (key: string) => ({ attributes: [{ attribute_ref: key, required: true, show_condition: 'context.record.renewals > 1' }] });
    expect(leaves(`context.record.update({ status: attributes.outcome })`, form('outcome'), { attributes: def('outcome') })).toMatchObject({ statuses: [null, 'Lost'], own: { unchanged: false } });
    expect(leaves('', form('status'), { attributes: def('status') })).toMatchObject({ statuses: ['Lost'], own: { unchanged: true } });
  });

  it('an attribute fills only the field with exactly its key', () => {
    const attributes = [{ key: 'Status', label: 'Status', type: 'list', type_config: { datasource: `['Lost']` } } as AttributeDef];
    expect(leaves('', { attributes: [{ attribute_ref: 'Status', required: true }] }, { attributes })).toMatchObject({ statuses: [], own: { unchanged: true } });
  });

  it('a let inside a block ends with it', () => {
    expect(leaves(`let s = 'Lost'\nif context.record.renewals > 3 { let s = 'Found' }\ncontext.record.update({ status: s })`).statuses).toEqual(['Lost']);
    expect(leaves(`let s = 'Lost'\nif context.record.renewals > 3 { s = 'Found' }\ncontext.record.update({ status: s })`).statuses.sort()).toEqual(['Found', 'Lost']);
  });

  it('creates one for certain when both ways do', () => {
    expect(leaves(`if context.record.renewals > 3 { records.items.create({ status: 'Lost' }) } else { records.items.create({}) }`).created
      .map((r) => [r.typeId, [...r.outcomes.values.values()].sort(), r.certain])).toEqual([['rt_items', ['Available', 'Lost'], true]]);
  });

  it('creates, changes and deletes other records', () => {
    expect(leaves(`records.items.create({})\nif context.record.renewals > 3 { records.items.create({ status: 'Lost' }) }`).created
      .map((r) => [r.typeId, [...r.outcomes.values.values()], r.certain])).toEqual([['rt_items', ['Available'], true], ['rt_items', ['Lost'], false]]);
    expect(leaves(`context.record.item.update({ status: 'Out' })`).changed.map((r) => [r.typeId, [...r.outcomes.values.values()]])).toEqual([['rt_items', ['Out']]]);
    expect(leaves(`context.record.item.update({ name: 'x' })`).changed).toEqual([]);
    expect(leaves(`context.record.item.delete()`).deleted).toEqual([{ typeId: 'rt_items', certain: true }]);
    expect(leaves(`context.record.delete()`).ownDeleted).toBe('yes');
  });

  it('follows a loop, a query and a variable to the record type', () => {
    expect(leaves(`for each l in records.loans.where(item = context.record.item) { l.item.update({ status: 'Lost' }) }`).changed).toMatchObject([{ typeId: 'rt_items', certain: false }]);
    expect(leaves(`let i = records.items.first\ni.update({ status: 'Lost' })`).changed.map((r) => r.typeId)).toEqual(['rt_items']);
  });

  it('counts what a started activity does, with the values passed', () => {
    const status: AttributeDef[] = [{ key: 'status', label: 'Status', type: 'text' } as AttributeDef];
    const x = leaves(`context.record.addActivity('act_mark', { status: 'Lost' })`, {}, { attributes: status, activities: [act('mark', { attributes: [{ attribute_ref: 'status' }] })] });
    expect(x.started).toEqual([{ activityId: 'act_mark', certain: true }]);
    expect(x.statuses).toEqual(['Lost']);
  });

  it('says when a record cannot be worked out, or a function changes records', () => {
    expect(leaves(`let r = context.other\nr.update({ status: 'Lost' })`).unidentified).toBe('status');
    expect(leaves(`let r = context.other\nr.update({ name: 'x' })`).unidentified).toBe('other');
    const functions = [{ name: 'lose', body: `function lose(r) { r.update({ status: 'Lost' }) }` }] as unknown as SolutionModel['functions'];
    expect(leaves(`lose(context.record)`, {}, { functions })).toMatchObject({ unknown: ['script'], unidentified: 'status' });
  });

  it('a delete ends before its after hook', () => {
    expect(read().effects('wf_items', 'act_delete_item')).toMatchObject({ ownDeleted: 'yes', created: [] });
  });

  it('can refuse: fail in either hook, or in a function it calls', () => {
    const functions = [{ name: 'check', body: `function check(r) { if r.renewals > 3 { fail('Too many') } }` }] as unknown as SolutionModel['functions'];
    const r = read({ functions, activities: [act('x', { after_hook: 'check(context.record)' })] });
    expect(r.canRefuse('act_lend')).toEqual({ before: true, after: false });
    expect(r.canRefuse('act_x')).toEqual({ before: false, after: true });
    expect(r.functionsCalled('act_x')).toEqual(['check']);
  });
});

describe('predecessors and successors (§4.6)', () => {
  it('made possible, and also possible', () => {
    expect(made(read().successors('wf_loans', 'act_request'))).toEqual(['cancel', 'lend']);
    expect(made(read().successors('wf_loans', 'act_lend'))).toEqual(['renew', 'return']);
    const renew = read().successors('wf_loans', 'act_renew');
    expect([made(renew), also(renew)]).toEqual([[], ['renew', 'return']]);
  });

  it('reach activities on another record whose status it sets, in another workflow', () => {
    expect(made(read().successors('wf_loans', 'act_return'))).toEqual(['withdraw']);
  });

  it('reach activities on a record that points to it and tests its status', () => {
    const r = read({ activities: [act('x', { show_condition: `context.record.item.status = 'Withdrawn'` })] });
    expect(made(r.successors('wf_items', 'act_withdraw'))).toEqual(['x']);
  });

  it('reach activities on a child record of the same type', () => {
    const r = read({ activities: [act('x', { show_condition: `context.record.renews.status = 'Returned'` })] });
    expect(made(r.successors('wf_loans', 'act_return'))).toContain('x');
    expect(made(r.predecessors('wf_loans', 'act_x'))).toContain('return');
  });

  it('take the statuses one hook sets together', () => {
    const x = (itemStatus: string) => read({ activities: [act('x', { show_condition: `context.record.status = 'On loan' and context.record.item.status = '${itemStatus}'` })] });
    expect(names(x('Available').successors('wf_loans', 'act_lend').list)).not.toContain('x');
    expect(made(x('Out').successors('wf_loans', 'act_lend'))).toContain('x');
  });

  it('leave out an activity that can never be done, and what only it sets', () => {
    const repair = act('repair', { show_condition: `context.record.status = 'Damaged'`, after_hook: setStatus('Repaired') });
    const r = read({ activities: [repair, act('x', { show_condition: `context.record.status = 'Repaired'` })] });
    expect(r.successors('wf_loans', 'act_repair').list).toEqual([]);
    expect(r.statuses('wf_loans')[0].statuses).toEqual(expect.arrayContaining(['Damaged', 'Repaired'])); // still shown
    expect(names(r.predecessors('wf_loans', 'act_x').list)).toEqual([]);
    expect(r.summary('wf_loans').checks.filter((c) => c.kind === 'nobody-can').map((c) => c.activityId)).toEqual(['act_repair', 'act_x']);
    const unlisted = library({ activities: [act('orphan', { record_map: 'CREATE', after_hook: 'records.items.create({})' })], loans: uses('request') });
    expect(createWorkflowReading({ model: unlisted, pageLists, apps: null }).summary('wf_items').createdBy.map((c) => c.activityId)).toEqual(['act_add_item']);
  });

  it('are the same read backwards', () => {
    const p = read().predecessors('wf_loans', 'act_return');
    expect([made(p), also(p)]).toEqual([['lend'], ['renew']]);
  });

  it('never include a create, and a create has nothing before it', () => {
    const r = read();
    for (const a of activities) expect(names(r.successors('wf_loans', a.id).list)).not.toContain('request');
    expect(r.predecessors('wf_loans', 'act_request').list).toEqual([]);
  });

  it('nothing follows on a record its own activity deletes', () => {
    expect(read().successors('wf_items', 'act_delete_item').list).toEqual([]);
  });

  it('say when they cannot be listed in full', () => {
    const r = read({ activities: [act('x', { after_hook: `context.record.update({ status: context.record.item.name })` })] });
    expect(r.successors('wf_loans', 'act_x').incomplete).toBe(true);
    expect(r.successors('wf_loans', 'act_lend').incomplete).toBe(false);
    const item = read({ activities: [act('x', { after_hook: `context.record.item.update({ status: context.record.renewals })` })] });
    expect(item.predecessors('wf_items', 'act_withdraw').incomplete).toBe(true);
    expect(item.predecessors('wf_loans', 'act_return').incomplete).toBe(false);
  });
});

describe('the workflow itself (§3.5) and its checks (§4.7)', () => {
  const kinds = (r: WorkflowReading, workflowId = 'wf_loans') => r.summary(workflowId).checks.map((c) => [c.kind, c.activityId.slice(4)]);

  it('says what creates its records, what it creates, and where it ends', () => {
    const r = read({ activities: [act('x', { show_condition: `context.record.status = 'Returned'`, after_hook: `records.items.create({})` })] });
    expect(r.summary('wf_items').createdBy.map((c) => c.activityId)).toEqual(['act_add_item', 'act_x']);
    expect(r.summary('wf_loans').creates).toEqual([{ activityId: 'act_x', typeId: 'rt_items', certain: true }]);
    expect(r.summary('wf_loans').ends).toEqual([{ typeId: 'rt_loans', statuses: ['Cancelled', 'Returned'], setElsewhere: [] }]);
    expect(r.summary('wf_items').ends[0]).toEqual({ typeId: 'rt_items', statuses: ['Out', 'Withdrawn'], setElsewhere: ['act_lend', 'act_return'] });
  });

  it('gives a page’s apps and the record types it acts on', () => {
    expect(read().summary('wf_desk')).toMatchObject({ pageIds: ['pages/desk'], apps: [DESK], actsOn: ['rt_loans'] });
  });

  it('1: a status nothing sets', () => {
    expect(kinds(read(), 'wf_items')).toContainEqual(['status-never-set', 'withdraw']);
    expect(kinds(read())).toEqual([]);
  });

  it('2: a role the solution does not have, whatever its capitals', () => {
    const r = read({ activities: [act('renew', { show_condition: `'role_guest' in context.user.roles or 'ROLE_MEMBER' in context.user.roles` })] });
    expect(kinds(r)).toEqual([['unknown-role', 'renew']]);
  });

  it('3: an activity nobody can do, unless a hook starts it', () => {
    const lost = act('renew', { show_condition: `context.record.status = 'Lost'` });
    expect(kinds(read({ activities: [lost] }))).toContainEqual(['nobody-can', 'renew']);
    const started = act('return', { after_hook: `context.record.addActivity('act_renew', {})` });
    expect(kinds(read({ activities: [lost, started] }))).not.toContainEqual(['nobody-can', 'renew']);
  });

  it('4: an activity no app offers, on a record type’s workflow only', () => {
    expect(kinds(read({}, [DESK]))).toEqual([['no-app', 'request'], ['no-app', 'renew']]);
    expect(kinds(read({}, null))).toEqual([]);
    expect(kinds(read({}, []), 'wf_desk')).toEqual([]);
  });

  it('5: a script that cannot be read, and everything else still answers', () => {
    const r = read({ activities: [act('renew', { before_hook: 'if {', after_hook: { actions: [] } as unknown as string })] });
    expect(kinds(r)).toEqual([['unreadable', 'renew'], ['unreadable', 'renew']]);
    expect(listed(r, { statuses: loans('requested') })).toContain('lend');
  });

  it('3: counts the status of a record it points to', () => {
    const x = (status: string) => kinds(read({ activities: [act('x', { show_condition: `context.record.item.status = '${status}'` })] }, null)).filter(([kind]) => kind === 'nobody-can');
    expect(x('Damaged')).toEqual([['nobody-can', 'x']]);
    expect(x('Withdrawn')).toEqual([]);
  });

  it('3: flags nothing on a type none of whose statuses are known', () => {
    const model = library({ activities: [act('x', { after_hook: 'context.record.update({ status: context.record.renewals })' }), act('y', { show_condition: `context.record.status like 'Z%'`, after_hook: setStatus('Done') })], loans: uses('x', 'y') });
    const r = createWorkflowReading({ model, pageLists: [], apps: null });
    expect(kinds(r)).toEqual([]);
    expect(names(r.successors('wf_loans', 'act_x').list)).toEqual([]);
    expect(r.successors('wf_loans', 'act_y')).toEqual({ list: [{ activityId: 'act_x', madePossible: false }], incomplete: false });
    expect(r.predecessors('wf_loans', 'act_y').incomplete).toBe(true);
  });

  it('5: a function that cannot be read, named by what calls it', () => {
    const functions = [{ name: 'broken', body: 'function broken( {' }] as unknown as SolutionModel['functions'];
    const r = read({ functions, activities: [act('renew', { after_hook: 'broken()' })] });
    expect(kinds(r)).toContainEqual(['unreadable', 'renew']);
    expect(r.successors('wf_loans', 'act_renew').incomplete).toBe(true);
  });

  it('3: does not mind an update on a type whose status nothing sets', () => {
    const model = library({ activities: [act('request', { record_map: 'CREATE' }), act('x')], loans: uses('x', ['cancel', `context.record.status = 'Odd'`]) });
    expect(createWorkflowReading({ model, pageLists: [], apps: null }).summary('wf_loans').checks.map((c) => [c.kind, c.activityId])).not.toContainEqual(['nobody-can', 'act_x']);
  });

  it('skips 1 and 3 for a type whose statuses are not all known', () => {
    const r = read({ activities: [act('x', { show_condition: `context.record.status = 'Lost'`, after_hook: `context.record.update({ status: context.record.item.name })` })] });
    expect(kinds(r)).toEqual([['no-app', 'x']]);
    expect(r.summary('wf_loans').checksSkippedFor).toEqual(['rt_loans']);
  });
});
