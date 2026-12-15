// The shared formatter (PDF_SERVICE §3): page columns and document templates.
// Column behaviour is covered by page-runtime's columnFormat tests; here, what
// moving it changed — zones, text-read dates and times, a fixed language — and
// `formatValue`, which reads a value's kind from the value.

import { describe, expect, it } from 'vitest';
import { formatDateTime, formatNumber, formatTime, formatValue } from '../src/format';

describe('dates in a given zone', () => {
  const instant = '2026-12-15T22:30:00Z'; // 9:30 am on the 16th in Melbourne (UTC+11)

  it('reads the parts on that zone\'s clock', () => {
    expect(formatDateTime(instant, 'd MMMM yyyy h:mm a', 'Australia/Melbourne')).toBe('16 December 2026 9:30 am');
    expect(formatDateTime(instant, 'd MMMM yyyy h:mm a', 'UTC')).toBe('15 December 2026 10:30 pm');
    expect(formatDateTime(instant, 'HH:mm', 'UTC')).toBe('22:30');
  });

  it('writes the short form in English (en-AU) order', () => {
    expect(formatDateTime(instant, undefined, 'UTC')).toMatch(/^15\/12\/(20)?26/);
  });

  it('lays out a calendar date from its text, whatever the zone', () => {
    expect(formatDateTime('2026-12-16', 'dd/MM/yyyy', 'America/Los_Angeles')).toBe('16/12/2026');
    expect(formatDateTime('2026-12-16', 'd MMMM yyyy', 'Pacific/Kiritimati')).toBe('16 December 2026');
    expect(formatDateTime('2026-12-16', undefined)).toMatch(/^16\/12\/(20)?26$/);
  });

  it('lays out a time from its text', () => {
    expect(formatTime('14:05', 'h:mm a')).toBe('2:05 pm');
    expect(formatTime('00:15', 'h:mm a')).toBe('12:15 am');
  });
});

describe('numbers in English', () => {
  it('groups and rounds', () => {
    expect(formatNumber(1234567.891, 'N2')).toBe('1,234,567.89');
    expect(formatNumber(1234.5, 'C2', { currency: 'AUD' })).toBe('$1,234.50');
  });

  it('draws a plain number for a code that is not a currency', () => {
    expect(formatNumber(1234.5, 'C2', { currency: 'NOPE!' })).toBe('1,234.50');
  });
});

describe('formatValue — the kind read from the value', () => {
  it('blank in, blank out', () => {
    expect(formatValue(null, 'dd/MM/yyyy')).toBe('');
    expect(formatValue(undefined)).toBe('');
    expect(formatValue('', 'N2')).toBe('');
  });

  it('numbers, and numeric text under a numeric code', () => {
    expect(formatValue(1500, 'C2', { currency: 'AUD' })).toBe('$1,500.00');
    expect(formatValue('1500', 'N0')).toBe('1,500');
    expect(formatValue(0.25, 'P0')).toBe('25%');
  });

  it('dates, date-times and times', () => {
    expect(formatValue('2026-12-16', 'd MMMM yyyy')).toBe('16 December 2026');
    expect(formatValue('2026-12-15T22:30:00+00:00', 'd/MM/yyyy h:mm a', { timeZone: 'Australia/Melbourne' })).toBe('16/12/2026 9:30 am');
    expect(formatValue('09:30', 'h:mm a')).toBe('9:30 am');
  });

  it('true/false, with the words given', () => {
    expect(formatValue(true)).toBe('Yes');
    expect(formatValue(false, 'Pass/Fail')).toBe('Fail');
  });

  it('anything else as text', () => {
    expect(formatValue('Pre-purchase', 'dd/MM/yyyy')).toBe('Pre-purchase');
    expect(formatValue('12 Smith St', 'N2')).toBe('12 Smith St');
  });
});
