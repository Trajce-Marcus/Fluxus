// What a calendar draws, worked out from what its page gave it
// (docs/CALENDAR.md §2). Pure, so it is tested without a DOM: the drawing is in
// Calendar.tsx, and the grid itself in CalendarGrid.tsx.
//
// A block is a thing at a time. Nothing here knows what a booking, a job or a
// drive is; a block says when it is, what it says, whose it is and its state,
// and the page's `states` say how each state looks.

export const COLOURS = ['blue', 'green', 'grey', 'yellow', 'red', 'purple'] as const;
export type Colour = (typeof COLOURS)[number];

export const LOOKS = ['solid', 'dashed', 'striped', 'strip'] as const;
export type Look = (typeof LOOKS)[number];

export const VIEWS = ['day', 'week', 'month'] as const;
export type CalendarView = (typeof VIEWS)[number];

/** How a state looks and behaves, as the page's author set it. */
export interface CalendarState {
  /** The state's name: what a block's `state` holds, and what the key says. */
  name: string;
  colour: Colour;
  look: Look;
  /** Whether a click on one tells the page. */
  clickable: boolean;
  /** Starts hidden while Everyone is shown. */
  hideForEveryone: boolean;
}

/** A block ready to draw. */
export interface CalendarBlock {
  id: string;
  start: Date;
  end: Date;
  /** It is about its whole day, not a time in it: drawn above the hours. */
  wholeDay: boolean;
  title: string;
  lines: string[];
  /** Said before the time, on the same line. */
  timeLabel: string;
  /** Where its directions open; null when it has none. */
  directions: string | null;
  person: string | null;
  state: CalendarState;
  colour: Colour;
  /** The block exactly as the page gave it: what a click hands back. */
  given: Record<string, unknown>;
}

const oneOf = <T extends string>(list: readonly T[], value: unknown, otherwise: T): T =>
  list.includes(value as T) ? (value as T) : otherwise;

const text = (value: unknown): string => (value === null || value === undefined ? '' : String(value));

const isRow = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function readStates(value: unknown): CalendarState[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRow).filter((s) => text(s.name) !== '').map((s) => ({
    name: text(s.name),
    colour: oneOf(COLOURS, s.colour, 'grey'),
    look: oneOf(LOOKS, s.look, 'solid'),
    clickable: s.clickable === true,
    hideForEveryone: s.hideForEveryone === true,
  }));
}

export const readView = (value: unknown): CalendarView => oneOf(VIEWS, value, 'week');

/** A moment, or null for anything that is not one. A date alone is its midnight
 *  here, as the viewer's clock is what the calendar shows. */
function moment(value: unknown): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const t = value instanceof Date ? value : new Date(/^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? `${String(value)}T00:00:00` : String(value));
  return Number.isNaN(t.getTime()) ? null : t;
}

const HOUR = 3_600_000;

/** Google Maps with the drive on it. With no `from` it starts from where the
 *  person is. Needs no key: it is an ordinary link. */
export function directionsUrl(from: unknown, to: unknown): string | null {
  const [origin, destination] = [text(from).trim(), text(to).trim()];
  if (destination === '') return null;
  return `https://www.google.com/maps/dir/?${new URLSearchParams({ api: '1', ...(origin && { origin }), destination, travelmode: 'driving' })}`;
}

/** When a block is: its whole `day`, or from any two of its start, end and hours. */
function when(row: Record<string, unknown>): { start: Date; end: Date; wholeDay: boolean } | null {
  const day = moment(row.day);
  if (day) return { start: startOfDay(day), end: addDays(startOfDay(day), 1), wholeDay: true };
  const start = moment(row.start);
  const end = moment(row.end);
  const hours = row.hours === null || row.hours === undefined || row.hours === '' ? NaN : Number(row.hours);
  const span = start && end ? { start, end }
    : start && hours > 0 ? { start, end: new Date(start.getTime() + hours * HOUR) }
      : end && hours > 0 ? { start: new Date(end.getTime() - hours * HOUR), end }
        : null;
  return span && span.end > span.start ? { ...span, wholeDay: false } : null;
}

