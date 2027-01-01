// `context.record_before`: an update's after hook can read the record as it was
// (BOOKING_HOURS §9). By then `context.record` already has the new values.

import { describe, expect, it } from 'vitest';
import { createEngine } from '../src/engine';
import { MemoryAdapter } from '../src/memoryAdapter';
import { validateModel } from '../src/validateModel';
import type { ActivityDef, SolutionModel } from '../src/types';

const model = (after_hook: string | null, more: object = {}) => ({
  attributes: [{ key: 'start', type: 'text', label: 'Start', description: '' }, { key: 'person', type: 'text', label: 'Person', description: '' }],
  functions: [{ id: 'fn_moved', name: 'moved', description: 'x', body: 'function moved(was, job) {\n  return was.start != job.start\n}' }],
  recordTypes: [
    { id: 'rt_jobs', name: 'Jobs', description: '', workflow_ref: 'wf_jobs', custom_fields: [
      { key: 'start', type: 'text' }, { key: 'note', type: 'text' }, { key: 'person', type: 'fk_ref', fk_record_type: 'rt_people', fk_display_field: 'name' }] },
    { id: 'rt_people', name: 'People', description: '', workflow_ref: 'wf_people', custom_fields: [{ key: 'name', type: 'text' }] },
  ],
  activities: [{ id: 'act_jobs', name: 'Move', description: '', record_map: 'UPDATE', attributes: [{ attribute_ref: 'start' }, { attribute_ref: 'person' }], before_hook: null, after_hook, ...more }],
  workflows: [{ id: 'wf_jobs', name: 'Jobs', description: '', activities: [{ activity_ref: 'act_jobs' }] }, { id: 'wf_people', name: 'People', description: '', activities: [] }],
}) as unknown as SolutionModel;

async function noteAfter(after_hook: string): Promise<{ note: unknown; attributes: unknown }> {
  const config = model(after_hook);
  const store = new MemoryAdapter(config);
  const [ada, bo] = ['Ada', 'Bo'].map((name) => store.createRecord('rt_people', { name }));
  const job = store.createRecord('rt_jobs', { start: '9:00', person: ada.id });
  const engine = createEngine({ store, model: config });
  await engine.runActivity(store.getRecordTypeDef('rt_jobs').workflow.activities[0] as ActivityDef, { start: '10:00', person: bo.id }, job);
  const after = store.getRecord(job.id);
  return { note: after.customFields.note, attributes: after.activityHistory.at(-1)?.capturedAttributes };
}

describe('context.record_before', () => {
  it('has the values from before the update, and the records they point to', async () => {
    const { note, attributes } = await noteAfter("context.record.update({ note: context.record_before.start + ' ' + context.record_before.person.name + ', ' + context.record.start + ' ' + context.record.person.name })");
    expect(note).toBe('9:00 Ada, 10:00 Bo');
    expect(Object.keys(attributes as object)).not.toContain('record_before');
  });

  it("stays as it was after the script's own changes, and can be passed to a function", async () => {
    expect((await noteAfter("context.record.update({ start: '11:00' })\n\nif moved(context.record_before, context.record) {\n  context.record.update({ note: context.record_before.start })\n}")).note).toBe('9:00');
  });
});

describe('at save', () => {
  const problems = (m: SolutionModel) => validateModel(m, []).map((f) => f.diagnostic.message);
  const only = 'context.record_before can only be read in the after hook of an update';

  it('its fields are checked', () => {
    expect(problems(model('context.record.update({ note: context.record_before.start })'))).toEqual([]);
    expect(problems(model('context.record.update({ note: context.record_before.stat })'))).toHaveLength(1);
  });

  it('is refused anywhere else', () => {
    expect(problems(model(null, { before_hook: "if context.record_before.start = '' {\n  fail('x')\n}" }))).toEqual([only]);
    expect(problems(model('context.record.update({ note: context.record_before.start })', { record_map: undefined }))).toEqual([only]);
    expect(problems(model(null, { show_condition: "context.record_before.start = ''" }))).toEqual([only]);
  });
});
