// What the AI assistant is told was saved since (docs/AI_ASSISTANT.md §7).

import { expect, it } from 'vitest';
import { modelChanges } from '../src/modelChanges';
import type { SolutionModel } from '../src/types';

const model = {
  attributes: [{ key: 'title', name: 'Title', type: 'text' }],
  activities: [{ id: 'act_lend_items', name: 'Lend' }, { id: 'act_lose_items', name: 'Lose' }],
  workflows: [{ id: 'wf_items', name: 'Items', description: '', activities: [] }],
  recordTypes: [],
} as unknown as SolutionModel;

it('says nothing when nothing changed', () => {
  expect(modelChanges(model, structuredClone(model))).toBeNull();
});

it('gives new and changed items whole, and the ids of those gone', () => {
  const after = structuredClone(model);
  after.activities = [{ ...after.activities[0], name: 'Lend item' }];
  after.attributes = [{ ...after.attributes[0], key: 'author' }];
  after.access = { roles: [{ id: 'role_staff', name: 'Staff' }] };
  expect(modelChanges(model, after)).toEqual({
    put: { activities: [after.activities[0]], attributes: after.attributes, roles: after.access.roles },
    delete: { activities: ['act_lose_items'], attributes: ['title'] },
  });
});
