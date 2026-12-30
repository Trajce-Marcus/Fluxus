// Formatting a value for people: numbers, dates and times with the page
// columns' codes (RECORD_LIST_DESIGN §2). Moved here from page-runtime's
// columnFormat 2026-12-16 so page columns and document templates
// (`{{format value "pattern"}}`, PDF_SERVICE §3) write values the same way.
//
// Three things changed as it moved (PDF_SERVICE §3):
//  - a date's parts are read in a **given time zone** (`Intl.DateTimeFormat`),
//    not with `getHours()` and friends, which answer only in the machine's
//    own. No zone given = the machine's (a browser's), as columns had;
//  - a `time` (`HH:MM`) and a date (`YYYY-MM-DD`) are laid out **from their
//    text**, never through a `Date`, which a zone would shift;
//  - the language is fixed: **English (`en-AU`)**, not the machine's.
//
// Pure — value in, string out — and it never throws: a value that does not
// read as its kind is shown as it is.

import { readMoment } from '@fluxus/dsl';

/** The one language values are written in (PDF_SERVICE §3). */
export const FORMAT_LOCALE = 'en-AU';

// ── numbers ─────────────────────────────────────────────────────────────────

// Standard numeric format strings, as .NET writes them and as spreadsheets
// echo: a letter and an optional digit count. N groups thousands, F does not,
// C is money, P is a percentage. Anything else falls back to the default.
const NUMBER_FORMAT = /^([NFCP])(\d*)$/i;

/** Whether a pattern is one of the numeric codes. */
export const isNumberPattern = (pattern: string | undefined): boolean => !!pattern && NUMBER_FORMAT.test(pattern.trim());

/**
 * A number, with a numeric code or (none / unreadable) the default: no
 * decimals for an int, up to two otherwise. `C` takes the currency's symbol
 * when a code is given — `narrowSymbol`, so AUD is `$`, never `A$`
 * (2026-09-23) — and is a plain number without one.
 */
export function formatNumber(value: unknown, pattern: string | undefined, opts: { int?: boolean; currency?: string } = {}): string {
  const n = typeof value === 'number' ? value : Number(String(value).replace(/,/g, ''));
  if (!Number.isFinite(n)) return String(value);

  const match = pattern ? NUMBER_FORMAT.exec(pattern.trim()) : null;
  if (!match) {
    return n.toLocaleString(FORMAT_LOCALE, { minimumFractionDigits: 0, maximumFractionDigits: opts.int ? 0 : 2 });
  }
  const letter = match[1].toUpperCase();
  const digits = match[2] === '' ? 2 : Number(match[2]);
  const fraction = { minimumFractionDigits: digits, maximumFractionDigits: digits };
  if (letter === 'C') {
    if (!opts.currency) return n.toLocaleString(FORMAT_LOCALE, fraction);
    try {
      return n.toLocaleString(FORMAT_LOCALE, { style: 'currency', currency: opts.currency, currencyDisplay: 'narrowSymbol', ...fraction });
    } catch {
      return n.toLocaleString(FORMAT_LOCALE, fraction); // not a currency code
    }
  }
  if (letter === 'P') return (n * 100).toLocaleString(FORMAT_LOCALE, fraction) + '%';
  return n.toLocaleString(FORMAT_LOCALE, { ...fraction, useGrouping: letter === 'N' });
}

// ── dates and times ─────────────────────────────────────────────────────────

const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const pad = (n: number) => String(n).padStart(2, '0');

/** The parts a pattern is laid out from — month 1–12, hour 0–23. */
interface DateParts { year: number; month: number; day: number; hour: number; minute: number; second: number }

// Unicode/ICU date tokens — what every date library already speaks, so nobody
// learns ours (RECORD_LIST_DESIGN §2.3). One mercy on top: in a pattern with
// no hour token, lowercase `mm`/`m` mean the month, because `dd/mm/yyyy` is
// how people write a date. With an hour present they mean minutes, as ICU says.
const DATE_TOKEN = /EEEE|EEE|yyyy|yy|MMMM|MMM|MM|M|dd|d|HH|H|hh|h|mm|m|ss|s|a/g;

function layOut(p: DateParts, pattern: string): string {
  const monthly = !/[Hh]/.test(pattern);
  const h12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  const weekday = () => DAYS_LONG[new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay()];
  return pattern.replace(DATE_TOKEN, (token) => {
    switch (token) {
      case 'EEEE': return weekday();
      case 'EEE': return weekday().slice(0, 3);
      case 'yyyy': return String(p.year);
      case 'yy': return pad(p.year % 100);
      case 'MMMM': return MONTHS_LONG[p.month - 1];
      case 'MMM': return MONTHS_LONG[p.month - 1].slice(0, 3);
      case 'MM': return pad(p.month);
      case 'M': return String(p.month);
      case 'dd': return pad(p.day);
      case 'd': return String(p.day);
      case 'HH': return pad(p.hour);
      case 'H': return String(p.hour);
      case 'hh': return pad(h12);
      case 'h': return String(h12);
      case 'mm': return monthly ? pad(p.month) : pad(p.minute);
      case 'm': return monthly ? String(p.month) : String(p.minute);
      case 'ss': return pad(p.second);
      case 's': return String(p.second);
      case 'a': return p.hour < 12 ? 'am' : 'pm';
      default: return token;
    }
  });
}

