// Activity over time: one row per thing, one column per date, one small
// coloured square per cell (CONTRIBUTIONS, 2026-09-23). Named for what GitHub's
// contributions graph does, with the days of the week replaced by whatever the
// rows are.
//
// **It knows nothing about shift reports.** It receives cells and rows and
// draws them — no idea what approval means or why a cell is absent. Everything
// specific lives in the GET that supplies the data and in `states`, which names
// the colours. That is what lets the same component show defects raised per
// day without a line changing.
//
// **Rows are the interesting axis, not the calendar.** GitHub gives a row to
// each weekday because it shows one person over a year; here the second thing —
// which work group — matters more than which weekday, so it takes the rows and
// the dates take the columns, one column per date rather than per week.
//
// **The component fills in what is absent.** A query cannot produce the holes:
// "this group, this date, nothing" is a row-by-date cross product, and the DSL
// has no way to multiply rows — no grouping, no list building, no union. So the
// rows and the date range are properties in their own right, and every pairing
// with no cell draws the missing state. The query returns what happened; a hole
// is a drawing rule. It is also why `rows` is not taken from the cells: a work
// group that filed nothing all week has no cells at all, and that group is
// exactly the one worth seeing.

import { useState } from 'react';
import type { PropSchema } from '../manifest';

/** One square that exists. Anything beyond these three shows in the tooltip. */
export interface ContributionCell {
  /** Which row it belongs to — matches a row's `key`. */
  key?: string;
  /** The date it sits under, `2026-09-14`. A plain string, compared as text. */
  date?: string;
  /** Which of the named states it is in. */
  state?: string;
  [field: string]: unknown;
}

/** One row of the grid, and its order. */
export interface ContributionRow {
  key?: string;
  label?: string;
  /** A second line under the label — a manager's name. That is the point: one
   *  row for everything would show Wednesday was missing without saying who to
   *  ask. */
  sublabel?: string;
}

/** A state and the colour it draws in, named by the page. */
export interface ContributionState {
  state?: string;
  colour?: string;
  label?: string;
}

// A short set of plain colour words plus anything CSS understands. The page
// names them; nothing here decides that `approved` is green.
const UNKNOWN_COLOUR = '#cbd5e1';
const NAMED: Record<string, string> = {
  green: '#16a34a',
  amber: '#f59e0b',
  orange: '#ea580c',
  red: '#dc2626',
  blue: '#2563eb',
  purple: '#7c3aed',
  grey: '#94a3b8',
  gray: '#94a3b8',
};

const colourOf = (colour: string | undefined): string =>
  (colour && (NAMED[colour.toLowerCase()] ?? colour)) || UNKNOWN_COLOUR;

/**
 * A date is a plain string, `2026-09-14`, and nothing else — no time, no zone,
 * compared as text.
 *
 * This matters more than it looks. A moment that is not midnight in the
 * operation's time zone arrives with a time, in UTC, so its first ten characters
 * can be the day before, and an Australian shift would draw one column to the
 * left. Carrying no time at all means there
 * is nothing to convert — which is why a `datetime` handed straight here is a
 * defect the component reports rather than drawing something wrong.
 */
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const isPlainDate = (value: unknown): value is string =>
  typeof value === 'string' && DATE.test(value);

/** The next day, by arithmetic on the text — no zone, no instant. */
function nextDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  // UTC throughout: this is text arithmetic wearing a Date, and the value never
  // leaves as anything but `yyyy-mm-dd`.
  const at = new Date(Date.UTC(y, m - 1, d + 1));
  return at.toISOString().slice(0, 10);
}

/**
 * Every date from `from` to `to` inclusive, one column each. No week grouping,
 * no month headers, no weekend shading — a pipeline works Saturdays.
 *
 * With no range given it is the range present in the cells. A range that runs
 * backwards draws nothing rather than looping.
 */
