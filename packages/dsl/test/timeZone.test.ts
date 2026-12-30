// The operation's time zone (OPERATION_TIME_ZONE): a calendar date is midnight
// in it, and calendar arithmetic is done in it — in a script and in a query
// answered in memory alike, whatever zone the computer is in.

import { describe, expect, it } from 'vitest';
import { DRIVERS } from './drivers';
import type { DslRecord, EvalHost } from '../src/host';
import { readMoment } from '../src/queryValues';
import { clockAt, dayOf, isTimeZone, momentOf, moveOnCalendar, wholeDayOf } from '../src/timeZone';

const MELBOURNE = 'Australia/Melbourne';
const at = (iso: string) => new Date(iso);

// Melbourne: 2am on 4 October 2026 becomes 3am; 3am on 5 April 2026 becomes 2am.
describe('the zone module', () => {
  it('knows a zone by its name, and no offset or unknown name', () => {
    expect([MELBOURNE, 'Australia/Perth', 'UTC'].map(isTimeZone)).toEqual([true, true, true]);
    expect(['', '+10:00', 'Melbourne', 'Australia/Nowhere'].map(isTimeZone)).toEqual([false, false, false, false]);
  });

  it('finds the moment a clock shows, in summer and winter', () => {
    expect(momentOf(at('2026-12-31T00:00:00Z'), MELBOURNE)).toEqual(at('2026-12-30T13:00:00Z'));
    expect(momentOf(at('2026-07-01T00:00:00Z'), MELBOURNE)).toEqual(at('2026-06-30T14:00:00Z'));
    expect(momentOf(at('2026-07-01T00:00:00Z'), 'America/New_York')).toEqual(at('2026-07-01T04:00:00Z'));
  });

  it('is right on both sides of a daylight-saving change', () => {
    expect(momentOf(at('2026-10-04T01:59:00Z'), MELBOURNE)).toEqual(at('2026-10-03T15:59:00Z'));
    expect(momentOf(at('2026-10-04T03:00:00Z'), MELBOURNE)).toEqual(at('2026-10-03T16:00:00Z'));
    expect(momentOf(at('2026-04-05T01:59:00Z'), MELBOURNE)).toEqual(at('2026-04-04T14:59:00Z'));
    expect(momentOf(at('2026-04-05T03:00:00Z'), MELBOURNE)).toEqual(at('2026-04-04T17:00:00Z'));
  });

  it('reads a skipped time by the offset before, and a repeated one as the second', () => {
    expect(momentOf(at('2026-10-04T02:30:00Z'), MELBOURNE)).toEqual(at('2026-10-03T16:30:00Z'));
    expect(momentOf(at('2026-04-05T02:30:00Z'), MELBOURNE)).toEqual(at('2026-04-04T16:30:00Z'));
  });

  it('shows the clock at a moment, milliseconds and old dates included', () => {
    expect(clockAt(at('2026-12-30T22:00:00.250Z'), MELBOURNE)).toEqual(at('2026-12-31T09:00:00.250Z'));
    expect(clockAt(at('1969-12-31T23:59:59.750Z'), 'Australia/Perth')).toEqual(at('1970-01-01T07:59:59.750Z'));
  });

  it('keeps the clock time when it moves days across a change', () => {
    const nine = at('2026-10-02T23:00:00Z'); // 9:00 on the 3rd
    expect(moveOnCalendar(nine, 'adddays', 1, MELBOURNE)).toEqual(at('2026-10-03T22:00:00Z'));
    expect(moveOnCalendar(nine, 'adddays', 1, 'UTC')).toEqual(at('2026-10-03T23:00:00Z'));
    expect(moveOnCalendar(nine, 'addmonths', -6, MELBOURNE)).toEqual(at('2026-04-02T22:00:00Z'));
    expect(moveOnCalendar(nine, 'addyears', 1, MELBOURNE)).toEqual(at('2027-10-02T22:00:00Z')); // changes that same morning
  });

  it('gives a whole day only at its start in the zone', () => {
    expect(wholeDayOf(at('2026-12-30T13:00:00Z'), MELBOURNE)).toBe('2026-12-31');
    expect(wholeDayOf(at('2026-12-30T13:00:00Z'), 'UTC')).toBe(null);
    expect(wholeDayOf(at('2026-12-31T00:00:00Z'), MELBOURNE)).toBe(null);
    expect(dayOf(at('2026-12-30T22:00:00Z'), MELBOURNE)).toBe('2026-12-31');
  });

  it('starts a day that has no midnight at its first moment', () => {
    // Santiago: midnight on 6 September 2026 becomes 1am.
    const start = momentOf(at('2026-09-06T00:00:00Z'), 'America/Santiago');
    expect(start).toEqual(at('2026-09-06T04:00:00Z'));
    expect(wholeDayOf(start, 'America/Santiago')).toBe('2026-09-06');
  });

  it('reads text on the zone’s clock unless it carries an offset', () => {
    expect(readMoment('2026-12-31', MELBOURNE)).toEqual(at('2026-12-30T13:00:00Z'));
    expect(readMoment('2026-12-31T09:00', MELBOURNE)).toEqual(at('2026-12-30T22:00:00Z'));
    expect(readMoment('2026-12-31T09:00+08:00', MELBOURNE)).toEqual(at('2026-12-31T01:00:00Z'));
    expect(readMoment('31 December 2026', MELBOURNE)).toEqual(at('2026-12-30T13:00:00Z'));
    expect(readMoment('12/07/2026', MELBOURNE)).toBe(null);
    expect(readMoment('soon', MELBOURNE)).toBe(null);
  });
});

