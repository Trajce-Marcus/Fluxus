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
  COLOURS, LOOKS, VIEWS, addDays, blockTimes, findBlocks, hiddenAtFirst, hoursShown, monday, peopleOf, rangeTitle, readBlocks, readPlace,
  readStates, readView, sameDay, shownBlocks, startOfDay, step, weekOf, writePlace,
  type CalendarBlock, type CalendarPlace, type CalendarView,
} from './calendarBlocks';

const CalendarGrid = lazy(() => import('./CalendarGrid'));

interface CalendarProps {
  title?: string;
  /** Blocks, or lists of blocks. */
  blocks?: unknown;
  states?: unknown;
  view?: string;
  /** A box that finds a block by its words. */
  search?: boolean;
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

/** As many as are worth reading; more words find the rest. */
const HITS = 8;

const VIEW_NAMES: Record<CalendarView, string> = { day: 'Day', week: 'Week', month: 'Month' };

function CalendarComponent({ title = '', blocks: given, states: declared, view: firstView, search = false, emptyMessage, onSelect, place, heldHeight }: CalendarProps) {
  const phone = usePhone();
  const { blocks, states, skipped } = useMemo(() => {
    const read = readBlocks(given, readStates(declared));
    if (read.skipped > 0) console.warn(`[page] Calendar: ${read.skipped} block(s) left out — each needs a day, or two of start, end and hours`);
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

  const [term, setTerm] = useState('');
  const [found, setFound] = useState<string | null>(null);
  const hits = useMemo(() => (search ? findBlocks(blocks, term, new Date()) : []), [search, blocks, term]);
  // To its day, with its own person and state showing if they were not.
  const show = (b: CalendarBlock) => {
    setTerm('');
    setFound(b.id);
    go({ day: startOfDay(b.start), person: at.person === null ? null : b.person, hidden: at.hidden.filter((h) => h !== b.state.name) });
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
        {search && (
          <div className="cal-find">
            <input className="cal-btn" type="search" placeholder="Find…" aria-label="Find" value={term}
              onChange={(e) => { setTerm(e.target.value); setFound(null); }}
              onKeyDown={(e) => { if (e.key === 'Enter' && hits[0]) show(hits[0]); if (e.key === 'Escape') setTerm(''); }} />
            {term.trim() !== '' && (
              <div className="cal-hits">
                {hits.slice(0, HITS).map((b) => (
                  <button key={b.id} onClick={() => show(b)}>
                    <b>{b.title}</b> {[rangeTitle('day', b.start), blockTimes(b)].filter(Boolean).join(', ')}
                    <span>{[...b.lines, b.person].filter(Boolean).join(', ')}</span>
                  </button>
                ))}
                {hits.length === 0 && <p>Nothing found.</p>}
                {hits.length > HITS && <p>{hits.length - HITS} more. Type more to narrow them.</p>}
              </div>
            )}
          </div>
        )}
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
          phone={phone} found={found} onSelect={(block) => onSelect?.(block.given)} />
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
  .cal-root { font-family: system-ui, sans-serif; color: #1e293b; width: 100%; font-size: 0.75rem; --fc-classic-today: #eff6ff; }
  .cal-title { font-size: 1rem; font-weight: 600; margin-bottom: 10px; }
  .cal-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
  .cal-range { font-size: 0.95rem; font-weight: 600; margin: 0 auto 0 6px; }
  .cal-btn { height: 28px; padding: 0 10px; border: 1px solid #cbd5e1; border-radius: 6px; background: #fff; color: #334155; font: 500 0.75rem system-ui, sans-serif; cursor: pointer; }
  .cal-btn:hover { background: #f1f5f9; }
  .cal-more { font-family: system-ui, sans-serif; font-size: 0.75rem; color: #1e293b; }
  .cal-root button:focus-visible, .cal-person:focus-visible { outline: 2px solid #2563eb; outline-offset: 1px; }
  .cal-find { position: relative; }
  .cal-find input { width: 11rem; box-sizing: border-box; font-weight: 400; cursor: text; }
  .cal-hits { position: absolute; top: 100%; right: 0; z-index: 20; width: 20rem; max-width: 90vw; margin-top: 4px; padding: 4px; box-sizing: border-box; border: 1px solid #cbd5e1; border-radius: 6px; background: #fff; box-shadow: 0 4px 12px rgba(15, 23, 42, 0.15); }
  .cal-hits button { display: block; width: 100%; padding: 6px 8px; border: none; border-radius: 4px; background: none; color: inherit; font: inherit; line-height: 1.4; text-align: left; cursor: pointer; }
  .cal-hits button:hover, .cal-hits button:focus-visible { background: #f1f5f9; }
  .cal-hits span { display: block; color: #64748b; }
  .cal-hits p { margin: 0; padding: 6px 8px; color: #64748b; }
  .cal-views { display: flex; }
  .cal-views .cal-btn { border-radius: 0; margin-left: -1px; }
  .cal-views .cal-btn:first-child { border-radius: 6px 0 0 6px; }
  .cal-views .cal-btn:last-child { border-radius: 0 6px 6px 0; }
  .cal-views .cal-btn[aria-pressed=true] { background: #e0e7ff; border-color: #a5b4fc; color: #3730a3; position: relative; }
  .cal-key { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
  .cal-key .cal-btn { height: 26px; border-radius: 13px; font-size: 0.7rem; display: flex; align-items: center; gap: 7px; }
  .cal-key .cal-btn[aria-pressed=false] { color: #64748b; text-decoration: line-through; background: #f8fafc; }
  .cal-key i { width: 12px; height: 12px; border-radius: 3px !important; box-sizing: border-box; }
  .cal-empty { color: #64748b; font-size: 0.8rem; margin-bottom: 10px; }
  ${COLOURS.map((c) => { const [fill, line, pale, dark] = PALETTE[c]; return `.cal-${c} { --cal-fill: ${fill}; --cal-line: ${line}; --cal-pale: ${pale}; --cal-dark: ${dark}; }`; }).join('\n  ')}
  .cal-block { box-shadow: none !important; }
  .cal-solid { background: var(--cal-fill) !important; border: 1px solid var(--cal-line) !important; color: #fff !important; }
  .cal-dashed { background: var(--cal-pale) !important; border: 1px dashed var(--cal-line) !important; color: var(--cal-dark) !important; }
  .cal-striped { background: repeating-linear-gradient(135deg, var(--cal-pale) 0 6px, #fff 6px 12px) !important; border: 1px solid var(--cal-line) !important; color: var(--cal-dark) !important; }
  .cal-strip { background: var(--cal-pale) !important; border: 0 solid var(--cal-line) !important; border-left-width: 3px !important; border-radius: 2px !important; color: var(--cal-dark) !important; }
  .cal-block * { color: inherit !important; }
  .cal-opens { cursor: pointer; }
  .cal-opens:hover { filter: brightness(0.95); }
  .cal-found { outline: 3px solid #f59e0b !important; outline-offset: 1px; }
  .cal-label { font-size: 0.75rem; }
  .cal-in { position: relative; width: 100%; height: 100%; overflow: hidden; padding: 2px 4px; font-size: 0.7rem; line-height: 1.3; box-sizing: border-box; text-align: left; display: flex; flex-direction: column; }
  .cal-in > * { flex: none; }
  /* With no room for everything, the last line of its text goes first. */
  .cal-in > .cal-last { flex: 0 1 auto; min-height: 0; }
  .cal-in b { display: block; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cal-in span { display: block; overflow: hidden; text-overflow: ellipsis; }
  .cal-goes b { padding-right: 18px; }
  .cal-map { position: absolute; top: 0; right: 0; width: 22px; height: 20px; display: flex; align-items: center; justify-content: center; cursor: pointer; }
  .cal-map svg { width: 13px; height: 13px; }
  .cal-map:hover { filter: brightness(0.8); }
  .cal-map:focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }
  .cal-strip .cal-in:not(.cal-whole) { padding: 0 4px; font-size: 0.65rem; flex-direction: row; align-items: center; }
  .cal-strip .cal-in:not(.cal-whole) b { flex: 1; min-width: 0; }
  .cal-whole b, .cal-whole span { white-space: normal; }
  .cal-strip .cal-map { height: 100%; }
  .cal-strip .cal-map svg { width: 11px; height: 11px; }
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
    .cal-range { font-size: 1.1rem; }
    .cal-person { font-size: 16px; flex: 1 1 100%; }
    .cal-find { flex: 1 1 100%; }
    .cal-find input { width: 100%; font-size: 16px; }
    .cal-hits { left: 0; width: auto; max-width: none; font-size: 0.95rem; }
    .cal-hits button { min-height: 44px; }
    .cal-map { width: 44px; height: 44px; }
    .cal-map svg, .cal-strip .cal-map svg { width: 18px; height: 18px; }
    .cal-strip .cal-map svg { max-height: 100%; }
    .cal-goes b, .cal-goes b ~ span:nth-of-type(1) { padding-right: 40px; }
    .cal-key .cal-btn { height: 44px; border-radius: 22px; font-size: 0.9rem; }
    .cal-in { font-size: 14px; }
    .cal-label { font-size: 14px; }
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
  { name: 'blocks', kind: 'dynamic-data', type: 'array', required: true, description: 'What to draw: id, state, two of start, end and hours (or day alone, for a block about its whole day, drawn above the hours), title, text, person, colour, time_label (said before the time), directions_to and directions_from (addresses: a map icon opens the drive in Google Maps; with no from, from where the person is). A list, or a list of lists' },
  { name: 'states', kind: 'static-config', type: 'array', required: false, description: 'How each state looks, in the order the key shows them', items: stateItems },
  { name: 'view', kind: 'static-config', type: 'string', required: false, description: 'What it first opens at — blank for a week', choices: VIEWS },
  { name: 'search', kind: 'static-config', type: 'boolean', required: false, description: 'A box that finds a block by its words and goes to its day' },
  { name: 'emptyMessage', kind: 'static-config', type: 'string', required: false, description: 'Shown when there are no blocks' },
  { name: 'onSelect', kind: 'callback', type: 'function', required: false, silentUnwired: true, description: 'A block was clicked — emits the block as it was given' },
];

export const Calendar = Object.assign(CalendarComponent, { css, schema });