export function dateColumns(from: string, to: string, limit = 400): string[] {
  if (!isPlainDate(from) || !isPlainDate(to) || from > to) return [];
  const out: string[] = [];
  for (let at = from; at <= to && out.length < limit; at = nextDate(at)) out.push(at);
  return out;
}

/**
 * The cell for a row and a date. **The last of two wins**, and the tooltip says
 * so rather than the grid quietly showing one of them.
 *
 * The slot key joins the two with `\u0000` — written as the escape, never as a
 * literal control character, which turns the file into a binary blob git cannot
 * diff or blame. A separator that cannot occur in either half is what keeps
 * `'a b' + '2026-09-14'` from colliding with `'a' + 'b 2026-09-14'`.
 */
export function indexCells(cells: ContributionCell[]): {
  at: Map<string, ContributionCell>;
  doubled: Set<string>;
  badDates: number;
} {
  const at = new Map<string, ContributionCell>();
  const doubled = new Set<string>();
  let badDates = 0;
  for (const cell of cells) {
    if (!isPlainDate(cell?.date)) {
      badDates += 1;
      continue;
    }
    const slot = `${String(cell.key ?? '')}\u0000${cell.date}`;
    if (at.has(slot)) doubled.add(slot);
    at.set(slot, cell);
  }
  return { at, doubled, badDates };
}

const asList = <T,>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

/** The fields a tooltip shows beneath the headline — everything else on a cell. */
const OWN_FIELDS = new Set(['key', 'date', 'state']);

function tooltip(
  cell: ContributionCell | undefined,
  rowLabel: string,
  date: string,
  stateLabel: string,
  doubled: boolean,
): string {
  const lines = [`${rowLabel} · ${date}`, stateLabel];
  if (cell) {
    for (const [name, value] of Object.entries(cell)) {
      if (OWN_FIELDS.has(name)) continue;
      if (value === null || value === undefined || value === '') continue;
      lines.push(`${name}: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`);
    }
  }
  if (doubled) lines.push('More than one entry for this day — the last is shown');
  return lines.join('\n');
}

interface ContributionsProps {
  title?: string;
  cells?: ContributionCell[];
  rows?: ContributionRow[];
  states?: ContributionState[];
  /** Which state to draw where a row has no cell for a date. Blank leaves the
   *  square empty. */
  missingState?: string;
  from?: string;
  to?: string;
  emptyMessage?: string;
  /** Named callback: a square was clicked. **Emits the whole cell** — the
   *  consumer takes what it needs (the user's ruling, 2026-09-23). */
  onSelect?: (cell: ContributionCell) => void;
}

