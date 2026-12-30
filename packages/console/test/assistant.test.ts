// The assistant's Console half (docs/AI_ASSISTANT.md §2, §3): what is checked,
// shown and saved.

import { beforeEach, describe, expect, it } from 'vitest';
import { openLibrary, proposes, reviews, says } from './world';

let w: Awaited<ReturnType<typeof openLibrary>>;
beforeEach(async () => { w = await openLibrary(); });
const EDIT = 'act_edit_items';
const edited = async (over: object) => ({ put: { activities: [{ ...(await w.activity(EDIT)), ...over }] } });
/** A condition on a status nothing sets: it saves, and the viewer's checks object. */
const FAULTY = { show_condition: "context.record.status = 'Nowhere'" };

describe('a proposal', () => {
  it('is saved by Approve and put back by Undo', async () => {
    const { name } = await w.activity(EDIT);
    w.replies.push(proposes(await edited({ name: 'Amend' })), says('ok'));
    await w.assistant.send('Rename it');
    expect((await w.activity(EDIT)).name).toBe(name);
    const { id } = w.last();
    await w.assistant.approve(id);
    expect([w.proposal().state, (await w.activity(EDIT)).name]).toEqual(['approved', 'Amend']);
    await w.assistant.undo(id);
    expect([w.proposal().state, (await w.activity(EDIT)).name]).toEqual(['undone', name]);
    await w.assistant.send('Thanks');
    expect(w.sent(-1)).toContain('They undid the change');
  });

  it('goes back when it cannot be saved, three times', async () => {
    const bad = proposes(await edited({ show_condition: 'context.record.nothing = 1' }));
    w.replies.push(bad, bad, bad, bad);
    await w.assistant.send('Change it');
    expect(w.asked).toHaveLength(4);
    expect(w.sent(1)).toContain("no field 'nothing'");
    expect(w.last()).toMatchObject({ from: 'trouble', text: expect.stringContaining('could not make a change') });
  });

  it('goes back when a record type would have no workflow', async () => {
    const type = { id: 'rt_holds', name: 'Holds', description: '', custom_fields: [] };
    w.replies.push(proposes({ put: { recordTypes: [{ ...type, workflow_ref: 'wf_holds' }] } }), proposes({ delete: { workflows: ['wf_loans'] } }), says('stuck'));
    await w.assistant.send('Add holds');
    expect(w.sent(1)).toContain("workflow_ref 'wf_holds' is not one");
    expect(w.sent(2)).toContain("record type 'rt_loans'");
  });

  it('goes back once for a problem it adds, and is then shown with it', async () => {
    const faulty = proposes(await edited(FAULTY));
    w.replies.push(faulty, faulty);
    await w.assistant.send('Change it');
    expect(w.asked).toHaveLength(2);
    expect(w.proposal()).toMatchObject({ state: 'open', problems: expect.arrayContaining([expect.stringContaining('Nowhere')]) });
  });

  it('is not blamed for old faults by renaming an activity or a record type', async () => {
    const items = (await w.saved()).recordTypes.find((t) => t.id === 'rt_items')!;
    w.replies.push(proposes({ put: { recordTypes: [{ ...items, name: 'Stock' }], activities: [{ ...(await w.activity('act_repair_items')), name: 'Mend' }] } }));
    await w.assistant.send('Rename them');
    expect(w.asked).toHaveLength(1);
    expect(w.proposal().problems).toEqual([]);
  });

  it('shows only what differs, whatever order it is written in', async () => {
    const { attributes, ...rest } = await w.activity(EDIT);
    const turned = attributes.map((a) => Object.fromEntries(Object.entries(a).reverse()));
    w.replies.push(proposes({ put: { activities: [{ ...rest, attributes: turned, name: 'Amend' }] } }));
    await w.assistant.send('Rename it');
    expect(w.panel()).toContain('as-part-name">name<');
    expect(w.panel()).not.toContain('as-part-name">attributes<');
  });
});

