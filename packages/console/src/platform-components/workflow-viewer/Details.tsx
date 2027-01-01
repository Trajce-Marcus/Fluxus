// The right-hand panel: the activity being looked at, or the workflow itself.

import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { joinScript, mergeUsage, readHook } from '@fluxus/engine';
import type { ActivityRawDef, AttributeDef, AttributeUsageDef, SolutionModel, WorkflowRawDef, WorkflowReading } from '@fluxus/engine';
import { Script } from './Script';
import { HOOK_TITLES, viewer, type DetailSection } from './store';
import { does, orList, statusName } from './words';

interface Props {
  workflow: WorkflowRawDef;
  workflowName: string;
  activity: ActivityRawDef | null;
  /** The activity is the one selected in the grid. */
  selected: boolean;
  model: SolutionModel;
  reading: WorkflowReading;
  appsKnown: boolean;
  names: Map<string, string>;
  /** Each with its kind before it: "Pages / job". */
  fullNames: Map<string, string>;
  goTo: (activityId: string, workflowId?: string) => void;
  /** The part a click asked for. */
  asked: { section: DetailSection } | null;
  /** The headings of the sections that are closed. */
  closed: string[];
  /** Null for an equal share with the middle. */
  width: number | null;
}

const Closed = createContext<string[]>([]);

export function Details(props: Props) {
  const { activity, asked } = props;
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const part = asked && ref.current?.querySelector(`[data-part="${asked.section}"]`);
    if (part) part.scrollIntoView({ block: 'start' });
    else ref.current?.scrollTo({ top: 0 });
  }, [asked, activity?.id]);
  return (
    <aside className="wv-details" ref={ref} style={props.width === null ? undefined : { flex: `0 0 ${props.width}px` }}>
      <Closed.Provider value={props.closed}>
        {activity ? <ActivityDetails {...props} activity={activity} /> : <WorkflowDetails {...props} />}
      </Closed.Provider>
    </aside>
  );
}

/** A section that opens and closes, as in the VS Code Explorer. */
function Part({ title, part, children }: { title: string; part?: DetailSection; children: ReactNode }) {
  const open = !useContext(Closed).includes(title);
  return (
    <section data-part={part}>
      <h3><button type="button" className="wv-section-title" aria-expanded={open} onClick={() => viewer.toggleSection(title)}><span>{open ? '▾' : '▸'}</span>{title}</button></h3>
      {open && <div className="wv-section-body">{children}</div>}
    </section>
  );
}

const None = ({ children = 'None' }: { children?: ReactNode }) => <div className="wv-hint">{children}</div>;

// ── An activity ──────────────────────────────────────────────────────────────

