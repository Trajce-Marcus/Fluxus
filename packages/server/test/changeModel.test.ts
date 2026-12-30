// Several items of the model at once, all or nothing: the assistant's changes
// (docs/AI_ASSISTANT.md §3), on its made-up library.

import fs from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import type { SolutionModel } from '@fluxus/engine';
import { createDb, type Db } from '../src/db/client';
import { ensureOrg, ensureSolution, getSolutionModel, listModelVersions, putModel, type ModelItemChange } from '../src/host';
import { appRouter, type AppContext } from '../src/router';

const SOLUTION = 'city/library';
const library = JSON.parse(fs.readFileSync(new URL('./assistant-library/model.json', import.meta.url), 'utf8')) as SolutionModel;
let db: Db;
const saved = () => getSolutionModel(db, SOLUTION);
const change = (changes: ModelItemChange[], note: string | null, over: Partial<AppContext> = {}) =>
  appRouter.createCaller({ db, ...over }).model.change({ solutionId: SOLUTION, changes: changes as never, note });
const activity = async (id: string) => (await saved()).activities.find((a) => a.id === id)!;
/** The same activity with one thing different. */
async function edit(id: string, over: Record<string, unknown>): Promise<ModelItemChange> {
  const before = await activity(id);
  return { collection: 'activities', before, after: { ...before, ...over } };
}
const notes = async () => (await listModelVersions(db, SOLUTION)).map((v) => v.readme).reverse();

beforeEach(async () => {
  db = await createDb();
  await ensureOrg(db, 'default', 'City');
  await ensureSolution(db, SOLUTION, 'Library');
  await putModel(db, SOLUTION, library);
});

describe('a change', () => {
  it('is only checked when it has no note', async () => {
    const before = await saved();
    await change([await edit('act_repair_items', { name: 'Mend' })], null);
    expect(await saved()).toEqual(before);
    expect(await notes()).toEqual([]);
    await expect(change([await edit('act_repair_items', { show_condition: 'context.record.nothing = 1' })], null)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('is saved whole, with a version for it and one for what was never published', async () => {
    await change([await edit('act_repair_items', { name: 'Mend' }), await edit('act_renew_loans', { name: 'Keep longer' })], 'Two names');
    expect([(await activity('act_repair_items')).name, (await activity('act_renew_loans')).name]).toEqual(['Mend', 'Keep longer']);
    expect(await notes()).toEqual([expect.stringContaining('not published'), 'Two names']);
    await change([await edit('act_repair_items', { name: 'Repair' })], 'One name');
    expect(await notes()).toHaveLength(3);
  });

  it('keeps nothing when any part is refused', async () => {
    const before = await saved();
    await expect(change([await edit('act_repair_items', { name: 'Mend' }), await edit('act_renew_loans', { after_hook: 'nonsense(' })], 'Two')).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(await saved()).toEqual(before);
    expect(await notes()).toEqual([]);
  });

  it('is refused when someone changed one of its items, naming it, and not when they changed another', async () => {
    const mine = await edit('act_repair_items', { name: 'Mend' });
    await change([await edit('act_renew_loans', { name: 'Keep longer' })], 'Theirs');
    await change([mine], 'Mine');
    await expect(change([mine], 'Again')).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining(String(mine.before && (mine.before as { name: string }).name)) });
    // Adding what is already there is the same refusal.
    await expect(change([{ ...mine, before: null }], 'New')).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('adds and removes, and is undone the other way round', async () => {
    const before = await saved();
    const added = { id: 'fn_extra_fee', name: 'extraFee', description: 'Another fee.', body: 'function extraFee(loan) { return 1 }' };
    const changes: ModelItemChange[] = [
      { collection: 'functions', before: null, after: added },
      { collection: 'roles', before: null, after: { id: 'role_volunteer', name: 'Volunteer' } },
      await edit('act_repair_items', { name: 'Mend' }),
    ];
    await change(changes, 'Three');
    expect((await saved()).access?.roles.map((r) => r.id)).toContain('role_volunteer');
    await change(changes.map((c) => ({ ...c, before: c.after, after: c.before })), 'Undo');
    expect(await saved()).toEqual(before);
  });

  it('is for solution admins', async () => {
    const roles = { isSolAdmin: async () => false } as unknown as AppContext['roles'];
    const user = { id: 'b', name: 'Bob', email: 'bob@example.com', roles: [] } as unknown as AppContext['user'];
    await expect(change([await edit('act_repair_items', { name: 'Mend' })], 'x', { authConfigured: true, roles, user })).rejects.toThrow('admin of this solution');
  });
});
