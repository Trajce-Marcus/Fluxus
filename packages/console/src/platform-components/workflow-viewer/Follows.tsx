// Beneath the grid: what comes before the selected activity, and what after.

import type { ActivityRawDef, Follower, Followers, WorkflowReading } from '@fluxus/engine';
import { viewer } from './store';
import { orList, outcomeNames } from './words';

interface Context {
  workflowId: string;
  shownId: string | null;
  reading: WorkflowReading;
  activityById: Map<string, ActivityRawDef>;
  homeOf: (activityId: string) => string;
  names: Map<string, string>;
}

export function Follows({ activity, ...context }: Context & { activity: ActivityRawDef | null }) {
  const { reading, workflowId } = context;
  if (!activity || activity.record_map === 'GET') {
    return (
      <div className="wv-follows">
        <p className="wv-hint">{activity ? 'A read is not a step, so nothing comes before or after it.' : 'Select an activity to see what can come before and after it.'}</p>
      </div>
    );
  }
  return (
    <div className="wv-follows">
      <Panel title="Predecessors" made="Makes this possible" also="Can also come before" followers={reading.predecessors(workflowId, activity.id)}
        incomplete="What comes before cannot be listed in full: a status is not known." context={context}
        instead={activity.record_map === 'CREATE' ? 'It starts a new record. Anything that has to come first is in its hooks and attributes.' : undefined} />
      <Panel title="Successors" made="Made possible by it" also="Also possible after it" followers={reading.successors(workflowId, activity.id)}
        incomplete="What follows cannot be listed in full: a status is not known." context={context} />
    </div>
  );
}

function Panel({ title, made, also, followers, incomplete, instead, context }: {
  title: string; made: string; also: string; followers: Followers; incomplete: string; instead?: string; context: Context;
}) {
  const part = (heading: string, list: Follower[]) => (
    <>
      <h4>{heading}</h4>
      {list.length === 0 && <div className="wv-hint">none</div>}
      {list.map((f) => <FollowerRow key={f.activityId} activityId={f.activityId} context={context} />)}
    </>
  );
  return (
    <section>
      <h3>{title}</h3>
      {instead ? <p className="wv-hint">{instead}</p> : (
        <>
          {followers.incomplete && <p className="wv-hint">{incomplete}</p>}
          {part(made, followers.list.filter((f) => f.madePossible))}
          {part(also, followers.list.filter((f) => !f.madePossible))}
        </>
      )}
    </section>
  );
}

function FollowerRow({ activityId, context }: { activityId: string; context: Context }) {
  const { reading, activityById, homeOf, names, workflowId, shownId } = context;
  const home = homeOf(activityId);
  const sets = reading.sets(home, activityId);
  return (
    <button type="button" className={`wv-follower${shownId === activityId ? ' shown' : ''}`} onClick={() => viewer.show(activityId)}>
      {activityById.get(activityId)?.name || activityId}
      {home !== workflowId && <span className="wv-sub"> ({names.get(home) ?? home})</span>}
      {sets && <span className="wv-sub"> → {orList(outcomeNames(sets))}</span>}
    </button>
  );
}
