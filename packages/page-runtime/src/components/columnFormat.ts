// How one cell is drawn: the column's type, and the format that goes with it
// (RECORD_LIST_DESIGN §2). Kept apart from the table itself because it is pure
// — value in, string out — so it can be tested without a DOM, and so display
// conditions (§3, a later step) can override the format without touching the
// table.
//
// The types are the **model's own attribute types** (@fluxus/engine's
// ATTRIBUTE_TYPES), not a second vocabulary: an implementer who wrote
// `decimal` in the SDM writes `decimal` here. `boolean` is the one addition —
// the language has booleans even though no attribute is one, and a GET's
// `returns` expression can hand the table a comparison's answer.
//
// A column works with nothing but a `key` (§7 step 1): every rule below has a
// default, and an unknown type or an unreadable format falls back to plain
// text rather than breaking the row.

import { formatBoolean, formatDateTime, formatNumber, formatTime, geoPointText, listText } from '@fluxus/engine';

/** Column types this step draws. Anything else falls back to text. */
export type ColumnType = 'text' | 'int' | 'decimal' | 'datetime' | 'time' | 'boolean' | 'photo' | 'file' | 'geopoint';

const KNOWN: readonly string[] = ['text', 'int', 'decimal', 'datetime', 'time', 'boolean', 'photo', 'file', 'geopoint'];

/** The declared type, or 'text' for blank/unknown — never an error. */
export const columnType = (type: string | undefined): ColumnType =>
  type && KNOWN.includes(type) ? (type as ColumnType) : 'text';

/** Alignment is derived, never declared (§1.6): numbers right, everything else left. */
export const isRightAligned = (type: string | undefined): boolean => {
  const t = columnType(type);
  return t === 'int' || t === 'decimal';
};

/** Width is a hint in pixels; blank, zero or unreadable means auto (§1.5). */
export const columnWidth = (width: unknown): number | undefined => {
  const n = Number(width);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

/** Nothing to draw. `false` and `0` are values, not blanks. */
const isBlank = (v: unknown): boolean => v === null || v === undefined || v === '';

export const BLANK_CELL = '—';

// ── currency ────────────────────────────────────────────────────────────────

/**
 * The currency code for this cell (§2.4). Either fixed on the column — `AUD`,
 * every row the same — or `row.<field>`, naming a field of the row so each row
 * carries its own. The `row.` prefix is the same one display conditions use
 * (§3), so it is a convention already in the table's vocabulary rather than a
 * new one. It is a field lookup, not an expression.
 */
export function resolveCurrency(currency: string | undefined, row: Record<string, unknown>): string | undefined {
  if (!currency) return undefined;
  const code = currency.startsWith('row.') ? row[currency.slice(4)] : currency;
  return typeof code === 'string' && code.trim() !== '' ? code.trim().toUpperCase() : undefined;
}

// Numbers, dates, times and booleans are written by @fluxus/engine's
// formatter (moved there 2026-12-16, PDF_SERVICE §3), which document templates
// share. Columns pass no time zone — the browser's own, as before.

/** One descriptor bag, or the list a multi attribute holds. */
const descriptors = (value: unknown): Record<string, unknown>[] => {
  const list = Array.isArray(value) ? value : [value];
  return list.filter((v): v is Record<string, unknown> => !!v && typeof v === 'object');
};

// The file's NAME, and deliberately still so. Drawing the image needs a
// presigned URL, and a formatter returns a string that the table renders as
// text — a thumbnail cannot come out of one. The seam a component reaches the
// upload service through now exists (`services.resolveUrl`, 2026-09-23), and a
// `photo` column does draw its thumbnail — but that branch is in the **table**,
// before this is called (`RecordList.photoCell`), which is what keeps this pure
// and string-testable. This stays the answer for a `file`, which is not an
// image, and for any host that supplies no resolver.
function drawDescriptor(value: unknown): string {
  const list = descriptors(value);
  if (list.length === 0) return BLANK_CELL;
  const name = typeof list[0].name === 'string' ? list[0].name : String(list[0].storage_key ?? '');
  return list.length > 1 ? `${name} +${list.length - 1}` : name;
}

// ── points ──────────────────────────────────────────────────────────────────

// The degrees, written the way the record keeps them. A map is a component, not
// a cell: a table of projects wants the coordinate legible next to the name.
//
// A point draws as degrees **even in an undeclared column** (the default case
// below), because the alternative is the raw JSON of the bag. That matters for
// a details table, whose one `value` column holds a different type every row
// and so can declare none of them.

// ── the cell ────────────────────────────────────────────────────────────────

/** Draw one value the way its column says to. Never throws; never empty. */
export function drawCell(
  value: unknown,
  type: string | undefined,
  format: string | undefined,
  currency: string | undefined,
): string {
  const t = columnType(type);
  // A missing value is missing, whatever the type — a blank boolean drawn as
  // "No" would be the table making something up.
  if (isBlank(value) || (Array.isArray(value) && value.length === 0)) return BLANK_CELL;
  const several = listText(value);
  if (several) return several;
  switch (t) {
    case 'int':
    case 'decimal': return formatNumber(value, format, { int: t === 'int', currency });
    case 'datetime': return formatDateTime(value, format);
    case 'time': return formatTime(value, format);
    case 'boolean': return formatBoolean(value, format);
    case 'photo':
    case 'file': return drawDescriptor(value);
    case 'geopoint': return geoPointText(value) || BLANK_CELL;
    default: return typeof value === 'object' ? (geoPointText(value) || JSON.stringify(value)) : String(value);
  }
}
