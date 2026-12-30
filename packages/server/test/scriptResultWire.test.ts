// What `scripts.query` puts on the wire (DSL_EDITOR_SPEC §10).
//
// The case that matters: a date a script reads becomes a Date at midnight in the
// OPERATION's zone (OPERATION_TIME_ZONE §2.3), and JSON.stringify would send it
// as a UTC instant — so ahead of UTC the tool would report the day before the
// one the record holds. What persists in a record is the wall-clock string, so
// that is what goes back.

import { describe, it, expect } from 'vitest';
import { FkPointer } from '@fluxus/dsl';
import { forWire } from '../src/router';

const MELBOURNE = 'Australia/Melbourne';

describe('forWire', () => {
  it('sends midnight in the zone as its own day, not the UTC instant', () => {
    const d = new Date('2026-06-30T14:00:00Z'); // 1 July in Melbourne
    expect(forWire(d, MELBOURNE)).toBe('2026-07-01');
    // The bug this guards: JSON would have shifted it.
    expect(JSON.stringify(d)).toContain('2026-06-30');
  });

  it('keeps the time when there is one, on the zone’s clock', () => {
    expect(forWire(new Date('2026-06-30T23:30:00Z'), MELBOURNE)).toBe('2026-07-01T09:30:00');
    expect(forWire(new Date('2026-06-30T23:30:00Z'), 'UTC')).toBe('2026-06-30T23:30:00');
  });

  it('reduces an FkPointer to its id', () => {
    expect(forWire(new FkPointer('rt_assets', 'a-1'), MELBOURNE)).toBe('a-1');
  });

  it('walks rows and nested record fields', () => {
    const rows = [
      { id: 'r1', type: 'assets', fields: { due: new Date('2026-06-30T14:00:00Z'), owner: new FkPointer('rt_people', 'p-9') } },
      { id: 'r2', type: 'assets', fields: { due: null, owner: null } },
    ];
    expect(forWire(rows, MELBOURNE)).toEqual([
      { id: 'r1', type: 'assets', fields: { due: '2026-07-01', owner: 'p-9' } },
      { id: 'r2', type: 'assets', fields: { due: null, owner: null } },
    ]);
  });

  it('leaves scalars, null and empty string alone', () => {
    expect(forWire(null, MELBOURNE)).toBe(null);
    expect(forWire('', MELBOURNE)).toBe('');
    expect(forWire(0, MELBOURNE)).toBe(0);
    expect(forWire(false, MELBOURNE)).toBe(false);
  });

  it('does not hang on a cycle', () => {
    const a: Record<string, unknown> = { name: 'a' };
    a.self = a;
    expect(() => forWire(a, MELBOURNE)).not.toThrow();
  });
});
