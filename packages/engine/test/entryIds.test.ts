// Activity history entries get an id (FILES_AND_AUTOMATION_ENTRIES Part 1):
// a uuid made when the entry is made, never changed — for an activity run, at
// the start of the run, so its hooks can pass it on.

import { describe, expect, it } from 'vitest';
import { MemoryAdapter } from '../src/memoryAdapter';
import { createEngine } from '../src/engine';
import type { ActivityDef, ClientSolutionModel } from '../src/types';

const config = {
  attributes: [{ key: 'note', type: 'text', label: 'Note' }],
  recordTypes: [
    { id: 'rt_items', name: 'Items', workflow_ref: 'wf_items',
      custom_fields: [{ key: 'note', type: 'text', label: 'Note', default: '' }] },
  ],
  activities: [
    { id: 'act_note_items', name: 'Note', description: '', record_map: 'UPDATE',
      before_hook: null, after_hook: null, attributes: [{ attribute_ref: 'note' }] },
  ],
  workflows: [
    { id: 'wf_items', name: 'Items', activities: [{ activity_ref: 'act_note_items' }] },
  ],
} as unknown as ClientSolutionModel;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('activity history entry ids', () => {
  it('every entry an activity run writes carries its own uuid', async () => {
    const adapter = new MemoryAdapter(config);
    const item = adapter.createRecord('rt_items', { note: '' });
    const engine = createEngine({ store: adapter, model: config, user: { id: 'u', name: 'u', email: null, roles: [] } });
    const activity = adapter.getRecordTypeDef('rt_items').workflow.activities[0] as ActivityDef;

    await engine.runActivity(activity, { note: 'first' }, adapter.getRecord(item.id)!);
    await engine.runActivity(activity, { note: 'second' }, adapter.getRecord(item.id)!);

    const history = adapter.getRecord(item.id)!.activityHistory;
    expect(history).toHaveLength(2);
    for (const entry of history) expect(entry.id).toMatch(UUID);
    expect(history[0].id).not.toBe(history[1].id);
  });
});
