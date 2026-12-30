// The operation's time zone through the engine (OPERATION_TIME_ZONE §2.3): what
// is submitted, what conditions and hooks decide, what is saved and what a GET
// answers, all on the operation's calendar.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FkPointer } from '@fluxus/dsl';
import { coerceCaptured, toComponentValue, toFormValues } from '../src/bridge';
import { createEngine } from '../src/engine';
import { evaluateWithGets } from '../src/evaluateWithGets';
import { MemoryAdapter } from '../src/memoryAdapter';
import { validateSubmission } from '../src/validateSubmission';
import type { ActivityDef, AttributeDef, SolutionModel } from '../src/types';

const MELBOURNE = 'Australia/Melbourne';

const model = {
  attributes: [
    { key: 'due', type: 'date', label: 'Due', validation: 'value >= now().addDays(-1)', validation_message: 'Due is in the past' },
    { key: 'since', type: 'date', label: 'Since' },
  ],
  activities: [
    { id: 'act_create_loans', name: 'Create Loan', record_map: 'CREATE', attributes: [{ attribute_ref: 'due' }] },
    {
      id: 'act_extend_loans', name: 'Extend Loan', record_map: 'UPDATE', attributes: [],
      show_condition: 'context.record.due <= now()',
      after_hook: 'context.record.update({ due: context.record.due.addDays(2), extended_at: now() })',
    },
    { id: 'act_get_loans', name: 'Get Loan', record_map: 'GET', attributes: [{ attribute_ref: 'since' }], returns: '{ next: context.record.due.addDays(1), at: now(), since: attributes.since }' },
  ],
  recordTypes: [{
    id: 'rt_loans', name: 'Loans', workflow_ref: 'wf_loans',
    custom_fields: [
      { key: 'due', type: 'date', label: 'Due' },
      { key: 'extended_at', type: 'datetime', label: 'Extended at' },
    ],
  }],
  workflows: [{ id: 'wf_loans', name: 'Loans', activities: [{ activity_ref: 'act_create_loans' }, { activity_ref: 'act_extend_loans' }, { activity_ref: 'act_get_loans' }] }],
} as unknown as SolutionModel;

function build(timeZone?: string) {
  const store = new MemoryAdapter(model);
  const engine = createEngine({ store, model, timeZone });
  const activity = (id: string): ActivityDef => store.getRecordTypeDef('rt_loans').workflow.activities.find((a) => a.id === id)!;
  return { store, engine, activity };
}

describe("an activity in the operation's zone", () => {
  // Half past midnight on Saturday 3 October 2026 in Melbourne; the 2nd in UTC.
  beforeEach(() => void vi.useFakeTimers({ now: new Date('2026-10-02T14:30:00Z') }));
  afterEach(() => void vi.useRealTimers());

  it('is offered from midnight there', async () => {
    for (const [zone, offered] of [[MELBOURNE, true], ['Australia/Perth', false], [undefined, false]] as const) {
      const { store, engine, activity } = build(zone);
      const loan = store.createRecord('rt_loans', { due: '2026-10-03' });
      expect(await engine.isActivityAvailableAsync(activity('act_extend_loans'), loan)).toBe(offered);
    }
  });

  it('saves a moved date as the day it is there, across a daylight-saving change', async () => {
    const { store, engine, activity } = build(MELBOURNE);
    const loan = store.createRecord('rt_loans', { due: '2026-10-03' });
    await engine.runActivity(activity('act_extend_loans'), {}, loan);
    expect(store.getRecord(loan.id).customFields).toMatchObject({ due: '2026-10-05', extended_at: '2026-10-02T14:30:00.000Z' });
  });

  it('checks a submitted date as midnight there', async () => {
    // Midnight on the 2nd: 24½ hours ago in Melbourne, 14½ in UTC.
    const issues = async (zone?: string) => {
      const { engine, activity } = build(zone);
      return (await validateSubmission(engine, activity('act_create_loans'), { due: '2026-10-02' }, null)).map((i) => i.message);
    };
    expect(await issues(MELBOURNE)).toEqual(['Due is in the past']);
    expect(await issues()).toEqual([]);
  });

  it('a GET answers with its dates, not {}', async () => {
    const { store, engine, activity } = build(MELBOURNE);
    const loan = store.createRecord('rt_loans', { due: '2026-10-03' });
    const { data } = await engine.runQuery(activity('act_get_loans'), { since: '2026-09-01' }, loan);
    expect(data).toEqual({ next: '2026-10-04', at: '2026-10-02T14:30:00.000Z', since: '2026-09-01' });
    expect(await engine.invoke('act_get_loans', { since: '2026-09-01' }, loan)).toEqual(data);
  });
});

describe('values crossing the bridge', () => {
  const midnight = new Date('2026-12-30T13:00:00Z'); // 31 December in Melbourne

  it('are read and written in the zone', () => {
    const defs = [{ key: 'due', type: 'date', label: 'Due' }, { key: 'at', type: 'datetime', label: 'At' }] as AttributeDef[];
    expect(coerceCaptured(defs, { due: '2026-12-31', at: '2026-12-31T09:00:00+08:00' }, MELBOURNE))
      .toEqual({ due: midnight, at: new Date('2026-12-31T01:00:00Z') });
    // A date attribute takes the day, whatever the time.
    expect(toFormValues(defs, { due: new Date('2026-12-30T22:00:00Z'), at: midnight }, MELBOURNE))
      .toEqual({ due: '2026-12-31', at: '2026-12-30T13:00:00.000Z' });
    expect(toComponentValue([{ due: midnight, by: new FkPointer('people', 'p1') }], MELBOURNE)).toEqual([{ due: '2026-12-31', by: 'p1' }]);
    expect(toComponentValue(midnight, 'UTC')).toBe('2026-12-30T13:00:00.000Z');
  });

  it("a moment reaches a GET's parameters as text", async () => {
    const asked: unknown[] = [];
    const answer = await evaluateWithGets((invoke) => invoke('act_x', { from: midnight }), {
      query: async (_id, params) => { asked.push(params); return midnight; },
      timeZone: MELBOURNE,
    });
    expect(asked).toEqual([{ from: '2026-12-31' }]);
    expect(answer).toBe('2026-12-31');
  });
});
