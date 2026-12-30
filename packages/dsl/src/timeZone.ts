// Calendar dates and moments in the operation's time zone (docs/OPERATION_TIME_ZONE.md
// §2.5). One rule: a calendar date is midnight in the zone, and calendar
// arithmetic is done in the zone. The evaluator, the in-memory query and the
// engine all come here; nothing else turns one into the other, and nothing
// reads the computer's own zone.
//
// Done with the runtime's `Intl`, no dependency. If this grows past a few
// functions, a date library slots in behind it.
//
// A clock time that a daylight-saving change skips, or gives twice, is read as
// Postgres reads it (`timestamp AT TIME ZONE zone`), so a query answers the
// same in the database and in memory: a skipped time by the offset before the
// change, a repeated one as the second of the two.

/** The zone of an evaluation whose host names none. */
export const DEFAULT_TIME_ZONE = 'UTC';

export type CalendarMove = 'adddays' | 'addmonths' | 'addyears';

const formats = new Map<string, Intl.DateTimeFormat>();

function formatFor(timeZone: string): Intl.DateTimeFormat {
  let format = formats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', era: 'short',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    formats.set(timeZone, format);
  }
  return format;
}

/** Whether the runtime knows a zone by this name. */
export function isTimeZone(name: string): boolean {
  // An offset ('+10:00') is accepted by Intl, but it is not a named zone.
  if (!/^[A-Za-z]/.test(name)) return false;
  try {
    formatFor(name);
    return true;
  } catch {
    return false;
  }
}

/**
 * What the zone's clock shows at a moment, held as a Date whose UTC fields are
 * the clock's — a shape for working with, never a moment to hand on.
 */
export function clockAt(moment: Date, timeZone: string): Date {
  if (timeZone === 'UTC') return new Date(moment.getTime());
  const p: Record<string, string> = {};
  for (const part of formatFor(timeZone).formatToParts(moment)) p[part.type] = part.value;
  const clock = new Date(0);
  const year = p.era === 'BC' ? 1 - Number(p.year) : Number(p.year);
  clock.setUTCFullYear(year, Number(p.month) - 1, Number(p.day));
  clock.setUTCHours(Number(p.hour), Number(p.minute), Number(p.second), ((moment.getTime() % 1000) + 1000) % 1000);
  return clock;
}

const DAY_MS = 86_400_000;

/** The moment the zone's clock shows `clock` (see `clockAt`). */
export function momentOf(clock: Date, timeZone: string): Date {
  if (timeZone === 'UTC') return new Date(clock.getTime());
  const wall = clock.getTime();
  const offsetAt = (ms: number) => clockAt(new Date(ms), timeZone).getTime() - ms;
  // The offsets a day either side; they differ only when a change is near.
  const before = offsetAt(wall - DAY_MS);
  const after = offsetAt(wall + DAY_MS);
  if (before === after || offsetAt(wall - after) === after) return new Date(wall - after);
  return new Date(wall - before);
}

/** A moment moved on the zone's calendar: the clock time stays, whatever daylight saving does between. */
export function moveOnCalendar(moment: Date, method: CalendarMove, n: number, timeZone: string): Date {
  const clock = clockAt(moment, timeZone);
  const whole = Math.trunc(n);
  if (method === 'adddays') clock.setUTCDate(clock.getUTCDate() + whole);
  else if (method === 'addmonths') clock.setUTCMonth(clock.getUTCMonth() + whole);
  else clock.setUTCFullYear(clock.getUTCFullYear() + whole);
  return Number.isNaN(clock.getTime()) ? clock : momentOf(clock, timeZone);
}

/** The calendar day a moment falls on in the zone, `YYYY-MM-DD`. */
export function dayOf(moment: Date, timeZone: string): string {
  return clockAt(moment, timeZone).toISOString().slice(0, 10);
}

/**
 * The calendar day when the moment is the day's start in the zone, else null.
 * The start is midnight, or the first moment after it where daylight saving
 * skips midnight. Whole seconds, so a stray millisecond does not hide it.
 */
export function wholeDayOf(moment: Date, timeZone: string): string | null {
  if (Number.isNaN(moment.getTime())) return null;
  const day = dayOf(moment, timeZone);
  const start = momentOf(new Date(`${day}T00:00:00Z`), timeZone).getTime();
  return Math.floor(moment.getTime() / 1000) * 1000 === start ? day : null;
}
