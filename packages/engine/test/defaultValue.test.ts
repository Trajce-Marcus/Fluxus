// An attribute's `default_value` (BOOKING_HOURS §9): how it is carried over and
// checked at save, and the shape it takes in a form.

import { describe, expect, it } from 'vitest';
import { defaultFormValue } from '../src/bridge';
import { mergeUsage } from '../src/memoryAdapter';
import { validateModel } from '../src/validateModel';
import { FkPointer } from '@fluxus/dsl';
import type { AttributeDef, SolutionModel } from '../src/types';

const MELBOURNE = 'Australia/Melbourne';
const attr = (type: string, more: Partial<AttributeDef> = {}) => ({ key: 'a', label: 'A', description: '', type, ...more }) as AttributeDef;

describe('its shape in a form', () => {
  it("is what a person's own value would be", () => {
    const moment = new Date('2027-01-12T22:30:00Z'); // 9:30 am on the 13th in Melbourne
    expect(defaultFormValue(attr('date'), moment, MELBOURNE)).toBe('2027-01-13');
    expect(defaultFormValue(attr('datetime'), moment, MELBOURNE)).toBe('2027-01-12T22:30:00.000Z');
    expect(defaultFormValue(attr('decimal'), 2.5, MELBOURNE)).toBe('2.5');
    expect(defaultFormValue(attr('reference'), new FkPointer('rt_people', 'p1'), MELBOURNE)).toBe('p1');
    expect(defaultFormValue(attr('list'), { id: 'p1', type: 'people', fields: {} }, MELBOURNE)).toBe('p1');
  });

  it('is empty for nothing, and a list for an attribute that takes several', () => {
    const several = attr('list', { type_config: { multi: true } });
    expect(defaultFormValue(attr('text'), null, MELBOURNE)).toBe('');
    expect(defaultFormValue(several, null, MELBOURNE)).toEqual([]);
    expect(defaultFormValue(several, 'Monday', MELBOURNE)).toEqual(['Monday']);
    expect(defaultFormValue(several, ['Monday', 'Friday'], MELBOURNE)).toEqual(['Monday', 'Friday']);
  });
});

describe('the setting', () => {
  it("is carried over from the activity's attribute", () => {
    expect(mergeUsage(attr('date'), { attribute_ref: 'a', default_value: 'now().addDays(1)' }).default_value).toBe('now().addDays(1)');
  });

  const problems = (default_value: string, record_map?: 'CREATE' | 'UPDATE', type = 'text') => validateModel({
    attributes: [attr(type, type === 'composite' ? { type_config: { attributes: [{ attribute_ref: 'b' }] } } : {}), { ...attr('text'), key: 'b' }],
    recordTypes: [{ id: 'rt_jobs', name: 'Jobs', description: '', workflow_ref: 'wf_jobs', custom_fields: [{ key: 'hours', type: 'decimal' }] }],
    activities: [{ id: 'act_jobs', name: 'Jobs', description: '', ...(record_map ? { record_map } : {}), attributes: [{ attribute_ref: 'a', default_value }], before_hook: null, after_hook: null }],
    workflows: [{ id: 'wf_jobs', name: 'Jobs', description: '', activities: [{ activity_ref: 'act_jobs' }] }],
  } as SolutionModel, []).filter((f) => f.where.includes('default_value')).map((f) => f.diagnostic.message);

  it('is checked at save', () => {
    expect(problems('now().addDays(1)', 'CREATE')).toEqual([]);
    expect(problems('context.record.hours')).toEqual([]);
    expect(problems('context.record.ours')).toHaveLength(1);
    expect(problems('attributes.b')).toHaveLength(1); // no attribute has a value yet
    expect(problems('now()', 'CREATE', 'composite')).toEqual(['a composite has no default value']);
  });

  it("cannot be specified in an update, whose default values are the record's own", () => {
    expect(problems('context.record.hours', 'UPDATE')).toEqual(["an update's default values are the record's own, so none can be specified"]);
  });
});
