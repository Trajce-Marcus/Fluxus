// A stored date is text, and a script reads it as the date it holds: compared,
// moved, in a function and in a list filtered in memory (GRAMMAR §3.3).

import { describe, expect, it } from 'vitest';
import { DRIVERS } from './drivers';
import { validateExpression, validateFunction, type DslSchema } from '../src/validator';
import type { DslRecord, EvalHost } from '../src/host';

const LOANS: DslRecord[] = [
  { id: 'l1', type: 'loans', fields: { due: '2027-01-10', at: '2027-01-10T09:00:00+11:00', name: '2027-ish', blank: null } },
  { id: 'l2', type: 'loans', fields: { due: '2027-02-10', at: '2027-01-09T22:00:00Z', name: 'b', blank: null } },
];

const host: EvalHost = {
  records: {
    hasType: (type) => type === 'loans',
    getAll: () => LOANS,
    getById: (_type, id) => LOANS.find((r) => r.id === id) ?? null,
    fkTarget: () => null,
    reverseRef: () => null,
    declaredFields: () => ({ due: 'date', at: 'datetime', name: 'text', blank: 'date' }),
  },
  context: { record: LOANS[0], other: LOANS[1] },
  attributes: { day: new Date('2027-01-10T00:00:00Z') },
  now: () => new Date('2027-01-15T12:00:00Z'),
};

for (const driver of DRIVERS) {
  describe(`stored dates (${driver.name})`, () => {
    const run = (source: string) => driver.evaluate(source, host);

    it('compare with a date, either way round', async () => {
      expect(await run('context.record.due < now()')).toBe(true);
      expect(await run('now() < context.record.due')).toBe(false);
      expect(await run('context.other.due <= now()')).toBe(false);
      expect(await run('context.record.at < now()')).toBe(true);
      expect(await run("context.record.due between date('2027-01-01') and now()")).toBe(true);
    });

    it('equal a date that is the same day', async () => {
      expect(await run('context.record.due = attributes.day')).toBe(true);
      expect(await run('context.other.due = attributes.day')).toBe(false);
      expect(await run('context.other.due != attributes.day')).toBe(true);
      expect(await run('attributes.day in (context.other.due, context.record.due)')).toBe(true);
    });

    it('compare with each other by time, whatever their offsets', async () => {
      // 09:00+11:00 is 22:00Z the day before: the same moment, spelt differently.
      expect(await run('context.record.at = context.other.at')).toBe(true);
      expect(await run('context.record.at > context.other.at')).toBe(false);
      expect(await run('exact(context.record.at, context.other.at)')).toBe(false);
    });

    it('move without date(…), which still works', async () => {
      expect(await run('context.record.due.addDays(5)')).toEqual(new Date('2027-01-15T00:00:00Z'));
      expect(await run('context.record.due.addMonths(1) > now()')).toBe(true);
      expect(await run('date(context.record.due).addDays(5) = context.record.due.addDays(5)')).toBe(true);
      expect(await run('date(attributes.day) = attributes.day')).toBe(true);
    });

    it('read as they are stored everywhere else', async () => {
      expect(await run("'Due ' + context.record.due")).toBe('Due 2027-01-10');
      expect(await run("context.record.due = '2027-01-10'")).toBe(true);
    });

    it('a blank stays blank', async () => {
      expect(await run('context.record.blank < now()')).toBe(false);
      expect(await run('context.record.blank.addDays(3)')).toBe(null);
    });

    it('text that holds no date is still refused', async () => {
      await expect((async () => run('context.record.name < now()'))()).rejects.toThrow('Cannot compare');
      await expect((async () => run('context.record.name.addDays(1)'))()).rejects.toThrow('adddays');
    });

    it('in filters, in the database or in memory', async () => {
      expect(await run('records.loans.where(due < now()).count')).toBe(1);
      expect(await run('records.loans.where(context.record.due < now()).count')).toBe(2);
      expect(await run('records.loans.where(due > context.record.due.addDays(3)).count')).toBe(1);
      expect(await run('records.loans.top(5).where(due < now()).count')).toBe(1);
      expect(await run('records.loans.select(late: due < now()).first.late')).toBe(true);
    });
  });
}

describe('the save check', () => {
  const schema: DslSchema = { types: { loans: { fields: { due: { type: 'date' }, at: { type: 'datetime' }, name: { type: 'text' } } } } };
  const errors = (source: string) => validateExpression(source, schema, { anchorType: 'loans' }).map((d) => d.message);

  it('allows both kinds of date field to be compared and moved', () => {
    expect(errors('context.record.due < now()')).toEqual([]);
    expect(errors('context.record.at < now()')).toEqual([]);
    expect(errors('context.record.due.addDays(21) < now()')).toEqual([]);
    expect(errors('context.record.at.addDays(21) < now()')).toEqual([]);
    expect(validateFunction('function late(loan) { return loan.due.addDays(1) < now() }', schema)).toEqual([]);
  });

  it('refuses a sum on a date, and moving what is no date', () => {
    expect(errors('now() - context.record.due')[0]).toContain('needs numbers, not a date');
    expect(errors('context.record.name.addDays(1)')).toEqual(["Unknown method 'adddays'"]);
  });
});