function ActivityDetails({ workflow, activity, selected, model, reading, appsKnown, fullNames, goTo }: Props & { activity: ActivityRawDef }) {
  const activityName = (id: string) => model.activities.find((a) => a.id === id)?.name || id;
  const isRead = activity.record_map === 'GET';
  const listing = model.workflows.filter((w) => w.activities.some((u) => u.activity_ref === activity.id));
  const startedBy = reading.startedBy(activity.id);
  const offered = reading.offeredBy(activity.id);
  const functions = reading.functionsCalled(activity.id);
  const itemCondition = workflow.activities.find((u) => u.activity_ref === activity.id)?.show_condition;

  return (
    <>
      <header className="wv-head">
        {!selected && <button type="button" className="wv-go" onClick={() => goTo(activity.id)}>Go to it</button>}
        <h2>{activity.name || activity.id}</h2>
        <div className="wv-sub">{does(activity)} · {activity.id}</div>
        {activity.description && <p>{activity.description}</p>}
      </header>

      <Part title="Listed in workflows">
        {listing.map((w) => (
          <div key={w.id}>
            {w.id === workflow.id ? fullNames.get(w.id) ?? w.id
              : <button type="button" className="wv-link" onClick={() => goTo(activity.id, w.id)}>{fullNames.get(w.id) ?? w.id}</button>}
          </div>
        ))}
        {listing.length === 0 && <None>No workflow</None>}
      </Part>

      {startedBy.length > 0 && (
        <Part title="Started by">
          {startedBy.map((id) => <div key={id}><button type="button" className="wv-link" onClick={() => goTo(id)}>{activityName(id)}</button></div>)}
        </Part>
      )}

      <Part title="Roles with access">
        {!appsKnown && <None>Choose an operation to see its apps.</None>}
        {appsKnown && offered.length === 0 && <None>No app in this operation offers it.</None>}
        {offered.map(({ app, roles }) => (
          <div key={app.id} className="wv-app">
            <div>{app.label}</div>
            {roles.map((r) => <div key={r.roleId} className={r.can ? 'wv-role' : 'wv-role cannot'}>{r.name}{!r.can && `: ${r.reason}`}</div>)}
            {roles.length === 0 && <None>No roles</None>}
          </div>
        ))}
      </Part>

      <Part title="Conditions">
        <Source label="On the activity" text={activity.show_condition} />
        <Source label="On this workflow" text={itemCondition} />
        {!activity.show_condition && !itemCondition && <None />}
      </Part>

      <Part title="Attributes">
        {activity.attributes.length === 0 && <None>Asks for nothing</None>}
        {activity.attributes.map((u, i) => ('section' in u
          ? <div key={i} className="wv-form-section">{u.section}</div>
          : <Attribute key={i} usage={u} model={model} />))}
      </Part>

      <Hook part="before" source={activity.before_hook} />
      <Hook part="after" source={activity.after_hook} note={activity.record_map === 'DELETE' ? 'never runs: a delete ends before it' : undefined} />
      {isRead && <Part title="Returns"><Source text={activity.returns} /></Part>}

      {functions.length > 0 && (
        <Part title="Functions it calls">
          {functions.map((name) => (
            <details key={name}>
              <summary>{name}</summary>
              <Source text={model.functions?.find((f) => f.name === name)?.body} />
            </details>
          ))}
        </Part>
      )}
    </>
  );
}

/** A condition, or any script held as text or lines. */
function Source({ label, text }: { label?: string; text: unknown }) {
  const read = readable(text);
  if (read === null) return null;
  return <>{label && <div className="wv-sub">{label}</div>}<Script text={read} /></>;
}

function readable(text: unknown): string | null {
  if (text === null || text === undefined || text === '') return null;
  const lines = Array.isArray(text) && text.every((l) => typeof l === 'string');
  return typeof text === 'string' || lines ? joinScript(text as string | string[]) ?? null : JSON.stringify(text, null, 2);
}

function Hook({ part, source, note }: { part: DetailSection; source: unknown; note?: string }) {
  const hook = readHook(source);
  if (hook.kind === 'none') return null;
  return (
    <Part title={HOOK_TITLES[part]} part={part}>
      {hook.kind === 'unreadable' && <div className="wv-flag">Cannot be read</div>}
      {note && <div className="wv-flag">{note}</div>}
      <Script text={hook.source} />
    </Part>
  );
}

/** The attribute's type; a reference names the record type it points at, which
 *  it states itself or takes from the field it fills. */
function typeWords(def: AttributeDef, model: SolutionModel): string {
  if (def.type !== 'reference') return def.type;
  const [typeId, field] = (def.type_config?.field ?? '').split('.');
  const target = def.type_config?.fk_record_type
    ?? model.recordTypes.find((t) => t.id === typeId)?.custom_fields.find((f) => f.key === field)?.fk_record_type;
  return target ? `reference to ${model.recordTypes.find((t) => t.id === target)?.name || target}` : def.type;
}

function Attribute({ usage, model }: { usage: AttributeUsageDef; model: SolutionModel }) {
  const def = model.attributes.find((a) => a.key.toLowerCase() === usage.attribute_ref.toLowerCase());
  const used = def ? mergeUsage(def, usage) : usage;
  const marks = [def ? typeWords(def, model) : 'not in the model', ...(used.required ? ['required'] : []), ...(used.can_waive ? ['can be waived'] : [])];
  return (
    <div className="wv-attribute">
      <div>{def?.label || usage.attribute_ref} <span className="wv-sub">{marks.join(' · ')}</span></div>
      <Source label="Not asked: comes from" text={used.source} />
      <Source label="Default value" text={used.default_value} />
      <Source label="Asked when" text={used.show_condition} />
      <Source label="Must be" text={used.validation} />
    </div>
  );
}

