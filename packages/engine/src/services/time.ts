// services.time — clock times and dates the language cannot work out itself:
// hours between two times (2026-09-23), a value written for people, and the
// moment of a clock time on a day (BOOKING §8.2, 2026-12-31).
//
// A `time` field holds 'HH:MM' as a zone-less string, and the DSL has no way to
// subtract two of them: `'17:00' - '07:00'` is an error, so is date minus date,
// and there is no substring, split or numeric cast to build one out of. A shift
// report's work_hours — the number that prices every resource — cannot be
// worked out without this.
//
// It is a service rather than a new operator because **operators are language
// and calculations are capability** (the user's rule, 2026-09-23). Subtracting
// two times is the same shape as a geography lookup: a calculation over values
// that the host performs. Adding an operator would touch the grammar, the
// validator and every host; adding a module touches none of them.
//
// Pure — no store, no host state — so it sits beside `geo` here and every host
// gets it by registering the module, exactly as `geo` is registered.
//
// No dependency. The module is itself the boundary: if a date library is ever
// wanted, it slots in behind these functions and not one script changes. Time
// zones are `@fluxus/dsl`'s `timeZone.ts`, which the evaluator shares, and
// `format` is the formatter page columns and PDFs use (`../format.ts`).

import { DEFAULT_TIME_ZONE, dayOf, readMoment, type ServiceModuleDef } from '@fluxus/dsl';
import { formatValue } from '../format';

/** 'HH:MM' (or 'HH:MM:SS') → minutes since midnight. Null when it is not a time. */
function minutesOf(raw: unknown): number | null {
  if (typeof raw === 'number') return null;
  const text = String(raw ?? '').trim();
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

const blank = (v: unknown) => v === null || v === undefined || v === '';

function format(value: unknown, pattern: unknown, timeZone: string): string {
  if (typeof pattern !== 'string') throw new Error("services.time.format: the pattern must be text, like 'd MMMM yyyy'");
  if (typeof value === 'object' && value !== null && !(value instanceof Date)) {
    throw new Error('services.time.format writes one date, time or number');
  }
  return formatValue(value, pattern, { timeZone });
}

function at(day: unknown, time: unknown, timeZone: string): Date | null {
  if (blank(day) || blank(time)) return null;
  const moment = day instanceof Date ? day : typeof day === 'string' ? readMoment(day.trim(), timeZone) : null;
  if (moment === null || Number.isNaN(moment.getTime())) throw new Error('services.time.at: the first value must be a date');
  const [hours, ...rest] = String(time).trim().split(':');
  const clock = [hours.padStart(2, '0'), ...rest].join(':');
  const found = minutesOf(time) === null ? null : readMoment(`${dayOf(moment, timeZone)}T${clock}`, timeZone);
  if (found === null) throw new Error("services.time.at: the second value must be a time, like '07:30'");
  return found;
}

/**
 * `timeZone` is the operation's (OPERATION_TIME_ZONE §2.4), handed over by
 * every host that runs its scripts. Absent where a model is only checked.
 */
export function buildTimeModule(timeZone: string = DEFAULT_TIME_ZONE): ServiceModuleDef {
  return {
    name: 'time',
    description: "Clock times and dates, in the operation's time zone.",
    functions: {
      hoursBetween: {
        params: ['start', 'end'],
        description:
          "Hours from one 'HH:MM' to another, as a decimal. An end at or before the start is the next day, so 18:00 to 06:00 is 12 — a night shift, not an error. Blank either side gives 0.",
        kind: 'read',
        fn: (start, end) => {
          const from = minutesOf(start);
          const to = minutesOf(end);
          // A blank pair answers 0 rather than failing: a half-filled draft is
          // ordinary, and a hook that throws on one cannot be run at all.
          if (from === null || to === null) return 0;
          // Equal times are a full day, not nothing — a shift booked 06:00 to
          // 06:00 ran for 24 hours. Only the blank case above is zero.
          const span = to > from ? to - from : to - from + 24 * 60;
          // Two decimals: minutes divide into hours exactly at this precision
          // for every whole minute, and the raw division does not (10 minutes
          // is 0.16666…). Every caller of this multiplies it by a rate.
          return Math.round((span / 60) * 100) / 100;
        },
      },
      format: {
        params: ['value', 'pattern'],
        description:
          "A date, time or number as text, with the codes page columns use: 'EEEE d MMMM' gives Tuesday 12 January, 'h:mm a' gives 7:30 am. Blank gives blank.",
        kind: 'read',
        fn: (value, pattern) => format(value, pattern, timeZone),
      },
      at: {
        params: ['day', 'time'],
        description: "The moment of a clock time on a day: at(day, '07:30'). Blank either side gives blank.",
        kind: 'read',
        fn: (day, time) => at(day, time, timeZone),
      },
    },
  };
}