/**
 * The blocks to draw, in order, and how many could not be: a block that does not
 * say when it is has no place on a calendar. `value` is a list of blocks, or
 * lists within lists however deep: a page puts two reads together, and a read
 * may itself answer in several lists, one of them a list for each day. A state the
 * page did not describe is drawn plain and joins the key, so nothing goes
 * missing for want of a setting.
 */
export function readBlocks(value: unknown, declared: readonly CalendarState[]): { blocks: CalendarBlock[]; states: CalendarState[]; skipped: number } {
  const states = new Map(declared.map((s) => [s.name, s]));
  const rows = (Array.isArray(value) ? value.flat(Infinity) : []).filter(isRow);
  const blocks: CalendarBlock[] = [];
  rows.forEach((row, i) => {
    const span = when(row);
    if (!span) return;
    const name = text(row.state);
    let state = states.get(name);
    if (!state) {
      state = { name, colour: 'grey', look: 'solid', clickable: false, hideForEveryone: false };
      states.set(name, state);
    }
    const lines = (Array.isArray(row.text) ? row.text.map(text) : text(row.text).split('\n')).filter((l) => l.trim() !== '');
    blocks.push({
      id: text(row.id) || `block-${i}`, ...span, title: text(row.title), lines,
      timeLabel: text(row.time_label), directions: directionsUrl(row.directions_from, row.directions_to),
      person: text(row.person) || null, state, colour: oneOf(COLOURS, row.colour, state.colour), given: row,
    });
  });
  // A whole day's first, then by when they start; two of one day by whose they are.
  blocks.sort((a, b) => a.start.getTime() - b.start.getTime() || Number(b.wholeDay) - Number(a.wholeDay)
    || (a.wholeDay ? (a.person ?? '').localeCompare(b.person ?? '') : 0));
  return { blocks, states: [...states.values()], skipped: rows.length - blocks.length };
}

/** The people the blocks belong to, by name. */
export const peopleOf = (blocks: readonly CalendarBlock[]): string[] =>
  [...new Set(blocks.flatMap((b) => (b.person ? [b.person] : [])))].sort((a, b) => a.localeCompare(b));

/** The states that start hidden: only with Everyone, and only where there is a
 *  picker to have chosen Everyone in. */
export const hiddenAtFirst = (states: readonly CalendarState[], people: readonly string[], person: string | null): string[] =>
  people.length > 0 && person === null ? states.filter((s) => s.hideForEveryone).map((s) => s.name) : [];

export const shownBlocks = (blocks: readonly CalendarBlock[], person: string | null, hidden: readonly string[]): CalendarBlock[] =>
  blocks.filter((b) => (person === null || b.person === person) && !hidden.includes(b.state.name));

/** The blocks that say every word typed, whatever is hidden: those to come first,
 *  the soonest at the top, then the past, the latest first. Strips are not looked in. */
export function findBlocks(blocks: readonly CalendarBlock[], term: string, now: Date): CalendarBlock[] {
  const words = term.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const hits = blocks.filter((b) => {
    const said = [b.title, ...b.lines, b.person ?? ''].join(' ').toLowerCase();
    return b.state.look !== 'strip' && words.every((w) => said.includes(w));
  });
  const past = hits.filter((b) => b.end < now).sort((a, b) => b.start.getTime() - a.start.getTime());
  return [...hits.filter((b) => b.end >= now), ...past];
}

// ── Days ─────────────────────────────────────────────────────────────────────

