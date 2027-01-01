// The Workflow viewer (docs/WORKFLOW_VIEWER.md): a workflow to see and
// understand, not to edit. Three panels — the workflows, the grid with its
// buttons and what comes before and after, and the details. Every answer on it
// is the engine's (`createWorkflowReading`); this folder only shows them.

import { useMemo, useState } from 'react';
import type { SolutionModel, WorkflowRawDef, WorkflowReading } from '@fluxus/engine';
import { administeredOperations, sdmClient } from '../../sdm-runtime/engine';
import { assistant, useAssistant, usePreview } from '../assistant/store';
import type { Preview } from '../assistant/store';
import { InnerPanel, PanelItem } from '../shell/InnerPanel';
import { SideSplitter } from '../shell/SideSplitter';
import { ActivityGrid } from './ActivityGrid';
import { Buttons } from './Buttons';
import { Details } from './Details';
import { Follows } from './Follows';
import { groupWorkflows, type Entry } from './groups';
import { pageLists, useReading } from './useReading';
import { useViewer, viewer } from './store';

/** Opens the assistant, and while it is open brings back what folded away. */
function AssistantButton() {
  const { showing, menuShown, listShown } = useAssistant();
  return (
    <div className="wv-assistant">
      {showing && <button className={`wv-toggle${menuShown ? ' on' : ''}`} onClick={assistant.toggleMenu}>Menu</button>}
      {showing && <button className={`wv-toggle${listShown ? ' on' : ''}`} onClick={assistant.toggleList}>Workflows</button>}
      <button className={`wv-toggle${showing ? ' on' : ''}`} onClick={assistant.toggle}>Assistant</button>
    </div>
  );
}

export function WorkflowViewer() {
  const state = useViewer();
  const preview = usePreview();
  const model = preview?.model ?? sdmClient.model;
  const [filter, setFilter] = useState('');
  const groups = useMemo(() => groupWorkflows(model), [model]);
  const operationId = administeredOperations.some((o) => o.id === state.operationId) ? state.operationId : null;
  const { reading, appsKnown, loading, error } = useReading(operationId, model);

  const entries = groups.flatMap((g) => g.entries);
  // What a save removed is dropped: the first workflow, and no activity.
  const open = entries.find((e) => e.workflow.id === state.workflowId) ?? entries[0];
  const wanted = filter.trim().toLowerCase();
  const matches = (e: Entry) => !wanted || [e.name, e.workflow.name, e.workflow.id].some((t) => t?.toLowerCase().includes(wanted));
  const shownGroups = groups.map((g) => ({ ...g, entries: g.entries.filter(matches) })).filter((g) => g.entries.length > 0);

  return (
    <div className="wv">
      <InnerPanel title="Workflows" fit>
        <div className="wv-sizer" aria-hidden>{entries.map((e) => <div key={e.workflow.id}>{e.name}</div>)}</div>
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
      {!open && <div className="wv-main"><div className="wv-none"><AssistantButton /></div></div>}
      {open && (
        <Open key={open.workflow.id} preview={preview} name={open.name} workflow={open.workflow} model={model} reading={reading}
          operationId={operationId} appsKnown={appsKnown} loading={loading} error={error} names={new Map(entries.map((e) => [e.workflow.id, e.name]))}
          fullNames={new Map(groups.flatMap((g) => g.entries.map((e) => [e.workflow.id, `${g.title} / ${e.name}`])))} />
      )}
    </div>
  );
}

function Open({ preview, name, workflow, model, reading, operationId, appsKnown, loading, error, names, fullNames }: {
  preview: Preview | null;
  name: string;
  workflow: WorkflowRawDef;
  model: SolutionModel;
  reading: WorkflowReading;
  operationId: string | null;
  appsKnown: boolean;
  loading: boolean;
  error: string | null;
  names: Map<string, string>;
  /** Each with its kind before it: "Pages / job". */
  fullNames: Map<string, string>;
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
        {preview && (
          <div className="wv-preview">
            <span>This is a proposed change. It is not saved.</span>
            <button className="panel-btn" onClick={() => assistant.preview(preview.entryId)}>Stop showing</button>
          </div>
        )}
        <div className="wv-top">
          <AssistantButton />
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
        <ActivityGrid workflowId={workflow.id} activities={activities} listed={listed} reading={reading} changed={preview?.changed ?? null} selectedId={selected?.id ?? null} readsOpen={state.readsOpen} />
        <Follows workflowId={workflow.id} activity={selected} shownId={state.shownActivityId} reading={reading} activityById={activityById} homeOf={homeOf} names={names} />
      </div>
      <SideSplitter width={state.detailsWidth} onDrag={viewer.setDetailsWidth} keep={300} />
      <Details workflow={workflow} workflowName={name} activity={shown} selected={shown === selected} model={model} reading={reading}
        appsKnown={appsKnown} names={names} fullNames={fullNames} goTo={goTo} asked={state.goTo} closed={state.closed} width={state.detailsWidth} />
    </>
  );
}