function ContributionsComponent({
  title, cells, rows, states, missingState, from, to, emptyMessage, onSelect,
}: ContributionsProps) {
  const cellList = asList<ContributionCell>(cells);
  const rowList = asList<ContributionRow>(rows);
  const stateList = asList<ContributionState>(states);
  const [hover, setHover] = useState<string | null>(null);

  const { at, doubled, badDates } = indexCells(cellList);

  // A `datetime` field handed straight to this component is a defect, and it
  // says so in place of the grid rather than drawing something wrong.
  if (badDates > 0 && at.size === 0) {
    return (
      <div className="cb-root">
        {title && <h3 className="cb-title">{title}</h3>}
        <div className="cb-error">
          {badDates} cell{badDates === 1 ? '' : 's'} carry no plain date. A date here is
          <code> 2026-09-14</code> and nothing else — project the GET&apos;s dates as text.
        </div>
      </div>
    );
  }

  const dates = [...at.values()].map((c) => c.date as string).sort();
  const first = isPlainDate(from) ? from : dates[0];
  const last = isPlainDate(to) ? to : dates[dates.length - 1];
  const columns = first && last ? dateColumns(first, last) : [];

  const byState = new Map(
    stateList.filter((s) => s.state).map((s) => [String(s.state), s]),
  );

  // A state not named in `states` draws in a neutral grey and is counted under
  // the grid, rather than being dropped — the same rule the table uses for a
  // row it cannot place: show it so it can be fixed.
  const unnamed = new Set<string>();

  if (rowList.length === 0) {
    return (
      <div className="cb-root">
        {title && <h3 className="cb-title">{title}</h3>}
        <div className="cb-empty">{emptyMessage ?? 'Nothing to show.'}</div>
      </div>
    );
  }

  return (
    <div className="cb-root">
      {title && <h3 className="cb-title">{title}</h3>}
      {/* Wide grids scroll sideways inside their own box with the row labels
          held still, the way a wide table does. The page itself never scrolls
          sideways. */}
      <div className="cb-scroll">
        <table className="cb-grid">
          <thead>
            <tr>
              <th className="cb-rowhead cb-corner" />
              {columns.map((date) => (
                <th key={date} className="cb-datehead" scope="col">
                  <span className="cb-date">{date.slice(8)}</span>
                  <span className="cb-month">{date.slice(5, 7)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rowList.map((row, i) => {
              const key = String(row.key ?? '');
              const label = row.label ?? key;
              return (
                <tr key={`${i}:${key}`}>
                  <th className="cb-rowhead" scope="row">
                    <span className="cb-rowlabel">{label}</span>
                    {row.sublabel && <span className="cb-sublabel">{row.sublabel}</span>}
                  </th>
                  {columns.map((date) => {
                    const slot = `${key}\u0000${date}`;
                    const cell = at.get(slot);
                    // A hole is a drawing rule, not data.
                    const stateName = cell ? String(cell.state ?? '') : (missingState ?? '');
                    const state = byState.get(stateName);
                    if (stateName && !state) unnamed.add(stateName);
                    // Blank `missingState` leaves the square empty rather than
                    // drawing a colour nobody asked for.
                    const empty = !cell && !missingState;
                    const stateLabel = state?.label ?? (stateName || 'No entry');
                    const tip = tooltip(cell, label, date, stateLabel, doubled.has(slot));
                    return (
                      <td key={date} className="cb-cell">
                        <button
                          type="button"
                          className={`cb-square${empty ? ' cb-square--empty' : ''}${hover === slot ? ' cb-square--hover' : ''}`}
                          style={empty ? undefined : { background: colourOf(state?.colour) }}
                          title={tip}
                          aria-label={`${tip.split('\n')[0]} — ${stateLabel}`}
                          onMouseEnter={() => setHover(slot)}
                          onMouseLeave={() => setHover((h) => (h === slot ? null : h))}
                          onClick={() => onSelect?.(cell ?? { key, date, state: stateName || undefined })}
                        />
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Colour alone must not be the only difference: a red/green pair is the
          most common colour blindness there is, and this is exactly that case.
          The legend does the real work — a tooltip is a convenience, not
          reachable by keyboard and treated inconsistently by screen readers. */}
      {stateList.length > 0 && (
        <div className="cb-legend">
          {stateList.map((s, i) => (
            <span key={`${i}:${s.state}`} className="cb-key">
              <span className="cb-swatch" style={{ background: colourOf(s.colour) }} />
              {s.label ?? s.state}
            </span>
          ))}
        </div>
      )}

      {unnamed.size > 0 && (
        <div className="cb-note">
          {unnamed.size} state{unnamed.size === 1 ? '' : 's'} not named in the legend, drawn grey:{' '}
          {[...unnamed].join(', ')}
        </div>
      )}
      {badDates > 0 && (
        <div className="cb-note">
          {badDates} cell{badDates === 1 ? '' : 's'} skipped — a date must read <code>2026-09-14</code>.
        </div>
      )}
    </div>
  );
}

// Squares are fixed and small, and the grid does not stretch to fill its
// container: six columns stretched across a wide page reads as a table, not a
// glance. `width: auto` on the table is the whole of that.
const css = `
  .cb-root { font-family: system-ui, sans-serif; box-sizing: border-box; height: 100%; overflow: auto; color: #1e293b; }
  .cb-title { font-size: 1rem; margin: 0 0 0.75rem; }
  .cb-empty { color: #94a3b8; font-size: 0.8rem; }
  .cb-error { color: #b91c1c; font-size: 0.8rem; line-height: 1.5; }
  .cb-error code, .cb-note code { background: #f1f5f9; border-radius: 3px; padding: 0 3px; font-size: 0.75rem; }
  .cb-scroll { overflow-x: auto; max-width: 100%; }
  .cb-grid { border-collapse: separate; border-spacing: 3px; width: auto; }
  .cb-corner { background: #fff; }
  /* The row labels are held still while the dates scroll under them. */
  .cb-rowhead { position: sticky; left: 0; z-index: 1; background: #fff; text-align: left; font-weight: 500; padding: 0 10px 0 0; white-space: nowrap; }
  .cb-rowlabel { display: block; font-size: 0.75rem; color: #0f172a; }
  .cb-sublabel { display: block; font-size: 0.65rem; color: #64748b; }
  .cb-datehead { font-weight: 500; padding: 0 0 2px; }
  .cb-date { display: block; font-size: 0.65rem; color: #334155; text-align: center; }
  .cb-month { display: block; font-size: 0.55rem; color: #94a3b8; text-align: center; }
  .cb-cell { padding: 0; }
  .cb-square { display: block; width: 16px; height: 16px; border: none; border-radius: 3px; padding: 0; cursor: pointer; background: ${UNKNOWN_COLOUR}; }
  .cb-square--empty { background: transparent; border: 1px dashed #e2e8f0; }
  .cb-square--hover { outline: 2px solid #0f172a; outline-offset: 1px; }
  .cb-legend { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 10px; font-size: 0.7rem; color: #475569; }
  .cb-key { display: inline-flex; align-items: center; gap: 5px; }
  .cb-swatch { width: 10px; height: 10px; border-radius: 2px; }
  .cb-note { margin-top: 8px; font-size: 0.7rem; color: #b45309; }
`;

// `states` declares its item shape, without which the property is read-only in
// the page builder: nothing may guess what an undeclared item holds. `cells`
// and `rows` need none — that rule only bites static configuration, which the
// builder must be able to author.
const stateItems: PropSchema[] = [
  { name: 'state',  kind: 'static-config', type: 'string', required: true,  description: "The state as a cell spells it — 'approved'" },
  { name: 'colour', kind: 'static-config', type: 'string', required: false, description: 'green, amber, orange, red, blue, purple, grey — or any CSS colour' },
  { name: 'label',  kind: 'static-config', type: 'string', required: false, description: 'What the legend and the tooltip say' },
];

const schema: PropSchema[] = [
  { name: 'title',        kind: 'static-config', type: 'string',   required: false, description: 'Heading above the grid' },
  { name: 'cells',        kind: 'dynamic-data',  type: 'array',    required: true,  description: 'One entry per square that exists: key, date (2026-09-14), state — plus anything else, shown in the tooltip and emitted on a click' },
  { name: 'rows',         kind: 'dynamic-data',  type: 'array',    required: true,  description: 'The rows and their order: key, label, optional sublabel' },
  { name: 'states',       kind: 'static-config', type: 'array',    required: true,  description: 'The states and their colours — every one is named in the legend', items: stateItems },
  { name: 'missingState', kind: 'static-config', type: 'string',   required: false, description: 'Which state to draw where a row has no cell for a date — blank leaves the square empty' },
  { name: 'from',         kind: 'static-config', type: 'string',   required: false, description: 'First date drawn, 2026-09-14 — blank for the range present in the cells' },
  { name: 'to',           kind: 'static-config', type: 'string',   required: false, description: 'Last date drawn — blank for the range present in the cells' },
  { name: 'emptyMessage', kind: 'static-config', type: 'string',   required: false, description: 'Shown when there are no rows' },
  { name: 'onSelect',     kind: 'callback',      type: 'function', required: false, description: 'A square was clicked — emits the whole cell' },
];

export const Contributions = Object.assign(ContributionsComponent, { css, schema });
