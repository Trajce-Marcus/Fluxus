import { describe, expect, it } from 'vitest';
import { buildTimeModule } from '../src/services/time';

const hoursBetween = (start: unknown, end: unknown) =>
  buildTimeModule().functions.hoursBetween.fn(start, end);

describe('services.time.hoursBetween', () => {
  it('measures an ordinary day shift', () => {
    expect(hoursBetween('07:00', '17:00')).toBe(10);
    expect(hoursBetween('06:30', '15:00')).toBe(8.5);
  });

  // The reason the function exists in this shape: a night shift ends before it
  // starts, which is the normal case on a pipeline, not an error.
  it('crosses midnight', () => {
    expect(hoursBetween('18:00', '06:00')).toBe(12);
    expect(hoursBetween('22:15', '06:45')).toBe(8.5);
  });

  it('reads equal times as a full day, since the shift did run', () => {
    expect(hoursBetween('06:00', '06:00')).toBe(24);
  });

  // A half-filled draft is ordinary. A hook that threw on one could not be run
  // at all, so blank answers zero and the hours check catches it downstream.
  it('answers zero for anything that is not a time', () => {
    expect(hoursBetween('', '17:00')).toBe(0);
    expect(hoursBetween('07:00', '')).toBe(0);
    expect(hoursBetween(null, undefined)).toBe(0);
    expect(hoursBetween('half past seven', '17:00')).toBe(0);
    expect(hoursBetween('25:00', '17:00')).toBe(0);
    expect(hoursBetween('07:60', '17:00')).toBe(0);
    expect(hoursBetween(7, 17)).toBe(0);
  });

  it('accepts seconds and a single-digit hour, and ignores surrounding space', () => {
    expect(hoursBetween('7:00', '17:00')).toBe(10);
    expect(hoursBetween('07:00:00', '17:00:00')).toBe(10);
    expect(hoursBetween(' 07:00 ', ' 17:00 ')).toBe(10);
  });

  // Every caller multiplies this by a rate, so a repeating fraction would carry
  // float residue into money. Ten minutes is 0.17, not 0.16666…
  it('rounds to two decimals rather than repeating', () => {
    expect(hoursBetween('07:00', '07:10')).toBe(0.17);
    expect(hoursBetween('07:00', '07:20')).toBe(0.33);
    expect(hoursBetween('07:00', '07:01')).toBe(0.02);
  });

  it('declares itself readable from any tier', () => {
    const module = buildTimeModule();
    expect(module.name).toBe('time');
    expect(module.functions.hoursBetween.kind).toBe('read');
    expect(module.functions.hoursBetween.params).toEqual(['start', 'end']);
  });
});

describe('services.time.format (BOOKING §8.2)', () => {
  const format = (value: unknown, pattern: unknown, zone?: string) => buildTimeModule(zone).functions.format.fn(value, pattern);

  it("writes a moment on the operation's clock", () => {
    const moment = new Date('2027-01-11T20:30:00Z');
    expect(format(moment, 'EEEE d MMMM, h:mm a', 'Australia/Melbourne')).toBe('Tuesday 12 January, 7:30 am');
    expect(format(moment, 'EEEE d MMMM, h:mm a')).toBe('Monday 11 January, 8:30 pm');
    // Stored text: with an offset, and on the operation's clock without one.
    expect(format('2027-01-11T20:30:00.000Z', 'EEE h:mm a', 'Australia/Melbourne')).toBe('Tue 7:30 am');
    expect(format('2027-01-12T07:30', 'EEE h:mm a', 'Australia/Melbourne')).toBe('Tue 7:30 am');
  });

  it('writes a date, a time and a number, and blank for blank', () => {
    expect(format('2027-01-12', 'EEEE', 'America/New_York')).toBe('Tuesday');
    expect(format('15:00', 'h:mm a')).toBe('3:00 pm');
    expect(format(1234.5, 'N2')).toBe('1,234.50');
    expect(format(null, 'EEEE')).toBe('');
  });

  it('refuses what it cannot write', () => {
    expect(() => format(new Date(), null)).toThrow(/pattern must be text/);
    expect(() => format(['2027-01-12'], 'EEEE')).toThrow(/one date, time or number/);
  });
});

describe('services.time.at (BOOKING §8.2)', () => {
  const at = (day: unknown, time: unknown, zone = 'Australia/Melbourne') => buildTimeModule(zone).functions.at.fn(day, time);

  it("is the moment of the clock time on that day, in the operation's zone", () => {
    expect(at('2027-01-12', '07:30')).toEqual(new Date('2027-01-11T20:30:00Z'));
    // Midnight there, as a date attribute arrives; and any other moment that day.
    expect(at(new Date('2027-01-11T13:00:00Z'), '07:30')).toEqual(new Date('2027-01-11T20:30:00Z'));
    expect(at(new Date('2027-01-12T10:00:00Z'), '7:30:15')).toEqual(new Date('2027-01-11T20:30:15Z'));
    expect(at('2027-01-12', '07:30', 'UTC')).toEqual(new Date('2027-01-12T07:30:00Z'));
    // Either side of the end of daylight saving, 4 April 2027.
    expect(at('2027-04-03', '07:30')).toEqual(new Date('2027-04-02T20:30:00Z'));
    expect(at('2027-04-04', '07:30')).toEqual(new Date('2027-04-03T21:30:00Z'));
  });

  it('is blank for blank, and refuses what is no day or no time', () => {
    expect(at(null, '07:30')).toBeNull();
    expect(at('2027-01-12', '')).toBeNull();
    for (const day of ['Tuesday', 7]) expect(() => at(day, '07:30')).toThrow(/must be a date/);
    for (const time of ['half past', '25:00', '07:30:99', 7]) expect(() => at('2027-01-12', time)).toThrow(/must be a time/);
  });

  it('both are readable from any tier', () => {
    const { format, at: moment } = buildTimeModule().functions;
    expect([format.kind, moment.kind]).toEqual(['read', 'read']);
  });
});
