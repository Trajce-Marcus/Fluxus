// A record's activity history (docs/ACTIVITY_HISTORY.md): what was done, by whom
// and when, newest first. Which activities it shows is an expression the page's
// author writes and **the server** works out, so what it leaves out never
// reaches the browser; nor does the expression. This draws what comes back.
//
// It only reads. A note is added by an ordinary activity from an ordinary
// button, and shows here because the page loads its components again after one.

import { useEffect, useRef, useState } from 'react';
import type { ActivityHistoryAnswer, ActivityHistoryLine } from '@fluxus/engine';
import { ValueCell } from '../capture/ValueCell';
import { SEARCH_DEBOUNCE_MS, SEARCH_MIN_CHARS } from '../capture/RecordPicker';
import type { PropSchema } from '../manifest';
import type { PageServiceHandlers } from '../pageHost';
import { PHONE } from '../phone';
import { drawCell } from './columnFormat';
import { HistoryEntry } from './HistoryEntry';
import { SEARCH_MAX_CHARS, readHistoryPlace, readLine, type HistoryPlace } from './historyLines';

interface Props {
  title?: string;
  /** The record's id. Blank shows nothing. */
  record?: unknown;
  search?: boolean;
  emptyMessage?: string;
  /** Supplied by the host: `activityHistory`, and the files' addresses. */
  services?: PageServiceHandlers;
  /** Supplied by the host: which app and slot this is, to keep its place by. */
  place?: string;
  /** Supplied by the host on a phone: the height it had before loading again. */
  heldHeight?: number;
  /** Supplied by the host: goes up each time the page has loaded it again. */
  loads?: number;
}

const keyOf = (place: string | undefined, record: string) => `fluxus:page-runtime:activity-history:${place ?? ''}/${record}`;

/** The tab's own storage, which a browser may refuse. */
function kept(key: string): HistoryPlace {
  try { return readHistoryPlace(sessionStorage.getItem(key)); } catch { return readHistoryPlace(null); }
}
function keep(key: string, at: HistoryPlace): void {
  try { sessionStorage.setItem(key, JSON.stringify(at)); } catch { /* the place is a convenience */ }
}

/** Long enough to look for, else nothing. */
const wanted = (text: string): string => (text.trim().length >= SEARCH_MIN_CHARS ? text.trim() : '');

function ActivityHistoryComponent({ record, ...rest }: Props) {
  const id = record === null || record === undefined || record === '' ? null : String(record);
  // Another record starts again, with its own place.
  return id === null ? null : <History key={id} id={id} {...rest} />;
}