export const startOfDay = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** By the calendar, not by 24 hours: a day is 23 or 25 when the clocks change. */
export const addDays = (d: Date, n: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** The Monday of a day's week. */
export const monday = (d: Date): Date => addDays(d, -((d.getDay() + 6) % 7));

export const weekOf = (d: Date): Date[] => Array.from({ length: 7 }, (_, i) => addDays(monday(d), i));

export const sameDay = (a: Date, b: Date): boolean => startOfDay(a).getTime() === startOfDay(b).getTime();

/** One step back or forward. A month's step goes by its first day, so that 31
 *  January does not step over February. */
export const step = (view: CalendarView, d: Date, n: 1 | -1): Date =>
  view === 'day' ? addDays(d, n) : view === 'week' ? addDays(d, 7 * n) : new Date(d.getFullYear(), d.getMonth() + n, 1);

/** When a block is, in words: nothing more than its day for a whole one. */
export const blockTimes = (b: CalendarBlock): string => (b.wholeDay ? '' : timesOf(b.start, b.end));

const say = (d: Date, options: Intl.DateTimeFormatOptions): string => d.toLocaleDateString('en-AU', options);

/** What the days shown are called: "11 – 17 January 2027". */
export function rangeTitle(view: CalendarView, d: Date): string {
  if (view === 'day') return `${say(d, { weekday: 'long' })} ${say(d, { day: 'numeric', month: 'long', year: 'numeric' })}`;
  if (view === 'month') return say(d, { month: 'long', year: 'numeric' });
  const [first, last] = [monday(d), addDays(monday(d), 6)];
  const end = say(last, { day: 'numeric', month: 'long', year: 'numeric' });
  if (first.getFullYear() !== last.getFullYear()) return `${say(first, { day: 'numeric', month: 'long', year: 'numeric' })} – ${end}`;
  if (first.getMonth() !== last.getMonth()) return `${say(first, { day: 'numeric', month: 'long' })} – ${end}`;
  return `${first.getDate()} – ${end}`;
}

/** "7:30 am". */
export const clock = (d: Date): string => {
  const h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};

/** "7:30 – 9:30 am", and "11:00 am – 1:00 pm" across noon. */
export const timesOf = (start: Date, end: Date): string => {
  const [a, b] = [clock(start), clock(end)];
  return a.slice(-2) === b.slice(-2) && sameDay(start, end) ? `${a.slice(0, -3)} – ${b}` : `${a} – ${b}`;
};

export const DAY_STARTS = 7;
export const DAY_ENDS = 18;

/** The hours to show on some days: 7 to 6, stretched by a block outside them. */
export function hoursShown(blocks: readonly CalendarBlock[], first: Date, days: number): { from: number; to: number } {
  let from = DAY_STARTS;
  let to = DAY_ENDS;
  const past = addDays(first, days);
  for (const b of blocks) {
    if (b.wholeDay || b.end <= first || b.start >= past) continue;
    if (!sameDay(b.start, new Date(b.end.getTime() - 1))) return { from: 0, to: 24 };
    from = Math.min(from, b.start.getHours());
    to = Math.max(to, sameDay(b.start, b.end) ? b.end.getHours() + (b.end.getMinutes() > 0 ? 1 : 0) : 24);
  }
  return { from, to };
}

// ── The place ────────────────────────────────────────────────────────────────
// A page loads its components again after any activity, which takes them off the
// page for a moment. The calendar's place is kept beside it, in the browser tab.

export interface CalendarPlace {
  day: Date;
  view: CalendarView;
  person: string | null;
  hidden: string[];
}

export const writePlace = (p: CalendarPlace): string =>
  JSON.stringify({ day: `${p.day.getFullYear()}-${String(p.day.getMonth() + 1).padStart(2, '0')}-${String(p.day.getDate()).padStart(2, '0')}`, view: p.view, person: p.person, hidden: p.hidden });

/** A kept place, or null when there is none that can be read. */
export function readPlace(kept: string | null): CalendarPlace | null {
  if (!kept) return null;
  try {
    const p = JSON.parse(kept) as unknown;
    const day = isRow(p) ? moment(p.day) : null;
    if (!isRow(p) || !day) return null;
    return {
      day, view: readView(p.view), person: typeof p.person === 'string' ? p.person : null,
      hidden: Array.isArray(p.hidden) ? p.hidden.filter((h): h is string => typeof h === 'string') : [],
    };
  } catch {
    return null;
  }
}