describe('a description being edited', () => {
  it('leaves nothing to approve when the old words are typed back', async () => {
    const loans = await w.workflow('wf_loans');
    w.replies.push(proposes({ put: { workflows: [{ ...loans, description: 'New words' }] } }));
    await w.assistant.send('Reword it');
    w.assistant.describe(w.last().id, 0, loans.description);
    await w.assistant.approve(w.last().id);
    expect(w.proposal()).toMatchObject({ state: 'open', error: expect.stringContaining('nothing left') });
  });

  it('shows in the viewer as it is typed, and is what is saved', async () => {
    w.replies.push(proposes({ put: { workflows: [{ ...(await w.workflow('wf_loans')), description: 'New words' }] } }));
    await w.assistant.send('Reword it');
    const { id } = w.last();
    w.assistant.preview(id);
    w.assistant.describe(id, 0, 'My words');
    expect(w.shownModel().workflows.find((x) => x.id === 'wf_loans')!.description).toBe('My words');
    await w.assistant.approve(id);
    expect((await w.workflow('wf_loans')).description).toBe('My words');
  });

  it('taken from a review goes to the workflow it was about', async () => {
    w.viewer.openWorkflow('wf_items');
    w.replies.push(reviews({ how_it_works: 'About loans' }));
    await w.assistant.send('Review the Loans workflow.');
    w.assistant.useAsDescription(w.last().id);
    await w.assistant.approve(w.last().id);
    expect((await w.saved()).workflows.filter((x) => x.description === 'About loans').map((x) => x.id)).toEqual(['wf_loans']);
  });
});

describe('when the design moves on', () => {
  /** The newer design is loaded in the background. */
  const loadedAfter = (version: number) => expect.poll(() => w.shell.get().scopeVersion).toBeGreaterThan(version);

  it('refuses at Approve what someone else changed, and not for another item', async () => {
    w.replies.push(proposes(await edited({ name: 'Amend' })), proposes(await edited({ name: 'Amend' })));
    await w.assistant.send('Rename it');
    await w.othersSave('act_repair_items', { name: 'Mend' });
    await w.othersSave(EDIT, { description: 'Theirs' });
    await w.assistant.approve(w.last().id);
    expect(w.proposal()).toMatchObject({ state: 'refused', error: expect.stringContaining('Ask for it again') });
    expect((await w.activity(EDIT)).description).toBe('Theirs');
  });

  it('refuses on arrival what was made from an older design, though the Console has the newer', async () => {
    const mine = await edited({ name: 'Amend' });
    w.replies.push(async () => { await w.othersSave(EDIT, { description: 'Theirs' }); await w.engine.reloadSolution(); return proposes(mine)(); });
    const { scopeVersion } = w.shell.get();
    await w.assistant.send('Rename it');
    expect(w.last()).toMatchObject({ from: 'trouble', text: expect.stringMatching(/Changed while this was being made.*Edit item.*Ask again/) });
    expect(w.state().draft).toBe('Rename it');
    await loadedAfter(scopeVersion);
  });

  it('does not fall back on a proposal the design has moved on from', async () => {
    const faulty = await edited(FAULTY);
    w.replies.push(proposes(faulty), async () => { await w.othersSave(EDIT, { description: 'Theirs' }); return proposes(faulty)(); });
    const { scopeVersion } = w.shell.get();
    await w.assistant.send('Change it');
    expect(w.last()).toMatchObject({ from: 'trouble', text: expect.stringContaining('Ask again') });
    await loadedAfter(scopeVersion);
  });

  it('sends what is said straight after, with the newer design', async () => {
    const mine = await edited({ name: 'Amend' });
    w.replies.push(async () => { await w.othersSave(EDIT, { description: 'Theirs' }); return proposes(mine)(); }, says('ok'));
    const first = w.assistant.send('Rename it');
    // As soon as Send is there to press again, before the design is loaded.
    while (w.state().since !== null) await new Promise((resolve) => setImmediate(resolve));
    await w.assistant.send('Again');
    await first;
    expect(w.last().text).toBe('ok');
    expect(w.sent(-1)).toContain('Theirs');
  });

  it('leaves another screen alone until the viewer is back', async () => {
    const mine = await edited({ name: 'Amend' });
    w.replies.push(async () => {
      w.shell.set((s) => ({ ...s, activeSection: 'record-types' }));
      await w.othersSave(EDIT, { description: 'Theirs' });
      return proposes(mine)();
    });
    const { scopeVersion } = w.shell.get();
    await w.assistant.send('Rename it');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(w.shell.get().scopeVersion).toBe(scopeVersion);
  });
});

