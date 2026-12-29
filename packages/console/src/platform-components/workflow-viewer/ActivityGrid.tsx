// The grid: a row per activity, in the workflow's order. GETs are not steps,
// so they sit in a group of their own at the bottom, closed until opened.

import type { ActivityRawDef, WorkflowReading } from '@fluxus/engine';
import { readHook } from '@fluxus/engine';
import { viewer, type DetailSection } from './store';
import { conditionText, does, outcomeNames } from './words';

export function ActivityGrid({ workflowId, activities, listed, reading, selectedId, readsOpen }: {
  workflowId: string;
  activities: ActivityRawDef[];
  listed: Set<string>;
  reading: WorkflowReading;
  selectedId: string | null;
  readsOpen: boolean;
}) {
  const steps = activities.filter((a) => a.record_map !== 'GET' && listed.has(a.id));
  const reads = activities.filter((a) => a.record_map === 'GET' && listed.has(a.id));
  const row = (a: ActivityRawDef) => <Row key={a.id} workflowId={workflowId} activity={a} reading={reading} selected={a.id === selectedId} />;
  return (
    <div className="wv-grid">
      <table>
        <thead>
          <tr>
            <th>Activity</th><th>Condition</th><th>Sets</th><th>Hooks</th>
            <th className="wv-num" title="Predecessors">Pred</th><th className="wv-num" title="Successors">Succ</th>
          </tr>
        </thead>
        <tbody>
          {steps.map(row)}
          {steps.length === 0 && (
            <tr className="wv-none"><td colSpan={6}>{activities.length === 0 ? 'This workflow has no activities.' : 'No activity here fits these buttons.'}</td></tr>
          )}
          {reads.length > 0 && (
            <tr className="wv-reads"><td colSpan={6}>
              <button type="button" aria-expanded={readsOpen} onClick={viewer.toggleReads}>{readsOpen ? '▾' : '▸'} Reads ({reads.length})</button>
            </td></tr>
          )}
          {readsOpen && reads.map(row)}
        </tbody>
      </table>
    </div>
  );
}

function Row({ workflowId, activity, reading, selected }: { workflowId: string; activity: ActivityRawDef; reading: WorkflowReading; selected: boolean }) {
  const isRead = activity.record_map === 'GET';
  const sets = isRead ? null : reading.sets(workflowId, activity.id);
  const refuses = reading.canRefuse(activity.id);
  const condition = conditionText(reading.condition(workflowId, activity.id));
  /** Select it and open one part of its details. */
  const open = (section: DetailSection) => (e: React.MouseEvent) => { e.stopPropagation(); viewer.select(activity.id, section); };
  const follows = (f: { list: unknown[]; incomplete: boolean }) => <span title={f.incomplete ? 'Not all of them can be worked out' : undefined}>{f.list.length}{f.incomplete ? '+' : ''}</span>;
  const hook = (section: 'before' | 'after', source: unknown, canRefuse: boolean) => {
    if (readHook(source).kind === 'none') return null;
    const never = section === 'after' && activity.record_map === 'DELETE';
    return (
      <button type="button" className={`wv-hook${canRefuse ? ' refuses' : ''}${never ? ' never' : ''}`} onClick={open(section)}
        title={never ? 'Never runs: a delete ends before it' : canRefuse ? 'Can refuse' : undefined}>
        {section === 'before' ? 'Before' : 'After'}{canRefuse && ' !'}
      </button>
    );
  };
  return (
    <tr className={selected ? 'selected' : undefined} onClick={() => viewer.select(selected ? null : activity.id)}>
      <td>
        <button type="button" className="wv-name" aria-pressed={selected}>{activity.name || activity.id}</button>
        <div className="wv-sub">{does(activity)}</div>
      </td>
      <td>{condition && <button type="button" className="wv-condition" onClick={open('conditions')}>{condition}</button>}</td>
      <td>{sets && [...outcomeNames(sets), ...(sets.unchanged && activity.record_map !== 'CREATE' ? ['as it was'] : [])].map((n) => <div key={n}>{n}</div>)}</td>
      <td className="wv-hooks">{hook('before', activity.before_hook, refuses.before)}{hook('after', activity.after_hook, refuses.after)}</td>
      <td className="wv-num">{!isRead && follows(reading.predecessors(workflowId, activity.id))}</td>
      <td className="wv-num">{!isRead && follows(reading.successors(workflowId, activity.id))}</td>
    </tr>
  );
}