const LOANS: DslRecord[] = [
  { id: 'l1', type: 'loans', fields: { due: '2026-12-31', at: '2026-12-31T09:00' } },
  { id: 'l2', type: 'loans', fields: { due: '2027-01-01', at: '2026-12-31T09:00:00+08:00' } },
];

const hostIn = (timeZone: string | undefined, now: string): EvalHost => ({
  records: {
    hasType: (type) => type === 'loans',
    getAll: () => LOANS,
    getById: (_type, id) => LOANS.find((r) => r.id === id) ?? null,
    fkTarget: () => null,
    reverseRef: () => null,
    declaredFields: () => ({ due: 'date', at: 'datetime' }),
  },
  context: { record: LOANS[0] },
  now: () => at(now),
  ...(timeZone ? { timeZone } : {}),
});

for (const driver of DRIVERS) {
  describe(`dates in the operation's zone (${driver.name})`, () => {
    // Half past midnight on 31 December in Melbourne; still the 30th in UTC.
    const early = '2026-12-30T13:30:00Z';
    const run = (source: string, timeZone: string | undefined = MELBOURNE) => driver.evaluate(source, hostIn(timeZone, early));

    it('a date has come at midnight there', async () => {
      expect(await run('context.record.due <= now()')).toBe(true);
      expect(await run('context.record.due <= now()', 'UTC')).toBe(false);
      expect(await run("date('2026-12-31')")).toEqual(at('2026-12-30T13:00:00Z'));
      expect(await run("date('2026-12-31')", 'Australia/Perth')).toEqual(at('2026-12-30T16:00:00Z'));
    });

    it('a filter answers the same as a comparison outside one', async () => {
      expect(await run('records.loans.where(due <= now()).count')).toBe(1);
      expect(await run('records.loans.where(due <= now()).count', 'UTC')).toBe(0);
      expect(await run("records.loans.where(due = date('2026-12-31')).count")).toBe(1);
      expect(await run("records.loans.where(due = '2026-12-31').count")).toBe(1);
      expect(await run('records.loans.top(5).where(due <= now()).count')).toBe(1);
    });

    it('a time with no offset is on its clock, one with an offset is not moved', async () => {
      expect(await run("records.loans.where(at = date('2026-12-30T22:00:00Z')).first.id")).toBe('l1');
      expect(await run("records.loans.where(at = date('2026-12-31T01:00:00Z')).first.id")).toBe('l2');
      expect(await run("context.record.at = date('2026-12-30T22:00:00Z')")).toBe(true);
    });

    it('days are counted on its calendar, across a daylight-saving change', async () => {
      expect(await run("date('2026-10-03').addDays(2)")).toEqual(at('2026-10-04T13:00:00Z'));
      expect(await run("date('2026-10-03').addDays(2) = date('2026-10-05')")).toBe(true);
      expect(await run("records.loans.where(due.addDays(-92) = date('2026-09-30')).count")).toBe(1);
    });

    it('is UTC when the host names none', async () => {
      expect(await driver.evaluate("date('2026-12-31')", hostIn(undefined, early))).toEqual(at('2026-12-31T00:00:00Z'));
    });
  });
}