/** An instant's parts on the clock of `timeZone` (none: the machine's). */
function partsIn(d: Date, timeZone: string | undefined): DateParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23',
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(d);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') % 24, minute: get('minute'), second: get('second') };
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const CLOCK = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;
/** An ISO date-time: a date, `T` or a space, a clock — what stored instants are. */
const DATE_TIME = /^\d{4}-\d{2}-\d{2}[T ]\d{1,2}:\d{2}/;

/**
 * An instant (ISO date-time text or a `Date`), or a calendar date
 * (`YYYY-MM-DD`, laid out from its text — a date has no zone to shift it).
 * Text with a clock but no offset is on `timeZone`'s clock, as everywhere a
 * script reads one. No pattern: the short date and time, or the short date alone.
 */
export function formatDateTime(value: unknown, pattern: string | undefined, timeZone?: string): string {
  const text = value instanceof Date ? '' : String(value).trim();
  const dateOnly = DATE_ONLY.exec(text);
  const p = pattern?.trim() || undefined;
  if (dateOnly) {
    const [year, month, day] = [Number(dateOnly[1]), Number(dateOnly[2]), Number(dateOnly[3])];
    if (month < 1 || month > 12 || day < 1 || day > 31) return text;
    if (p) return layOut({ year, month, day, hour: 0, minute: 0, second: 0 }, p);
    return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString(FORMAT_LOCALE, { dateStyle: 'short', timeZone: 'UTC' });
  }
  const d = value instanceof Date ? value : timeZone ? readMoment(text, timeZone) : new Date(text);
  if (d === null || Number.isNaN(d.getTime())) return String(value);
  if (p) return layOut(partsIn(d, timeZone), p);
  return d.toLocaleString(FORMAT_LOCALE, { dateStyle: 'short', timeStyle: 'short', timeZone });
}

/** A clock reading (`HH:MM` or `HH:MM:SS`), laid out from its text. No
 *  pattern: `HH:MM`. */
export function formatTime(value: unknown, pattern: string | undefined): string {
  const parts = CLOCK.exec(String(value).trim());
  if (!parts) return String(value);
  const [hour, minute, second] = [Number(parts[1]), Number(parts[2]), Number(parts[3] ?? 0)];
  if (!pattern || pattern.trim() === '') return `${pad(hour)}:${pad(minute)}`;
  return layOut({ year: 1970, month: 1, day: 1, hour, minute, second }, pattern.trim());
}

// ── booleans ────────────────────────────────────────────────────────────────

const isTrue = (v: unknown): boolean => v === true || v === 1 || /^(true|yes|y|1)$/i.test(String(v));

/** The format is the two words themselves — `Active/Inactive`; Yes/No by default. */
export function formatBoolean(value: unknown, pattern: string | undefined): string {
  const [yes = 'Yes', no = 'No'] = pattern && pattern.includes('/') ? pattern.split('/') : [];
  return isTrue(value) ? yes : no;
}

/** Several plain values as one text, with commas between them (a list that
 *  takes several); `''` for anything that is not such a list. */
export function listText(value: unknown): string {
  if (!Array.isArray(value) || value.some((v) => v !== null && typeof v === 'object')) return '';
  return value.map((v) => String(v ?? '')).join(', ');
}

// ── a value whose kind is read from it ──────────────────────────────────────

/**
 * Any value, its kind read from the value itself — what a document template
 * has, since it has no column type to go on: a number (or numeric text with a
 * numeric code), true/false, `YYYY-MM-DD`, `HH:MM`, an ISO date-time. **Blank
 * in, blank out** (`''`); anything else is shown as text.
 */
export function formatValue(value: unknown, pattern?: string, opts: { currency?: string; timeZone?: string } = {}): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number') return formatNumber(value, pattern, { currency: opts.currency });
  if (typeof value === 'boolean') return formatBoolean(value, pattern);
  if (value instanceof Date) return formatDateTime(value, pattern, opts.timeZone);
  if (typeof value !== 'string') return String(value);
  const text = value.trim();
  if (DATE_ONLY.test(text) || DATE_TIME.test(text)) return formatDateTime(text, pattern, opts.timeZone);
  if (CLOCK.test(text)) return formatTime(text, pattern);
  if (isNumberPattern(pattern) && text !== '' && Number.isFinite(Number(text.replace(/,/g, '')))) {
    return formatNumber(text, pattern, { currency: opts.currency });
  }
  return value;
}