it('Undo says which page it would break, then goes ahead', async () => {
  const desk = await w.workflow('wf_app_desk');
  const list = { id: 'act_new_list_items', name: 'All items', description: '', record_map: 'GET', attributes: [], returns: 'records.items.top(10).select(id, title)' };
  w.replies.push(proposes({ put: { activities: [list], workflows: [{ ...desk, activities: [...desk.activities, { activity_ref: list.id }] }] } }));
  await w.assistant.send('List the items');
  const { id } = w.last();
  await w.assistant.approve(id);
  const { componentManifests } = await import('../../page-runtime/src/componentManifests');
  const rows = componentManifests.RecordList.schema.find((p) => (p as { kind: string }).kind === 'dynamic-data')!.name;
  await w.server.pages.put({ solutionId: w.solutionId, path: 'pages/desk', def: { workflowId: 'wf_app_desk', slotConfigs: { a: { componentName: 'RecordList', staticConfig: {}, dynamicProps: { [rows]: `invoke('${list.id}')` }, callbacks: {} } } } });
  await w.engine.reloadSolution();
  await w.assistant.undo(id);
  expect(w.proposal()).toMatchObject({ state: 'approved', undoBreaks: [expect.stringContaining(list.id)] });
  expect(w.panel()).toContain('Undo anyway');
  await w.assistant.undo(id);
  expect(w.proposal().state).toBe('undone');
});

it('New chat waits until a change is saved', async () => {
  w.replies.push(proposes(await edited({ name: 'Amend' })));
  await w.assistant.send('Rename it');
  const saving = w.assistant.approve(w.last().id);
  w.assistant.newChat();
  await saving;
  expect(w.proposal().state).toBe('approved');
});

it('Stop says so and gives the words back', async () => {
  let answer = () => {};
  w.replies.push(() => new Promise((resolve) => { answer = () => resolve(says('late')()); }));
  const sending = w.assistant.send('Slow one');
  await expect.poll(() => w.asked.length).toBe(1);
  w.assistant.stop();
  await sending;
  answer();
  expect([w.last().text, w.state().draft]).toEqual(['Stopped.', 'Slow one']);
});

it('tells the names of pages and templates, never a template’s contents', async () => {
  await w.server.pages.put({ solutionId: w.solutionId, path: 'pages/plain', def: {} });
  await w.engine.reloadSolution();
  w.engine.sdmClient.listTemplates = async () => [{ id: 'tpl_letter', name: 'Overdue letter', body: 'Dear member' }] as never;
  w.replies.push(says('ok'));
  await w.assistant.send('Hello');
  for (const known of ['pages/plain', 'tpl_letter', 'Overdue letter']) expect(w.sent(0)).toContain(known);
  expect(w.sent(0)).not.toContain('Dear member');
});

it('a review’s issue leads to its activity', async () => {
  w.replies.push(reviews({ issues: [{ title: 'Nobody can renew', activity_ids: ['act_renew_loans'], status: null, what_happens: 'a', why: 'b', suggested_change: 'c' }] }));
  await w.assistant.send('Review');
  expect(w.panel()).toContain('<button class="as-issue-title">Nobody can renew</button>');
});