function History({ id, title, search = false, emptyMessage, services, place, heldHeight, loads }: Omit<Props, 'record'> & { id: string }) {
  const key = keyOf(place, id);
  const [at, setAt] = useState<HistoryPlace>(() => kept(key));
  const go = (change: Partial<HistoryPlace>) => {
    const next = { ...at, ...change };
    setAt(next);
    keep(key, next);
  };
  // What was last searched for: the box, once typing pauses.
  const [term, setTerm] = useState(() => wanted(at.search));
  useEffect(() => {
    const timer = setTimeout(() => setTerm(wanted(at.search)), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [at.search]);
  const sought = search ? term : '';

  // With what to say when it is empty, which depends on what was asked.
  const [answer, setAnswer] = useState<(ActivityHistoryAnswer & { nothing: string }) | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  // Only the newest question's answer is shown: a slow one may come back late.
  const question = useRef(0);
  const ask = services?.activityHistory;
  const off = at.off.join('\n');
  const load = async (after: ActivityHistoryAnswer | null) => {
    if (!ask) return;
    const mine = ++question.current;
    setLoading(true);
    // A failure is on the page's banner already; here, null.
    const found = await ask(id, { off: at.off, search: sought || undefined, before: after?.entries[after.entries.length - 1]?.id });
    if (mine !== question.current) return;
    setLoading(false);
    setFailed(found === null);
    if (found) {
      const allOff = found.activities.length > 1 && found.activities.every((a) => at.off.includes(a.id));
      const nothing = allOff ? 'No activities are turned on.' : sought ? 'Nothing matches.' : emptyMessage || 'No activity yet.';
      setAnswer({ ...found, nothing, entries: [...(after?.entries ?? []), ...found.entries] });
    }
    else if (!after) setAnswer(null);
  };
  // After every activity on the page (`loads`), the newest again.
  useEffect(() => {
    void load(null);
    return () => { question.current++; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, id, sought, off, loads]);

  const buttons = answer && answer.activities.length > 1 ? answer.activities : [];

  return (
    <div className="ah-root" aria-busy={loading} style={{ minHeight: answer === null && !failed ? heldHeight || undefined : undefined }}>
      {title && <h3 className="ah-title">{title}</h3>}
      {search && (
        <input className="ah-search" type="search" placeholder="Search…" aria-label="Search" maxLength={SEARCH_MAX_CHARS}
          value={at.search} onChange={(e) => go({ search: e.target.value })} />
      )}
      {buttons.length > 0 && (
        <div className="ah-key">
          {buttons.map((a) => {
            const isOff = at.off.includes(a.id);
            return (
              <button key={a.id} type="button" className="ah-btn" aria-pressed={!isOff}
                onClick={() => go({ off: isOff ? at.off.filter((o) => o !== a.id) : [...at.off, a.id] })}>
                {a.name}
              </button>
            );
          })}
        </div>
      )}
      {answer === null ? !failed && <div className="ah-empty">Loading…</div>
        : answer.entries.length === 0 ? <div className="ah-empty">{answer.nothing}</div>
        : answer.entries.map((entry) => (
          <HistoryEntry key={entry.id} name={entry.name} person={entry.person} time={drawCell(entry.timestamp, 'datetime', undefined, undefined)}
            lines={entry.lines.map((line) => ({ key: line.key, label: line.label, value: <Line line={line} services={services} /> }))} />
        ))}
      {answer?.more && (
        <button type="button" className="ah-btn ah-more" disabled={loading} onClick={() => void load(answer)}>{loading ? 'Loading…' : 'Show more'}</button>
      )}
    </div>
  );
}

function Line({ line, services }: { line: ActivityHistoryLine; services?: PageServiceHandlers }) {
  if (line.waived !== undefined) return <span className="ah-waived">⊘ can't provide: {line.waived}</span>;
  const { files, text } = readLine(line);
  return (
    <>
      {files.length > 0 && services && <ValueCell value={files} uploads={services} />}
      {text && <span className="ah-text">{text}</span>}
    </>
  );
}

// `!important` where the entry's own styles, and the thumbnails', are on the elements.
const css = `
  .ah-root { font-family: system-ui, sans-serif; box-sizing: border-box; color: #1e293b; }
  .ah-title { font-size: 1rem; margin: 0 0 0.75rem; }
  .ah-search { display: block; width: 16rem; max-width: 100%; height: 28px; margin-bottom: 10px; padding: 0 10px; box-sizing: border-box; border: 1px solid #cbd5e1; border-radius: 6px; background: #fff; color: inherit; font: 400 0.75rem system-ui, sans-serif; }
  .ah-key { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
  .ah-btn { height: 28px; padding: 0 12px; border: 1px solid #cbd5e1; border-radius: 6px; background: #fff; color: #334155; font: 500 0.75rem system-ui, sans-serif; cursor: pointer; }
  .ah-btn:hover { background: #f1f5f9; }
  .ah-btn:disabled { color: #94a3b8; cursor: default; }
  .ah-key .ah-btn { height: 26px; border-radius: 13px; font-size: 0.7rem; }
  .ah-key .ah-btn[aria-pressed=false] { color: #64748b; text-decoration: line-through; background: #f8fafc; }
  .ah-root button:focus-visible, .ah-search:focus-visible { outline: 2px solid #2563eb; outline-offset: 1px; }
  .ah-empty { color: #64748b; font-size: 0.8rem; }
  .ah-waived { color: #64748b; }
  .ah-text { white-space: pre-wrap; }
  .ah-root .fx-entry { overflow-wrap: anywhere; }
  .ah-root .fx-entry-head { gap: 12px; }
  .ah-root .fx-entry-head:last-child { margin-bottom: 0 !important; }
  .ah-root .fx-entry-who { color: #64748b !important; text-align: right; }
  .ah-root .fx-entry-lines { grid-template-columns: fit-content(40%) 1fr !important; }
  @media ${PHONE} {
    .ah-title { font-size: 1.125rem; }
    .ah-search { width: 100%; height: 44px; border-radius: 8px; font-size: 16px; }
    .ah-btn { height: 44px; border-radius: 8px; font-size: 1rem; }
    .ah-key .ah-btn { height: 44px; padding: 0 16px; border-radius: 22px; font-size: 0.9rem; }
    .ah-more { width: 100%; }
    .ah-empty { font-size: 1rem; }
    .ah-root .fx-entry-head { flex-direction: column; gap: 2px; }
    .ah-root .fx-entry-name { font-size: 1rem !important; }
    .ah-root .fx-entry-who { font-size: 0.85rem !important; text-align: left; }
    .ah-root .fx-entry-lines { grid-template-columns: 1fr !important; gap: 0 !important; }
    .ah-root .fx-entry-lines dt { font-size: 0.85rem !important; }
    .ah-root .fx-entry-lines dd { font-size: 1rem !important; margin-bottom: 8px !important; }
    .ah-root .fx-thumbs { display: grid !important; grid-template-columns: repeat(3, 1fr); gap: 8px !important; }
    .ah-root .fx-tile { width: 100% !important; height: auto !important; aspect-ratio: 1; }
    .ah-root .fx-file button { min-height: 44px; font-size: 1rem !important; }
  }
`;

const schema: PropSchema[] = [
  { name: 'title',        kind: 'static-config', type: 'string',  required: false, description: 'Heading above it' },
  { name: 'record',       kind: 'dynamic-data',  type: 'string',  required: true,  description: "The record's id — usually context.record.id. Blank shows nothing" },
  { name: 'activities',   kind: 'server-data',   type: 'array',   required: true,  description: "Which activities show: a list of activity ids, e.g. ['act_log_jobs', 'act_cancel_jobs']. Worked out on the server, for whoever is looking. context.record is the stored record, with all its fields" },
  { name: 'search',       kind: 'static-config', type: 'boolean', required: false, description: 'A box that searches every entry the person may see' },
  { name: 'emptyMessage', kind: 'static-config', type: 'string',  required: false, description: 'Shown when there are no entries' },
];

export const ActivityHistory = Object.assign(ActivityHistoryComponent, { css, schema });
