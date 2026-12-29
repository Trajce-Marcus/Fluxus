// The Workflow viewer (docs/WORKFLOW_VIEWER.md): a workflow to see and
// understand, not to edit. Three panels — the workflows, the grid with its
// buttons and what comes before and after, and the details. Every answer on it
// is the engine's (`createWorkflowReading`); this folder only shows them.

import { useMemo, useState } from 'react';
import type { SolutionModel, WorkflowRawDef, WorkflowReading } from '@fluxus/engine';
import { administeredOperations, sdmClient } from '../../sdm-runtime/engine';
import { InnerPanel, PanelItem } from '../shell/InnerPanel';
import { ActivityGrid } from './ActivityGrid';
import { Buttons } from './Buttons';
import { Details } from './Details';
import { Follows } from './Follows';
import { pageLists, useReading } from './useReading';
import { useViewer, viewer } from './store';

interface Entry { workflow: WorkflowRawDef; name: string }
interface Group { title: string; entries: Entry[] }

export const pageName = (pageId: string): string => pageId.replace(/^pages\//, '');

/** The workflows by what uses them. A record type's is never also a page's. */
function groupWorkflows(model: SolutionModel): Group[] {
  const lists = pageLists();
  const types: Entry[] = [], pages: Entry[] = [], unused: Entry[] = [];
  for (const workflow of model.workflows) {
    const using = model.recordTypes.filter((t) => t.workflow_ref === workflow.id);
    const pagesUsing = lists.filter((l) => l.workflowId === workflow.id);
    if (using.length > 0) types.push({ workflow, name: using.map((t) => t.name || t.id).join(', ') });
    else if (pagesUsing.length > 0) pages.push({ workflow, name: pagesUsing.map((l) => pageName(l.pageId)).join(', ') });
    else unused.push({ workflow, name: workflow.name || workflow.id });
  }
  const sorted = (entries: Entry[]) => entries.sort((a, b) => a.name.localeCompare(b.name));
  return [
    { title: 'Record types', entries: sorted(types) },
    { title: 'Pages', entries: sorted(pages) },
    { title: 'Not used', entries: sorted(unused) },
  ].filter((g) => g.entries.length > 0);
}

export function WorkflowViewer() {
  const state = useViewer();
  const model = sdmClient.model;
  const [filter, setFilter] = useState('');
  const groups = useMemo(() => groupWorkflows(model), [model]);
  const operationId = administeredOperations.some((o) => o.id === state.operationId) ? state.operationId : null;
  const { reading, appsKnown, loading, error } = useReading(operationId);

  const entries = groups.flatMap((g) => g.entries);
  // What a save removed is dropped: the first workflow, and no activity.
  const open = entries.find((e) => e.workflow.id === state.workflowId) ?? entries[0];
  const wanted = filter.trim().toLowerCase();
  const matches = (e: Entry) => !wanted || [e.name, e.workflow.name, e.workflow.id].some((t) => t?.toLowerCase().includes(wanted));
  const shownGroups = groups.map((g) => ({ ...g, entries: g.entries.filter(matches) })).filter((g) => g.entries.length > 0);

  return (
    <div className="wv">
      <InnerPanel title="Workflows">
        <input className="panel-filter" placeholder="Filter workflows" value={filter} onChange={(e) => setFilter(e.target.value)} />
        {shownGroups.map((g) => (
          <div key={g.title}>
            <div className="wv-group">{g.title}</div>
            {g.entries.map((e) => (
              <PanelItem key={e.workflow.id} name={e.name} active={e === open} onClick={() => viewer.openWorkflow(e.workflow.id)} />
            ))}
          </div>
        ))}
        {shownGroups.length === 0 && <div className="panel-empty">{entries.length === 0 ? 'No workflows yet.' : 'Nothing matches.'}</div>}
      </InnerPanel>
      {open && (
        <Open key={open.workflow.id} name={open.name} workflow={open.workflow} model={model} reading={reading}
          operationId={operationId} appsKnown={appsKnown} loading={loading} error={error} names={new Map(entries.map((e) => [e.workflow.id, e.name]))} />
      )}
    </div>
  );
}

function Open({ name, workflow, model, reading, operationId, appsKnown, loading, error, names }: {
  name: string;
  workflow: WorkflowRawDef;
  model: SolutionModel;
  reading: WorkflowReading;
  operationId: string | null;
  appsKnown: boolean;
  loading: boolean;
  error: string | null;
  names: Map<string, string>;
}) {
  const state = useViewer();
  const activityById = useMemo(() => new Map(model.activities.map((a) => [a.id, a])), [model]);
  const activities = useMemo(
    () => [...new Set(workflow.activities.map((u) => u.activity_ref))].flatMap((id) => activityById.get(id) ?? []),
    [workflow, activityById],
  );
  const groups = useMemo(() => reading.statuses(workflow.id), [reading, workflow]);
  const roles = useMemo(() => reading.roles(workflow.id), [reading, workflow]);

  // Buttons a save removed count for nothing.
  const selection = useMemo(() => ({
    noRecord: state.noRecord,
    statuses: state.statuses,
    roleIds: state.roleIds.filter((id) => roles.some((r) => r.roleId === id)),
  }), [state.noRecord, state.statuses, state.roleIds, roles]);
  const listed = useMemo(() => reading.listed(workflow.id, selection), [reading, workflow, selection]);

  const selected = activities.find((a) => a.id === state.activityId) ?? null;
  const shown = (state.shownActivityId && activityById.get(state.shownActivityId)) || selected;
  const lists = (activityId: string) => activities.some((a) => a.id === activityId);
  /** The workflow an activity is read in: this one, or its record type's. */
  const homeOf = (activityId: string) => (lists(activityId) ? workflow.id : reading.homeOf(activityId) ?? workflow.id);
  const goTo = (activityId: string, workflowId = homeOf(activityId)) =>
    viewer.goTo(workflowId, activityId, !listed.has(activityId), activityById.get(activityId)?.record_map === 'GET');

  const usedByPage = !model.recordTypes.some((t) => t.workflow_ref === workflow.id) && pageLists().some((l) => l.workflowId === workflow.id);
  const noApp = usedByPage && appsKnown && reading.summary(workflow.id).apps?.length === 0;

  return (
    <>
      <div className="wv-main">
        <div className="wv-top">
          <h2 className="wv-title">{name}</h2>
          {workflow.description && <p className="wv-description">{workflow.description}</p>}
          <label className="wv-row">
            <span className="wv-row-label">Operation</span>
            <select className="wv-select" value={operationId ?? ''} onChange={(e) => viewer.chooseOperation(e.target.value || null)}>
              <option value="">None chosen</option>
              {administeredOperations.map((o) => <option key={o.id} value={o.id}>{o.name || o.id}</option>)}
            </select>
            <span className="wv-note">
              {loading ? 'Reading its apps…'
                : error ? `Its apps could not be read: ${error}`
                : !operationId ? 'Its apps are not known, so roles go by this workflow’s conditions and who can read the records.'
                : noApp ? 'No app in this operation uses this page.' : ''}
            </span>
          </label>
          <Buttons groups={groups} roles={roles} hasCreates={reading.hasCreates(workflow.id)} selection={selection} />
        </div>
        <ActivityGrid workflowId={workflow.id} activities={activities} listed={listed} reading={reading} selectedId={selected?.id ?? null} readsOpen={state.readsOpen} />
        <Follows workflowId={workflow.id} activity={selected} shownId={state.shownActivityId} reading={reading} activityById={activityById} homeOf={homeOf} names={names} />
      </div>
      <Details workflow={workflow} workflowName={name} activity={shown} selected={shown === selected} model={model} reading={reading}
        readIn={shown ? homeOf(shown.id) : workflow.id} appsKnown={appsKnown} names={names} goTo={goTo} asked={state.goTo} />
    </>
  );
}
