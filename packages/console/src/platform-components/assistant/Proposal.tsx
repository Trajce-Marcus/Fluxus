// A proposed change in the chat (docs/AI_ASSISTANT.md §3): what it is in words,
// each item before and after, and the person's decision.

import { useState } from 'react';
import { sameContent as same } from '@fluxus/engine';
import type { ItemChange } from '@fluxus/engine';
import { Script } from '../workflow-viewer/Script';
import { assistant, type Proposed } from './store';
import { Words } from './Words';

type Item = Record<string, unknown>;

const KINDS: Record<ItemChange['collection'], string> = {
  recordTypes: 'Record type', attributes: 'Attribute', activities: 'Activity', workflows: 'Workflow', functions: 'Function', roles: 'Role',
};

/** A script may be kept as lines. */
function asText(value: unknown): string {
  if (value === null || value === undefined || value === '') return '(none)';
  if (Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === 'string')) return value.join('\n');
  return typeof value === 'string' ? value : JSON.stringify(value, null, 1);
}

/** What differs in one part of an item. Of a list, only the entries that do. */
function difference(before: unknown, after: unknown): { was: string; is: string } {
  const isList = (v: unknown): v is object[] => Array.isArray(v) && v.some((e) => e !== null && typeof e === 'object');
  if (!isList(before) && !isList(after)) return { was: asText(before), is: asText(after) };
  const [old, now] = [before, after].map((v) => (Array.isArray(v) ? v : []) as unknown[]);
  const only = (list: unknown[], other: unknown[]) => list.filter((e) => !other.some((o) => same(o, e)));
  const [gone, added] = [only(old, now), only(now, old)];
  if (gone.length === 0 && added.length === 0) return { was: 'the same', is: 'in another order' };
  const lines = (list: unknown[]) => list.map((e) => JSON.stringify(e)).join('\n') || '(none)';
  return { was: lines(gone), is: lines(added) };
}

function ItemView({ change, onDescription }: { change: ItemChange; onDescription: ((text: string) => void) | null }) {
  const [before, after] = [change.before, change.after] as [Item | null, Item | null];
  const shown = (after ?? before)!;
  // Stays once shown, or it would go from under whoever types the old words back.
  const [hadNewWords] = useState(after !== null && !same(before?.description, after.description));
  const newWords = after !== null && (hadNewWords || !same(before?.description, after.description));
  const parts = after === null ? [] : [...new Set([...Object.keys(before ?? {}), ...Object.keys(after)])]
    .filter((part) => part !== 'description' && !same(before?.[part], after[part]) && !(before === null && asText(after[part]) === '(none)'));
  return (
    <details className="as-item" open={change.collection === 'workflows' && newWords}>
      <summary>
        <span className={`as-tag${after === null ? ' gone' : ''}`}>{before === null ? 'New' : after === null ? 'Deleted' : 'Changed'}</span>
        {String(shown.name || shown.label || shown.id || shown.key)} <span className="as-kind">{KINDS[change.collection]}</span>
      </summary>
      {newWords && (
        <div className="as-part">
          <div className="as-part-name">Description{onDescription && ', which you can edit'}</div>
          {typeof before?.description === 'string' && before.description && <p className="as-was">{before.description}</p>}
          {onDescription
            ? <textarea rows={change.collection === 'workflows' ? 10 : 3} value={String(after.description ?? '')} onChange={(e) => onDescription(e.target.value)} />
            : <p>{String(after.description ?? '')}</p>}
        </div>
      )}
      {parts.map((part) => {
        const { was, is } = difference(before?.[part], after![part]);
        return (
          <div key={part} className="as-part">
            <div className="as-part-name">{part.replace(/_/g, ' ')}</div>
            {before !== null && <><div className="as-side">Before</div><Script text={was} /><div className="as-side">After</div></>}
            <Script text={is} />
          </div>
        );
      })}
    </details>
  );
}

const ENDED: Partial<Record<Proposed['state'], string>> = {
  approved: 'Approved and live.', undone: 'Undone.', discarded: 'Discarded.', replaced: 'Replaced by a newer proposal.',
};

function List({ title, lines }: { title: string; lines: string[] }) {
  return lines.length === 0 ? null : <><h3>{title}</h3><ul>{lines.map((line, i) => <li key={i}><Words text={line} /></li>)}</ul></>;
}

/** The words alone, while it is still being written too. */
export function ProposalWords({ understood, assumed, what_changes, worth_knowing }: Proposed['words']) {
  return (
    <>
      <h3>What I understood</h3>
      <p><Words text={understood} /></p>
      <List title="I assumed" lines={assumed} />
      <List title="What changes" lines={what_changes} />
      <List title="Worth knowing" lines={worth_knowing} />
    </>
  );
}

export function Proposal({ entryId, proposed, previewing }: { entryId: number; proposed: Proposed; previewing: boolean }) {
  const { words, changes, problems, undoBreaks, state, error } = proposed;
  const open = state === 'open';
  return (
    <>
      <ProposalWords {...words} />
      <h3>The change ({changes.length === 1 ? '1 item' : `${changes.length} items`})</h3>
      {changes.map((change, i) => (
        <ItemView key={i} change={change} onDescription={open ? (text) => assistant.describe(entryId, i, text) : null} />
      ))}
      {problems.length > 0 && (
        <div className="as-problems">
          <b>It can be saved, but it would cause:</b>
          <ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      )}
      {state === 'approved' && undoBreaks.length > 0 && (
        <div className="as-problems">
          <b>Undoing it would break a page:</b>
          <ul>{undoBreaks.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      )}
      {error && <p className="as-error">{error}</p>}
      {ENDED[state] && <p className="as-ended">{ENDED[state]}</p>}
      <div className="as-actions">
        {open && <button className="as-approve" onClick={() => void assistant.approve(entryId)}>Approve, live at once</button>}
        {open && <button className="panel-btn" onClick={() => assistant.preview(entryId)}>{previewing ? 'Stop showing' : 'Show in the viewer'}</button>}
        {open && <button className="panel-btn" onClick={() => assistant.discard(entryId)}>Discard</button>}
        {state === 'saving' && <span>Saving…</span>}
        {state === 'approved' && <button className="panel-btn" onClick={() => void assistant.undo(entryId)}>{undoBreaks.length > 0 ? 'Undo anyway' : 'Undo'}</button>}
      </div>
    </>
  );
}
