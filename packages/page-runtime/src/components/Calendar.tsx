// A calendar (docs/CALENDAR.md): it is given blocks and draws them, a day, a week
// or a month at a time. Model-blind like RecordList — it does not know what a
// booking slot, a job or a drive is, and never works out who is free. The page
// names the GETs that fill `blocks` and says how each state looks; a click hands
// the block back, and the page's script decides what that means.
//
// Times are on the viewer's own clock, as on every other screen
// (OPERATION_TIME_ZONE §3).
//
// This is the part around the grid: the dates, the person picker, the key and a
// phone's row of days. The grid is a library's, in CalendarGrid, loaded only
// when a calendar is drawn.

import { lazy, Suspense, useMemo, useState } from 'react';
import type { PropSchema } from '../manifest';
import { PHONE, usePhone } from '../phone';
import {
  COLOURS, LOOKS, VIEWS, addDays, hiddenAtFirst, hoursShown, monday, peopleOf, rangeTitle, readBlocks, readPlace,
  readStates, readView, sameDay, shownBlocks, startOfDay, step, weekOf, writePlace,
  type CalendarPlace, type CalendarView,
} from './calendarBlocks';

const CalendarGrid = lazy(() => import('./CalendarGrid'));

interface CalendarProps {
  title?: string;
  /** Blocks, or lists of blocks. */
  blocks?: unknown;
  states?: unknown;
  view?: string;
  emptyMessage?: string;
  onSelect?: (block: Record<string, unknown>) => void;
  /** Supplied by the host: which app and slot this is, to keep its place by. */
  place?: string;
  /** Supplied by the host on a phone: the height it had before loading again. */
  heldHeight?: number;
}

const keyOf = (place: string): string => `fluxus:page-runtime:calendar:${place}`;

/** The tab's own storage, which a browser may refuse. */
function kept(place: string | undefined): CalendarPlace | null {
  if (!place) return null;
  try { return readPlace(sessionStorage.getItem(keyOf(place))); } catch { return null; }
}
function keep(place: string | undefined, at: CalendarPlace): void {
  if (!place) return;
  try { sessionStorage.setItem(keyOf(place), writePlace(at)); } catch { /* the place is a convenience */ }
}

const VIEW_NAMES: Record<CalendarView, string> = { day: 'Day', week: 'Week', month: 'Month' };

