// What the AI assistant is told was saved since (docs/AI_ASSISTANT.md §7).

import { describe, expect, it } from 'vitest';
import { itemChanges, modelChanges, withItemChanges } from '../src/modelChanges';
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

describe('changes to a model', () => {
  const model = {
    attributes: [{ key: 'a', label: 'A' }], recordTypes: [], workflows: [{ id: 'wf', name: 'W', activities: [] }],
    activities: [{ id: 'one', name: 'One', record_map: null }, { id: 'two', name: 'Two' }],
  } as unknown as SolutionModel;
  const changes = {
    put: { activities: [{ id: 'two', name: 'Second' }, { record_map: null, name: 'One', id: 'one' }, { id: 'three', name: 'Three' }], roles: [{ id: 'r', name: 'R' }] },
    delete: { attributes: ['a', 'never'] },
  } as unknown as Parameters<typeof itemChanges>[1];

  it('are set against what is there, leaving out what is the same', () => {
    expect(itemChanges(model, changes)).toEqual([
      { collection: 'attributes', before: { key: 'a', label: 'A' }, after: null },
      { collection: 'activities', before: { id: 'two', name: 'Two' }, after: { id: 'two', name: 'Second' } },
      { collection: 'activities', before: null, after: { id: 'three', name: 'Three' } },
      { collection: 'roles', before: null, after: { id: 'r', name: 'R' } },
    ]);
  });

  it('make a changed copy', () => {
    const next = withItemChanges(model, itemChanges(model, changes));
    expect(next).toEqual({ ...model, attributes: [], activities: [model.activities[0], { id: 'two', name: 'Second' }, { id: 'three', name: 'Three' }], access: { roles: [{ id: 'r', name: 'R' }] } });
    expect(model.attributes).toHaveLength(1);
    expect(withItemChanges(model, [])).toEqual(model);
  });
});