// ── The workflow ─────────────────────────────────────────────────────────────

function WorkflowDetails({ workflow, workflowName, model, reading, appsKnown, names, goTo }: Props) {
  const summary = reading.summary(workflow.id);
  const typeName = (id: string) => model.recordTypes.find((t) => t.id === id)?.name || id;
  const activityLink = (id: string) => <button type="button" className="wv-link" onClick={() => goTo(id)}>{model.activities.find((a) => a.id === id)?.name || id}</button>;
  /** Where an activity of another workflow is found. */
  const elsewhere = (id: string) => {
    if (workflow.activities.some((u) => u.activity_ref === id)) return null;
    const home = reading.homeOf(id);
    return home && <span className="wv-sub"> ({names.get(home) ?? home})</span>;
  };
  const forTypes = summary.recordTypeIds.length > 0;

  return (
    <>
      <header className="wv-head">
        <h2>{workflowName}</h2>
        <div className="wv-sub">{workflow.name && workflow.name !== workflowName ? `${workflow.name} · ` : ''}{workflow.id}</div>
      </header>

      <Part title="Description">{workflow.description ? <div className="wv-text">{workflow.description}</div> : <None />}</Part>

      <Part title="Used by">
        {summary.recordTypeIds.map((id) => <div key={id}>Record type: {typeName(id)}</div>)}
        {summary.pageIds.map((id) => <div key={id}>Page: {id}</div>)}
        {!forTypes && summary.pageIds.length === 0 && <None>Nothing</None>}
      </Part>

      {forTypes ? (
        <>
          <Part title="What creates its records">
            {summary.createdBy.map((c) => <div key={c.activityId}>{activityLink(c.activityId)}{elsewhere(c.activityId)}{!c.certain && ' may'}</div>)}
            {summary.createdBy.length === 0 && <None>No activity</None>}
          </Part>
          <Part title="What it creates">
            {summary.creates.map((c) => <div key={`${c.activityId}|${c.typeId}`}>{activityLink(c.activityId)} {c.certain ? 'creates' : 'may create'} {typeName(c.typeId)}</div>)}
            {summary.creates.length === 0 && <None>No records of other types</None>}
          </Part>
          {summary.ends.map((e) => (
            <Part key={e.typeId} title={summary.ends.length > 1 ? `Where it ends: ${typeName(e.typeId)}` : 'Where it ends'}>
              {e.statuses.map((s) => <div key={statusName(s)}>{statusName(s)}</div>)}
              {e.statuses.length === 0 && <None>No status it always stays at</None>}
              {e.setElsewhere.map((id) => <div key={id}>{activityLink(id)}{elsewhere(id)} also sets its status</div>)}
            </Part>
          ))}
        </>
      ) : (
        <>
          <Part title="Apps">
            {!appsKnown && <None>Choose an operation to see its apps.</None>}
            {summary.apps?.map((app) => <div key={app.id}>{app.label}: {app.roleIds.map((id) => reading.roles(workflow.id).find((r) => r.roleId === id)?.name ?? id).join(', ') || 'no roles'}</div>)}
            {summary.apps?.length === 0 && <None>No app in this operation uses this page.</None>}
          </Part>
          <Part title="Record types it acts on">
            {summary.actsOn.map((id) => <div key={id}>{typeName(id)}</div>)}
            {summary.actsOn.length === 0 && <None />}
          </Part>
        </>
      )}

      <Part title="Checks">
        {summary.checks.map((c, i) => <div key={i} className="wv-check">{activityLink(c.activityId)}: {c.message}</div>)}
        {summary.checks.length === 0 && <None>Nothing found</None>}
        {summary.checksSkippedFor.length > 0 && (
          <None>Not every status {orList(summary.checksSkippedFor.map(typeName))} can have is known, so statuses that nothing sets and activities nobody can do are not checked there.</None>
        )}
      </Part>
    </>
  );
}
