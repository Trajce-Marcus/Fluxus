// A result's `warnings`: what the before hook asks until it is confirmed, then
// only what the after hook said. A host shows the second kind after saving.

import { describe, expect, it } from 'vitest';
import { createEngine } from '../src/engine';
import { MemoryAdapter } from '../src/memoryAdapter';
import type { ActivityDef, SolutionModel } from '../src/types';

function setup(hooks: { before_hook: string | null; after_hook: string | null }, record_map = 'UPDATE') {
  const model = {
    attributes: [{ key: 'start', type: 'text', label: 'Start', description: '' }],
    recordTypes: [{ id: 'rt_jobs', name: 'Jobs', description: '', workflow_ref: 'wf_jobs', custom_fields: [{ key: 'start', type: 'text' }] }],
    activities: [{ id: 'act_jobs', name: 'Move', description: '', record_map, attributes: record_map === 'UPDATE' ? [{ attribute_ref: 'start' }] : [], ...hooks }],
    workflows: [{ id: 'wf_jobs', name: 'Jobs', description: '', activities: [{ activity_ref: 'act_jobs' }] }],
  } as unknown as SolutionModel;
  const store = new MemoryAdapter(model);
  const job = store.createRecord('rt_jobs', { start: '9:00' });
  const engine = createEngine({ store, model });
  const activity = store.getRecordTypeDef('rt_jobs').workflow.activities[0] as ActivityDef;
  const captured = record_map === 'UPDATE' ? { start: '10:00' } : {};
  return { store, job, move: (acknowledgedWarnings = false) => engine.runActivity(activity, captured, job, { acknowledgedWarnings }) };
}

describe("a result's warnings", () => {
  it('asks the before hook\'s, and once saved has only the after hook\'s', async () => {
    const { store, job, move } = setup({ before_hook: "warn('Over the hours')", after_hook: "warn('Please check the day')" });
    expect(await move()).toMatchObject({ status: 'needs-confirmation', warnings: ['Over the hours'] });
    expect(await move(true)).toMatchObject({ status: 'done', warnings: ['Please check the day'] });
    // The one confirmed is on the activity history entry, the other is not.
    expect(store.getRecord(job.id).activityHistory.at(-1)?.warnings).toEqual(['Over the hours']);
  });

  it('is empty when the after hook said nothing', async () => {
    expect((await setup({ before_hook: "warn('Over the hours')", after_hook: null }).move(true)).warnings).toEqual([]);
  });

  it('is empty after a delete: everything it asked was confirmed', async () => {
    expect(await setup({ before_hook: "warn('Gone for good')", after_hook: null }, 'DELETE').move(true))
      .toMatchObject({ status: 'done', deleted: true, warnings: [] });
  });
});