function CalendarComponent({ title = '', blocks: given, states: declared, view: firstView, emptyMessage, onSelect, place, heldHeight }: CalendarProps) {
  const phone = usePhone();
  const { blocks, states, skipped } = useMemo(() => {
    const read = readBlocks(given, readStates(declared));
    if (read.skipped > 0) console.warn(`[page] Calendar: ${read.skipped} block(s) left out — each needs two of start, end and hours`);
    return read;
  }, [given, declared]);
  const people = useMemo(() => peopleOf(blocks), [blocks]);

  const [at, setAt] = useState<CalendarPlace>(() => {
    const before = kept(place);
    if (before && (before.person === null || people.includes(before.person))) return before;
    return { day: before?.day ?? startOfDay(new Date()), view: before?.view ?? readView(firstView), person: null, hidden: hiddenAtFirst(states, people, null) };
  });
  const go = (change: Partial<CalendarPlace>) => {
    const next = { ...at, ...change };
    setAt(next);
    keep(place, next);
  };

  // A phone shows one day, and offers the key only beside the person picker.
  const view: CalendarView = phone ? 'day' : at.view;
  const withKey = states.length > 1 && (!phone || people.length > 0);
  const shown = useMemo(() => shownBlocks(blocks, at.person, withKey ? at.hidden : []), [blocks, at.person, at.hidden, withKey]);
  const first = view === 'day' ? at.day : monday(at.day);
  const hours = useMemo(() => hoursShown(shown, first, view === 'day' ? 1 : 7), [shown, first.getTime(), view]); // eslint-disable-line react-hooks/exhaustive-deps
  const today = startOfDay(new Date());

  return (
    <div className="cal-root" style={{ minHeight: heldHeight || undefined }}>
      {title && <div className="cal-title">{title}</div>}
      <div className="cal-bar">
        <button className="cal-btn" onClick={() => go({ day: today })}>Today</button>
        <button className="cal-btn" aria-label="Back" onClick={() => go({ day: phone ? addDays(at.day, -7) : step(view, at.day, -1) })}>‹</button>
        <button className="cal-btn" aria-label="Forward" onClick={() => go({ day: phone ? addDays(at.day, 7) : step(view, at.day, 1) })}>›</button>
        <div className="cal-range" aria-live="polite">{phone ? rangeTitle('month', at.day) : rangeTitle(view, at.day)}</div>
        {people.length > 0 && (
          <select className="cal-btn cal-person" aria-label="Person" value={at.person ?? ''}
            onChange={(e) => { const person = e.target.value || null; go({ person, hidden: hiddenAtFirst(states, people, person) }); }}>
            <option value="">Everyone</option>
            {people.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        )}
        {!phone && (
          <div className="cal-views">
            {VIEWS.map((v) => <button key={v} className="cal-btn" aria-pressed={v === view} onClick={() => go({ view: v })}>{VIEW_NAMES[v]}</button>)}
          </div>
        )}
      </div>
      {withKey && (
        <div className="cal-key">
          {states.map((s) => {
            const off = at.hidden.includes(s.name);
            return (
              <button key={s.name} className="cal-btn" aria-pressed={!off}
                onClick={() => go({ hidden: off ? at.hidden.filter((h) => h !== s.name) : [...at.hidden, s.name] })}>
                <i className={`cal-block cal-${s.colour} cal-${s.look}`} />{s.name || 'Other'}
              </button>
            );
          })}
        </div>
      )}
      {phone && (
        <div className="cal-week">
          {weekOf(at.day).map((d) => (
            <button key={d.getTime()} className={sameDay(d, today) ? 'cal-today' : undefined} aria-pressed={sameDay(d, at.day)}
              aria-label={rangeTitle('day', d)} onClick={() => go({ day: d })}>
              {d.toLocaleDateString('en-AU', { weekday: 'short' })}<b>{d.getDate()}</b>
            </button>
          ))}
        </div>
      )}
      {blocks.length === 0 && emptyMessage && <div className="cal-empty">{emptyMessage}</div>}
      <Suspense fallback={<div className="cal-empty" style={{ minHeight: 500 }}>Loading…</div>}>
        <CalendarGrid blocks={shown} view={view} day={at.day} hours={hours} withPerson={people.length > 0 && at.person === null}
          phone={phone} onSelect={(block) => onSelect?.(block.given)} />
      </Suspense>
    </div>
  );
}

const PALETTE: Record<(typeof COLOURS)[number], [fill: string, line: string, pale: string, dark: string]> = {
  blue: ['#2563eb', '#1d4ed8', '#eff6ff', '#1e40af'],
  green: ['#15803d', '#4ade80', '#f0fdf4', '#166534'],
  grey: ['#475569', '#cbd5e1', '#edf1f5', '#475569'],
  yellow: ['#b45309', '#f59e0b', '#fef3c7', '#78350f'],
  red: ['#dc2626', '#dc2626', '#fee2e2', '#991b1b'],
  purple: ['#7c3aed', '#a78bfa', '#f5f3ff', '#5b21b6'],
};

// `!important` where the grid's own rules would win: its styles come after these.
const css = `
  /* Today is pale blue: the grid's own yellow would swallow a yellow strip. */
  .cal-root { font-family: system-ui, sans-serif; color: #1e293b; width: 100%; --fc-classic-today: #eff6ff; }
  .cal-title { font-size: 1rem; font-weight: 600; margin-bottom: 10px; }
  .cal-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
  .cal-range { font-size: 1.1rem; font-weight: 600; margin: 0 auto 0 6px; }
  .cal-btn { height: 32px; padding: 0 12px; border: 1px solid #cbd5e1; border-radius: 6px; background: #fff; color: #334155; font: 500 13px system-ui, sans-serif; cursor: pointer; }
  .cal-btn:hover { background: #f1f5f9; }
  .cal-more { font-family: system-ui, sans-serif; color: #1e293b; }
  .cal-root button:focus-visible, .cal-person:focus-visible { outline: 2px solid #2563eb; outline-offset: 1px; }
  .cal-views { display: flex; }
  .cal-views .cal-btn { border-radius: 0; margin-left: -1px; }
  .cal-views .cal-btn:first-child { border-radius: 6px 0 0 6px; }
  .cal-views .cal-btn:last-child { border-radius: 0 6px 6px 0; }
  .cal-views .cal-btn[aria-pressed=true] { background: #e0e7ff; border-color: #a5b4fc; color: #3730a3; position: relative; }
  .cal-key { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
  .cal-key .cal-btn { height: 28px; border-radius: 14px; font-size: 12px; display: flex; align-items: center; gap: 7px; }
  .cal-key .cal-btn[aria-pressed=false] { color: #64748b; text-decoration: line-through; background: #f8fafc; }
  .cal-key i { width: 12px; height: 12px; border-radius: 3px !important; box-sizing: border-box; }
  .cal-empty { color: #64748b; font-size: 0.85rem; margin-bottom: 10px; }
  ${COLOURS.map((c) => { const [fill, line, pale, dark] = PALETTE[c]; return `.cal-${c} { --cal-fill: ${fill}; --cal-line: ${line}; --cal-pale: ${pale}; --cal-dark: ${dark}; }`; }).join('\n  ')}
  .cal-block { box-shadow: none !important; }
  .cal-solid { background: var(--cal-fill) !important; border: 1px solid var(--cal-line) !important; color: #fff !important; }
  .cal-dashed { background: var(--cal-pale) !important; border: 1px dashed var(--cal-line) !important; color: var(--cal-dark) !important; }
  .cal-striped { background: repeating-linear-gradient(135deg, var(--cal-pale) 0 6px, #fff 6px 12px) !important; border: 1px solid var(--cal-line) !important; color: var(--cal-dark) !important; }
  .cal-strip { background: var(--cal-pale) !important; border: 0 solid var(--cal-line) !important; border-left-width: 3px !important; border-radius: 2px !important; color: var(--cal-dark) !important; }
  .cal-block * { color: inherit !important; }
  .cal-opens { cursor: pointer; }
  .cal-opens:hover { filter: brightness(0.95); }
  .cal-in { height: 100%; overflow: hidden; padding: 2px 4px; font-size: 12px; line-height: 1.3; box-sizing: border-box; text-align: left; }
  .cal-in b { display: block; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cal-in span { display: block; overflow: hidden; text-overflow: ellipsis; }
  .cal-strip .cal-in { padding: 0 4px; font-size: 11px; display: flex; align-items: center; }
  /* Its words are all there is, so they wrap rather than lose their end. */
  .cal-strip .cal-in b { font-weight: 500; white-space: normal; line-height: 1.1; }
  /* Under a quarter of an hour there is no room for them at full size, and under twelve minutes none at all. */
  .cal-short .cal-in { font-size: 9px; }
  .cal-short .cal-in b { line-height: 1; white-space: nowrap; }
  .cal-tiny .cal-in b { display: none; }
  .cal-chip { font-size: 11px; line-height: 1.4; padding: 0 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cal-week { display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; margin-bottom: 12px; }
  .cal-week button { height: 54px; padding: 0; border: 1px solid transparent; border-radius: 6px; background: #fff; color: #64748b; font: 500 12px system-ui, sans-serif; }
  .cal-week b { display: block; font-size: 17px; color: #1e293b; }
  .cal-week .cal-today, .cal-week .cal-today b { color: #2563eb; }
  .cal-week button[aria-pressed=true] { background: #2563eb; color: #dbeafe; }
  .cal-week button[aria-pressed=true] b { color: #fff; }
  @media ${PHONE} {
    .cal-btn { height: 44px; min-width: 44px; border-radius: 8px; font-size: 1rem; }
    .cal-person { font-size: 16px; flex: 1 1 100%; }
    .cal-key .cal-btn { height: 44px; border-radius: 22px; font-size: 0.9rem; }
    .cal-in { font-size: 14px; }
    .cal-strip .cal-in { font-size: 12px; }
    .cal-short .cal-in { font-size: 9px; }
  }
`;

const stateItems: PropSchema[] = [
  { name: 'name', kind: 'static-config', type: 'string', required: true, description: "The state, as a block's `state` holds it — also what the key says" },
  { name: 'colour', kind: 'static-config', type: 'string', required: false, description: 'Blank is grey. A block may carry its own', choices: COLOURS },
  { name: 'look', kind: 'static-config', type: 'string', required: false, description: 'Blank is solid. A strip is thin, and left out of the month', choices: LOOKS },
  { name: 'clickable', kind: 'static-config', type: 'boolean', required: false, description: 'A click on one runs onSelect' },
  { name: 'hideForEveryone', kind: 'static-config', type: 'boolean', required: false, description: 'Starts hidden while Everyone is shown' },
];

const schema: PropSchema[] = [
  { name: 'title', kind: 'static-config', type: 'string', required: false, description: 'Heading above the calendar' },
  { name: 'blocks', kind: 'dynamic-data', type: 'array', required: true, description: 'What to draw: id, state, two of start, end and hours, title, text, person, colour. A list, or a list of lists' },
  { name: 'states', kind: 'static-config', type: 'array', required: false, description: 'How each state looks, in the order the key shows them', items: stateItems },
  { name: 'view', kind: 'static-config', type: 'string', required: false, description: 'What it first opens at — blank for a week', choices: VIEWS },
  { name: 'emptyMessage', kind: 'static-config', type: 'string', required: false, description: 'Shown when there are no blocks' },
  { name: 'onSelect', kind: 'callback', type: 'function', required: false, silentUnwired: true, description: 'A block was clicked — emits the block as it was given' },
];

export const Calendar = Object.assign(CalendarComponent, { css, schema });
