// What a workflow says, worked out from the stored model without running it
// (docs/WORKFLOW_VIEWER.md §4): what can be done at each status and by each
// role, what each activity does, what comes before and after it, and what the
// model proves is wrong. The Console's Workflow viewer draws these answers; the
// assistant and test runs are to use the same ones.
//
// Model in, answers out: no store, no network.

import type { ActivityRawDef, SolutionModel, WorkflowRawDef } from './types';
import { joinScript, shortName } from './bridge';
import { recordTypesByActivity } from './activityPool';
import { formGetIds } from './formGets';
import { PUBLIC_ROLE } from './platformApps';
import { conditionFacts, couldPass, readCondition, statusKey } from './conditionReading';
import type { ConditionFacts, Known, ReadCondition, Status } from './conditionReading';
import { createHookReader, readHook } from './hookReading';
import type { ActivityEffects, StatusOutcomes } from './hookReading';

/** A page and the workflow it names as its list. */
export interface PageList { pageId: string; workflowId: string }

/** An app of the operation being looked at. Active ones only. */
export interface ReadingApp { id: string; label: string; pageId: string; roleIds: string[] }

export interface WorkflowReadingInput {
  model: SolutionModel;
  pageLists: PageList[];
  /** Null when no operation is chosen, so who gets what is not known. */
  apps: ReadingApp[] | null;
}

/** The buttons that are on. */
export interface ReadingSelection {
  noRecord: boolean;
  /** Status keys (`statusKey`) by record type id. */
  statuses: Record<string, string[]>;
  roleIds: string[];
}

export interface TypeStatuses {
  typeId: string;
  typeName: string;
  /** Alphabetical, Blank last. */
  statuses: Status[];
}

export interface WayOffered {
  app: ReadingApp;
  roles: { roleId: string; name: string; can: boolean; reason?: string }[];
}

export interface Follower {
  activityId: string;
  /** Could not run before, and now can — or, read backwards, made it so. */
  madePossible: boolean;
}

export interface Followers {
  list: Follower[];
  /** Some of what follows could not be worked out. */
  incomplete: boolean;
}

export type CheckKind = 'status-never-set' | 'unknown-role' | 'nobody-can' | 'no-app' | 'unreadable';

export interface Check { kind: CheckKind; activityId: string; message: string }

export interface WorkflowSummary {
  recordTypeIds: string[];
  pageIds: string[];
  /** Activities whose running makes a record of this workflow's types. */
  createdBy: { activityId: string; certain: boolean }[];
  /** Records of other types this workflow's activities create. */
  creates: { activityId: string; typeId: string; certain: boolean }[];
  ends: { typeId: string; statuses: Status[]; setElsewhere: string[] }[];
  /** Apps made from the page, for a page's list; null when not known. */
  apps: ReadingApp[] | null;
  /** The record types a page's activities act on. */
  actsOn: string[];
  checks: Check[];
  /** Types whose statuses are not all known, so two checks are skipped. */
  checksSkippedFor: string[];
}

export interface WorkflowReading {
  statuses(workflowId: string): TypeStatuses[];
  /** Every role, and how many of the workflow's activities name it. */
  roles(workflowId: string): { roleId: string; name: string; count: number }[];
  hasCreates(workflowId: string): boolean;
  /** The activities the buttons list. */
  listed(workflowId: string, selection: ReadingSelection): Set<string>;
  /** What it does, on the record type the workflow is about. */
  effects(workflowId: string, activityId: string): ActivityEffects;
  /** What it may leave its record at, or null when it has
   *  no status to leave or never touches it. */
  sets(workflowId: string, activityId: string): StatusOutcomes | null;
  canRefuse(activityId: string): { before: boolean; after: boolean };
  functionsCalled(activityId: string): string[];
  offeredBy(activityId: string): WayOffered[];
  startedBy(activityId: string): string[];
  successors(workflowId: string, activityId: string): Followers;
  predecessors(workflowId: string, activityId: string): Followers;
  summary(workflowId: string): WorkflowSummary;
  /** The workflow to show an activity in, when the open one does not list it. */
  homeOf(activityId: string): string | null;
}

/** One way to reach an activity (§4.2). */
interface Way { app: ReadingApp | null; condition: ReadCondition }

const NO_FACTS: ConditionFacts = { statusPaths: new Set(), statuses: [], roleIds: new Set() };

export function createWorkflowReading({ model, pageLists, apps }: WorkflowReadingInput): WorkflowReading {
  const typeById = new Map(model.recordTypes.map((t) => [t.id, t]));
  const activityById = new Map(model.activities.map((a) => [a.id, a]));
  const workflowById = new Map(model.workflows.map((w) => [w.id, w]));
  const typesOf = recordTypesByActivity(model);
  const hooks = createHookReader(model);
  const roles = [...(model.access?.roles ?? []).map((r) => ({ id: r.id, name: r.name || r.id })), PUBLIC_ROLE];

  const typeName = (id: string) => typeById.get(id)?.name || shortName(id);
  const isGet = (a: ActivityRawDef) => a.record_map === 'GET';
  const isCreate = (a: ActivityRawDef) => a.record_map === 'CREATE';
  const hasStatus = (typeId: string) => !!typeById.get(typeId)?.custom_fields.some((f) => f.key.toLowerCase() === 'status');
  const typesUsing = (workflowId: string) => model.recordTypes.filter((t) => t.workflow_ref === workflowId).map((t) => t.id);
  /** A list a record type points to is not a page's (`listWorkflowOf`). */
  const listOfPage = new Map(pageLists.filter((l) => typesUsing(l.workflowId).length === 0).map((l) => [l.pageId, l.workflowId]));
  const ownTypes = (activityId: string): string[] => typesOf.get(activityId) ?? [];
  const activitiesOf = (workflowId: string): ActivityRawDef[] => {
    const seen = new Set<string>();
    return (workflowById.get(workflowId)?.activities ?? []).flatMap((u) => {
      const a = activityById.get(u.activity_ref);
      if (!a || seen.has(a.id)) return [];
      seen.add(a.id);
      return [a];
    });
  };
  /** The record types an activity is judged on in this workflow: its own, and
   *  only the workflow's when record types use it. `null` is an app's own. */
  const typesIn = (workflowId: string, activityId: string): (string | null)[] => {
    const using = typesUsing(workflowId);
    const types = using.length > 0 ? using : ownTypes(activityId);
    return types.length > 0 ? types : [null];
  };

  // ── Conditions ─────────────────────────────────────────────────────────────

  const readCache = new Map<unknown, ReadCondition>();
  const read = (source: unknown): ReadCondition => {
    let held = readCache.get(source);
    if (!held) readCache.set(source, (held = readCondition(source)));
    return held;
  };
  const factCache = new Map<ReadCondition, ConditionFacts>();
  const factsOf = (c: ReadCondition): ConditionFacts => {
    if (c.kind !== 'read') return NO_FACTS;
    let held = factCache.get(c);
    if (!held) factCache.set(c, (held = conditionFacts(c)));
    return held;
  };
  const ownCondition = (activityId: string) => read(activityById.get(activityId)?.show_condition);
  const itemCondition = (workflowId: string, activityId: string) =>
    read(workflowById.get(workflowId)?.activities.find((u) => u.activity_ref === activityId)?.show_condition);
  const lists = (workflowId: string, activityId: string) =>
    !!workflowById.get(workflowId)?.activities.some((u) => u.activity_ref === activityId);

  /** The record type a status path leads to, from a record of `typeId`. */
  function typeAt(typeId: string | null, path: string): string | null {
    let at = typeId;
    for (const step of path === '' ? [] : path.split('.')) {
      const field = at ? typeById.get(at)?.custom_fields.find((f) => f.key.toLowerCase() === step) : undefined;
      at = field?.type === 'fk_ref' ? field.fk_record_type ?? null : null;
    }
    return at;
  }

  /** Paths whose status these conditions test, by the record type they lead to.
   *  A pointed-to record of the activity's own type is left out: it stays open. */
  function testedPaths(typeId: string | null, conditions: ReadCondition[]): Map<string, string[]> {
    const out = new Map<string, string[]>();
    for (const c of conditions) {
      for (const path of factsOf(c).statusPaths) {
        const at = typeAt(typeId, path);
        if (at === null || !hasStatus(at) || (path !== '' && at === typeId)) continue;
        const paths = out.get(at) ?? [];
        if (!paths.includes(path)) paths.push(path);
        out.set(at, paths);
      }
    }
    return out;
  }

  // ── Ways in ────────────────────────────────────────────────────────────────

  /** GETs the forms on a list call, which an app may run unlisted (`appListOf`). */
  const formGetCache = new Map<string, Set<string>>();
  const formGetsOf = (workflowId: string): Set<string> => {
    let held = formGetCache.get(workflowId);
    if (!held) formGetCache.set(workflowId, (held = formGetIds(model, activitiesOf(workflowId).map((a) => a.id))));
    return held;
  };
  const appWays = (activityId: string, onlyList?: string): Way[] =>
    (apps ?? []).flatMap((app) => {
      const list = listOfPage.get(app.pageId);
      return list && (lists(list, activityId) || formGetsOf(list).has(activityId)) && (onlyList === undefined || list === onlyList) ? [{ app, condition: itemCondition(list, activityId) }] : [];
    });
  const workbenchWays = (activityId: string): Way[] =>
    ownTypes(activityId).map((t) => ({ app: null, condition: itemCondition(typeById.get(t)!.workflow_ref, activityId) }));

  /** The ways that count for a workflow's own rows. */
  function waysIn(workflowId: string, activityId: string): Way[] {
    const here: Way = { app: null, condition: itemCondition(workflowId, activityId) };
    if (typesUsing(workflowId).length > 0) return [here, ...appWays(activityId)];
    return apps === null ? [here] : appWays(activityId, workflowId);
  }
  /** Every way in, for what comes before and after. */
  function everyWay(workflowId: string, activityId: string): Way[] {
    const ways = [...workbenchWays(activityId), ...appWays(activityId)];
    if (apps === null && typesUsing(workflowId).length === 0 && lists(workflowId, activityId)) ways.push({ app: null, condition: itemCondition(workflowId, activityId) });
    return ways;
  }

  const passes = (activityId: string, way: Way, known: Known) =>
    couldPass(ownCondition(activityId), known) && couldPass(way.condition, known);

  /** Whether someone holding these roles may read the type (default deny). */
  const mayRead = (typeId: string, roleIds: readonly string[]) =>
    (typeById.get(typeId)?.access?.read ?? []).some((r) => roleIds.includes(r));

  /** Whether these roles get through this way, conditions aside. */
  function admits(activityId: string, typeId: string | null, way: Way, roleIds: readonly string[]): boolean {
    const opened = way.app ? way.app.roleIds.filter((r) => roleIds.includes(r)) : roleIds;
    if (opened.length === 0) return false;
    // A create has no record to read, and a visitor's own is not checked.
    if (typeId === null || isCreate(activityById.get(activityId)!) || opened.includes(PUBLIC_ROLE.id)) return true;
    return mayRead(typeId, roleIds);
  }

  // ── Statuses, and what can be done at all ──────────────────────────────────

  interface StatusFacts { all: Map<string, Status>; set: Set<string>; unknown: boolean }
  const nonGets = model.activities.filter((a) => !isGet(a));
  const typesOrNone = (activityId: string): (string | null)[] => (ownTypes(activityId).length > 0 ? ownTypes(activityId) : [null]);

  /** The activities each hook starts. A delete's after hook never runs. */
  const startsOf = new Map(nonGets.map((a) => {
    const hook = readHook(a.after_hook);
    return [a.id, hook.kind === 'read' && a.record_map !== 'DELETE' ? new Set(hooks.startsActivities(hook.script.body)) : new Set<string>()];
  }));

  const listedSomewhere: ReadonlySet<string> = new Set(nonGets.filter((a) => model.workflows.some((w) => lists(w.id, a.id))).map((a) => a.id));

  /** Each type's statuses: every one some listed activity sets or a condition
   *  names, and of those the ones set by these activities, or by default. */
  function factsFrom(ids: ReadonlySet<string>): Map<string, StatusFacts> {
    const out = new Map<string, StatusFacts>();
    const all = nonGets.filter((a) => listedSomewhere.has(a.id)).flatMap((a) => typesOrNone(a.id).map((typeId) => ({ typeId, effects: hooks.effects(a.id, typeId), counts: ids.has(a.id) })));
    const lostTrack = all.some((x) => x.counts && x.effects.unidentified === 'status');
    for (const type of model.recordTypes) {
      if (!hasStatus(type.id)) continue;
      const facts: StatusFacts = { all: new Map(), set: new Set(), unknown: lostTrack };
      const add = (status: Status, isSet = true) => {
        const key = statusKey(status);
        if (!facts.all.has(key)) facts.all.set(key, status);
        if (isSet) facts.set.add(key);
      };
      const start = String(type.custom_fields.find((f) => f.key.toLowerCase() === 'status')?.default ?? '');
      if (start.trim() !== '') add(start);
      for (const { typeId, effects, counts } of all) {
        const touching = [...(typeId === type.id ? [effects.own] : []), ...[...effects.created, ...effects.changed].filter((r) => r.typeId === type.id).map((r) => r.outcomes)];
        for (const o of touching) {
          for (const s of o.values.values()) add(s, counts);
          if (counts && o.unknown.size > 0) facts.unknown = true;
        }
      }
      out.set(type.id, facts);
    }
    for (const { activityId, condition } of everyCondition) {
      for (const typeId of ownTypes(activityId)) {
        for (const { path, status } of factsOf(condition).statuses) {
          const at = typeAt(typeId, path);
          const facts = at ? out.get(at) : undefined;
          if (facts && !facts.all.has(statusKey(status))) facts.all.set(statusKey(status), status);
        }
      }
    }
    return out;
  }
  const everyCondition = [
    ...model.activities.map((a) => ({ activityId: a.id, condition: ownCondition(a.id) })),
    ...model.workflows.flatMap((w) => w.activities.map((u) => ({ activityId: u.activity_ref, condition: read(u.show_condition) }))),
  ];

  /** The statuses a record can be at: those something sets, or Blank when
   *  nothing sets any. When not all are known, those named and one left open
   *  (`undefined`). */
  function reachable(facts: StatusFacts): (Status | undefined)[] {
    if (facts.unknown) return [...facts.all.values(), undefined];
    return facts.set.size > 0 ? [...facts.set].map((k) => facts.all.get(k)!) : [null];
  }

  /** Paths by which conditions on a record of `typeId` test another's status. */
  const pointingPaths = (typeId: string | null, conditions: ReadCondition[]): string[] =>
    [...new Set(conditions.flatMap((c) => [...factsOf(c).statusPaths]))].filter((path) => path !== '' && statusFacts.has(typeAt(typeId, path) ?? ''));

  /** Whether an activity could run on a record of `typeId` with these statuses,
   *  the others it looks at being anywhere their records can be. */
  function couldBeAt(activityId: string, typeId: string | null, way: Way, given: ReadonlyMap<string, Status | undefined>): boolean {
    const others = pointingPaths(typeId, [ownCondition(activityId), way.condition]).map((path): [string, (Status | undefined)[]] =>
      [path, [null, ...reachable(statusFacts.get(typeAt(typeId, path)!)!)]]); // null: it may point to nothing
    if (typeId !== null && statusFacts.has(typeId)) others.push(['', reachable(statusFacts.get(typeId)!)]);
    const tryAll = (at: number, statuses: Map<string, Status>): boolean => {
      if (!passes(activityId, way, { record: true, statuses })) return false; // no choice of the rest helps
      if (at === others.length) return true;
      const [path, options] = others[at];
      if (given.has(path)) return tryAll(at + 1, statuses);
      return options.some((s) => tryAll(at + 1, s === undefined ? statuses : new Map([...statuses, [path, s]])));
    };
    return tryAll(0, new Map([...given].filter((e): e is [string, Status] => e[1] !== undefined)));
  }

  /** What can be done at all: listed by some workflow, and either its conditions
   *  can pass at a status its record can be at, or a hook starts it (which skips
   *  them). A status only an impossible activity sets is not set, so this
   *  repeats until nothing more drops out. */
  let possible: ReadonlySet<string> = listedSomewhere;
  let statusFacts = factsFrom(possible);
  const isStarted = (activityId: string) => [...possible].some((id) => id !== activityId && startsOf.get(id)!.has(activityId));
  for (;;) {
    const next = new Set([...possible].filter((id) => {
      if (isStarted(id)) return true;
      const ways = model.workflows.filter((w) => lists(w.id, id)).map((w): Way => ({ app: null, condition: itemCondition(w.id, id) }));
      if (isCreate(activityById.get(id)!)) return ways.some((way) => passes(id, way, { record: false }));
      return typesOrNone(id).some((typeId) => ways.some((way) => couldBeAt(id, typeId, way, new Map())));
    }));
    if (next.size === possible.size) break;
    possible = next;
    statusFacts = factsFrom(possible);
  }
  const doable = nonGets.filter((a) => possible.has(a.id));
  const anywhere = doable.flatMap((activity) => typesOrNone(activity.id).map((typeId) => ({ activity, typeId, effects: hooks.effects(activity.id, typeId) })));

  const statusesOf = (typeId: string): Status[] => [...(statusFacts.get(typeId)?.all.values() ?? [])]
    .sort((a, b) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b)));
  const startStatuses = (typeId: string): (Status | undefined)[] => reachable(statusFacts.get(typeId)!);

  // ── Could it run ───────────────────────────────────────────────────────────

  /** What to assume for a status of one type: tried on each path in turn. */
  function assumptions(paths: Map<string, string[]>, typeId: string | null, chosen: Map<string, Status>): Map<string, Status>[] {
    let out: Map<string, Status>[] = [new Map()];
    for (const [type, status] of chosen) {
      const at = type === typeId ? [''] : paths.get(type) ?? [];
      out = out.flatMap((known) => at.map((path) => new Map([...known, [path, status]])));
    }
    return out;
  }

  /** Every combination of one status per type. */
  function combinations(on: [string, Status[]][]): Map<string, Status>[] {
    return on.reduce<Map<string, Status>[]>((acc, [type, statuses]) => acc.flatMap((m) => statuses.map((s) => new Map([...m, [type, s]]))), [new Map()]);
  }

  /** With no status in mind. A GET may be run with a record or without. */
  const couldAtAll = (activity: ActivityRawDef, way: Way, roleIds?: readonly string[]) =>
    (isGet(activity) ? [true, false] : [!isCreate(activity)]).some((record) => passes(activity.id, way, { record, roleIds }));

  function listed(workflowId: string, selection: ReadingSelection): Set<string> {
    const on = Object.entries(selection.statuses)
      .map(([type, keys]): [string, Status[]] => [type, keys.flatMap((k) => { const s = statusFacts.get(type)?.all.get(k); return s === undefined ? [] : [s]; })])
      .filter(([, s]) => s.length > 0);
    const roleIds = selection.roleIds.length > 0 ? selection.roleIds : undefined;
    const out = new Set<string>();
    for (const activity of activitiesOf(workflowId)) {
      if (!selection.noRecord && on.length === 0 && !roleIds) { out.add(activity.id); continue; }
      let ways = waysIn(workflowId, activity.id);
      // Roles reach activities through apps, once the operation's are known.
      if (roleIds && apps !== null) ways = ways.filter((w) => w.app !== null);
      const could = typesIn(workflowId, activity.id).some((typeId) => ways.some((way) => {
        if (roleIds && !admits(activity.id, typeId, way, roleIds)) return false;
        if (isCreate(activity)) return (selection.noRecord || on.length === 0) && passes(activity.id, way, { record: false, roleIds });
        if (on.length === 0) return !selection.noRecord && couldAtAll(activity, way, roleIds);
        const paths = testedPaths(typeId, [ownCondition(activity.id), way.condition]);
        const relevant = on.filter(([type]) => type === typeId || paths.has(type));
        if (relevant.length === 0) return false;
        return combinations(relevant).some((chosen) => assumptions(paths, typeId, chosen).some((statuses) => passes(activity.id, way, { record: true, statuses, roleIds })));
      }));
      if (could) out.add(activity.id);
    }
    return out;
  }

  // ── Before and after ───────────────────────────────────────────────────────

  /** A change of one type's status: what it was, and what it now may be. */
  interface Step {
    typeId: string;
    before: Status | undefined | 'none';
    after: Status | undefined;
    /** What records it points to are now at, by path, where that is sure. */
    beside?: Map<string, Status>;
  }

  /** Types whose status it may leave at one not known; or any. */
  type NotKnown = Set<string> | 'any';

  function stepsOf(workflowId: string, activityId: string): { steps: Step[]; notKnown: NotKnown } {
    const activity = activityById.get(activityId)!;
    const steps: Step[] = [];
    const notKnown = new Set<string>();
    let any = false;
    if (!possible.has(activityId)) return { steps, notKnown };
    const ways = everyWay(workflowId, activityId);
    const runsAt = (typeId: string | null, given: [string, Status | undefined][]) => isStarted(activityId) || ways.some((way) => couldBeAt(activityId, typeId, way, new Map(given)));

    for (const typeId of typesOrNone(activityId)) {
      const effects = hooks.effects(activityId, typeId);
      const tracked = typeId !== null && hasStatus(typeId);
      const starts: Step['before'][] = isCreate(activity) ? (isStarted(activityId) || ways.some((way) => passes(activityId, way, { record: false })) ? ['none'] : [])
        : tracked ? startStatuses(typeId).filter((s) => runsAt(typeId, [['', s]]))
        : runsAt(typeId, []) ? [undefined] : [];
      if (starts.length === 0) continue;

      if (effects.unidentified === 'status') any = true;
      const settle = (type: string, o: StatusOutcomes) => { if (o.unknown.size > 0) notKnown.add(type); };
      if (typeId !== null && effects.ownDeleted !== 'yes') {
        settle(typeId, effects.own);
        const beside = new Map(effects.changed.flatMap((r): [string, Status][] =>
          (r.path !== undefined && typeAt(typeId, r.path) === r.typeId && r.certain && !r.outcomes.unchanged && r.outcomes.unknown.size === 0 && r.outcomes.values.size === 1
            ? [[r.path, [...r.outcomes.values.values()][0]]] : [])));
        for (const before of starts) {
          if (!tracked) { steps.push({ typeId, before, after: undefined, beside }); continue; }
          for (const after of effects.own.values.values()) steps.push({ typeId, before, after, beside });
          if (!effects.own.unchanged || before === 'none') continue;
          if (before === undefined) notKnown.add(typeId); // left at a status not known
          else steps.push({ typeId, before, after: before, beside });
        }
      }
      for (const r of effects.created) {
        settle(r.typeId, r.outcomes);
        for (const after of hasStatus(r.typeId) ? r.outcomes.values.values() : [undefined]) steps.push({ typeId: r.typeId, before: 'none', after });
      }
      for (const r of effects.changed) {
        settle(r.typeId, r.outcomes);
        for (const after of r.outcomes.values.values()) {
          const others = startStatuses(r.typeId).filter((s) => s === undefined || statusKey(s) !== statusKey(after));
          for (const before of others.length > 0 ? others : [after]) steps.push({ typeId: r.typeId, before, after });
        }
      }
    }
    return { steps, notKnown: any ? 'any' : notKnown };
  }

  const followCache = new Map<string, { list: Follower[]; notKnown: NotKnown }>();
  function follow(workflowId: string, activityId: string): { list: Follower[]; notKnown: NotKnown } {
    // Only a page's list with no operation chosen changes the ways in.
    const scope = apps === null && typesUsing(workflowId).length === 0 ? workflowId : '';
    const key = `${scope}|${activityId}`;
    const held = followCache.get(key);
    if (held) return held;
    const { steps, notKnown } = stepsOf(workflowId, activityId);
    const list: Follower[] = [];
    for (const next of doable) {
      if (isCreate(next)) continue; // a create starts a record of its own
      const ways = everyWay(workflowId, next.id);
      let can = false, made = false;
      for (const typeId of ownTypes(next.id)) {
        const paths = pointingPaths(typeId, [ownCondition(next.id), ...ways.map((w) => w.condition)]);
        const passesWith = (given: [string, Status | undefined][]) => ways.some((way) => couldBeAt(next.id, typeId, way, new Map(given)));
        for (const step of steps) {
          const { before, after } = step;
          // On the record itself.
          if (typeId === step.typeId && passesWith([...(step.beside ?? []), ['', after]])) {
            can = true;
            // One just created could take nothing before.
            if (before === 'none' || !passesWith([['', before]])) made = true;
          }
          // On one that points to it and tests its status.
          if (after === undefined) continue;
          for (const path of paths) {
            if (typeAt(typeId, path) !== step.typeId || !passesWith([[path, after]])) continue;
            can = true;
            // Before it was created there was nothing to point to: Blank.
            if (!passesWith([[path, before === 'none' ? null : before]])) made = true;
          }
        }
      }
      if (can) list.push({ activityId: next.id, madePossible: made });
    }
    const result = { list, notKnown };
    followCache.set(key, result);
    return result;
  }

  function successors(workflowId: string, activityId: string): Followers {
    if (isGet(activityById.get(activityId)!)) return { list: [], incomplete: false };
    const { list, notKnown } = follow(workflowId, activityId);
    return { list, incomplete: notKnown === 'any' || notKnown.size > 0 };
  }

  function predecessors(workflowId: string, activityId: string): Followers {
    const list: Follower[] = [];
    let incomplete = false;
    const activity = activityById.get(activityId)!;
    if (isGet(activity) || isCreate(activity) || !possible.has(activityId)) return { list, incomplete };
    /** The types whose status decides whether it can run. */
    const looksAt = new Set(ownTypes(activityId).flatMap((typeId) =>
      [typeId, ...pointingPaths(typeId, [ownCondition(activityId), ...everyWay(workflowId, activityId).map((w) => w.condition)]).map((path) => typeAt(typeId, path)!)]));
    for (const a of doable) {
      const f = follow(workflowId, a.id);
      const hit = f.list.find((x) => x.activityId === activityId);
      if (hit) list.push({ activityId: a.id, madePossible: hit.madePossible });
      else if (f.notKnown === 'any' || [...f.notKnown].some((type) => looksAt.has(type))) incomplete = true;
    }
    return { list, incomplete };
  }

  // ── Who, and what starts it ────────────────────────────────────────────────

  /** The activities whose hooks start it. */
  const startedBy = (activityId: string): string[] => doable.filter((a) => startsOf.get(a.id)!.has(activityId)).map((a) => a.id);

  function functionsCalled(activityId: string): string[] {
    const a = activityById.get(activityId)!;
    const names = new Set<string>();
    const take = (node: unknown) => hooks.functionsCalled(node).forEach((n) => names.add(n));
    for (const hook of [a.before_hook, a.after_hook]) { const r = readHook(hook); if (r.kind === 'read') take(r.script.body); }
    const conditions = model.workflows.filter((w) => lists(w.id, activityId)).map((w) => itemCondition(w.id, activityId));
    for (const c of [ownCondition(activityId), readCondition(joinScript(a.returns)), ...conditions]) if (c.kind === 'read') take(c.expr);
    return (model.functions ?? []).filter((f) => names.has(f.name.toLowerCase())).map((f) => f.name);
  }

  function offeredBy(activityId: string): WayOffered[] {
    const activity = activityById.get(activityId)!;
    const types = typesOrNone(activityId);
    return appWays(activityId).map((way) => ({
      app: way.app!,
      roles: way.app!.roleIds.map((roleId) => {
        const name = roles.find((r) => r.id === roleId)?.name ?? roleId;
        const readable = types.filter((t) => admits(activityId, t, way, [roleId]));
        if (readable.length === 0) return { roleId, name, can: false, reason: `cannot read ${types.map((t) => typeName(t!)).join(' or ')}` };
        if (!couldAtAll(activity, way, [roleId])) return { roleId, name, can: false, reason: 'its condition rules it out' };
        return { roleId, name, can: true };
      }),
    }));
  }

  // ── The workflow itself ────────────────────────────────────────────────────

  function endsOf(workflowId: string, typeId: string): WorkflowSummary['ends'][number] {
    const facts = statusFacts.get(typeId)!;
    const moves = (status: Status) => activitiesOf(workflowId).some((a) => {
      if (isGet(a) || isCreate(a)) return false;
      const { own } = hooks.effects(a.id, typeId);
      const away = own.unknown.size > 0 || [...own.values.keys()].some((k) => k !== statusKey(status));
      return away && waysIn(workflowId, a.id).some((w) => passes(a.id, w, { record: true, statuses: new Map([['', status]]) }));
    });
    return {
      typeId,
      statuses: statusesOf(typeId).filter((s) => facts.set.has(statusKey(s)) && !moves(s)),
      setElsewhere: [...new Set(anywhere.filter((x) => !lists(workflowId, x.activity.id) && x.effects.changed.some((r) => r.typeId === typeId)).map((x) => x.activity.id))],
    };
  }

  function checksFor(workflowId: string): Pick<WorkflowSummary, 'checks' | 'checksSkippedFor'> {
    const checks: Check[] = [];
    const skipped = new Set<string>();
    const roleIds = new Set(roles.map((r) => r.id.toLowerCase()));
    for (const a of activitiesOf(workflowId)) {
      const add = (kind: CheckKind, message: string) => {
        if (!checks.some((c) => c.kind === kind && c.activityId === a.id && c.message === message)) checks.push({ kind, activityId: a.id, message });
      };
      const conditions = [ownCondition(a.id), itemCondition(workflowId, a.id)];
      const types = typesIn(workflowId, a.id);

      for (const c of conditions) {
        for (const typeId of types) {
          for (const { path, status } of factsOf(c).statuses) {
            const at = typeAt(typeId, path);
            const facts = at ? statusFacts.get(at) : undefined;
            if (!facts) continue;
            if (facts.unknown) skipped.add(at!);
            else if (!facts.set.has(statusKey(status))) add('status-never-set', `its condition names the ${typeName(at!)} status “${status}”, which nothing that can be done sets`);
          }
        }
        for (const id of factsOf(c).roleIds) if (!roleIds.has(id.toLowerCase())) add('unknown-role', `its condition names the role “${id}”, which the solution does not have`);
      }

      if (!isGet(a) && !isStarted(a.id)) {
        const uncertain = isCreate(a) ? [] : ownTypes(a.id).filter((t) => statusFacts.get(t)?.unknown);
        if (uncertain.length > 0) uncertain.forEach((t) => skipped.add(t));
        else if (!possible.has(a.id)) add('nobody-can', 'its conditions can never pass, in any workflow that lists it');
        if (apps !== null && typesUsing(workflowId).length > 0 && appWays(a.id).length === 0) add('no-app', 'no app in this operation offers it');
      }

      if (ownCondition(a.id).kind === 'unreadable') add('unreadable', 'its condition cannot be read');
      if (itemCondition(workflowId, a.id).kind === 'unreadable') add('unreadable', 'this workflow’s condition on it cannot be read');
      if (readHook(a.before_hook).kind === 'unreadable') add('unreadable', 'its before hook cannot be read');
      if (readHook(a.after_hook).kind === 'unreadable') add('unreadable', 'its after hook cannot be read');
      for (const name of functionsCalled(a.id)) if (!hooks.functionReads(name)) add('unreadable', `it calls the function ${name}, which cannot be read`);
      if (isGet(a) && readCondition(typeof a.returns === 'object' ? joinScript(a.returns) : a.returns).kind === 'unreadable') add('unreadable', 'what it returns cannot be read');
    }
    return { checks, checksSkippedFor: [...skipped] };
  }

  const involved = (workflowId: string): string[] => {
    const out = new Set<string>(typesUsing(workflowId));
    for (const a of activitiesOf(workflowId)) {
      for (const typeId of typesIn(workflowId, a.id)) {
        if (typeId) out.add(typeId);
        for (const type of testedPaths(typeId, [ownCondition(a.id), itemCondition(workflowId, a.id)]).keys()) out.add(type);
      }
    }
    return [...out].filter((t) => statusesOf(t).length > 0);
  };

  return {
    statuses: (workflowId) => involved(workflowId).map((typeId) => ({ typeId, typeName: typeName(typeId), statuses: statusesOf(typeId) })),
    roles: (workflowId) => roles.map((r) => ({
      roleId: r.id,
      name: r.name,
      count: activitiesOf(workflowId).filter((a) => [ownCondition(a.id), itemCondition(workflowId, a.id)].some((c) => [...factsOf(c).roleIds].some((id) => id.toLowerCase() === r.id.toLowerCase()))).length,
    })),
    hasCreates: (workflowId) => activitiesOf(workflowId).some(isCreate),
    listed,
    effects: (workflowId, activityId) => hooks.effects(activityId, typesIn(workflowId, activityId)[0]),
    sets(workflowId, activityId) {
      const typeId = typesIn(workflowId, activityId)[0];
      if (!typeId || !hasStatus(typeId) || isGet(activityById.get(activityId)!)) return null;
      const { own, ownDeleted } = hooks.effects(activityId, typeId);
      return ownDeleted === 'yes' || (own.values.size === 0 && own.unknown.size === 0) ? null : own;
    },
    canRefuse(activityId) {
      const a = activityById.get(activityId)!;
      const refuses = (hook: unknown) => { const r = readHook(hook); return r.kind === 'read' && hooks.canRefuse(r.script.body); };
      return { before: refuses(a.before_hook), after: a.record_map !== 'DELETE' && refuses(a.after_hook) };
    },
    functionsCalled,
    offeredBy,
    startedBy,
    successors,
    predecessors,
    summary(workflowId) {
      const types = typesUsing(workflowId);
      const activities = activitiesOf(workflowId);
      const pageIds = [...listOfPage].filter(([, w]) => w === workflowId).map(([p]) => p);
      const createdBy = new Map<string, boolean>();
      for (const { activity, typeId, effects } of anywhere) {
        if (isCreate(activity) && typeId && types.includes(typeId)) createdBy.set(activity.id, true);
        for (const r of effects.created) if (types.includes(r.typeId)) createdBy.set(activity.id, createdBy.get(activity.id) || r.certain);
      }
      const creates = new Map<string, WorkflowSummary['creates'][number]>();
      for (const a of activities) {
        if (!possible.has(a.id)) continue;
        for (const typeId of typesIn(workflowId, a.id)) {
          for (const r of hooks.effects(a.id, typeId).created) {
            const key = `${a.id}|${r.typeId}`;
            if (!types.includes(r.typeId)) creates.set(key, { activityId: a.id, typeId: r.typeId, certain: r.certain || creates.get(key)?.certain === true });
          }
        }
      }
      return {
        recordTypeIds: types,
        pageIds,
        createdBy: [...createdBy].map(([activityId, certain]) => ({ activityId, certain })),
        creates: [...creates.values()],
        ends: types.filter((t) => statusesOf(t).length > 0).map((t) => endsOf(workflowId, t)),
        apps: apps === null ? null : apps.filter((app) => pageIds.includes(app.pageId)),
        actsOn: types.length > 0 ? [] : [...new Set(activities.flatMap((a) => ownTypes(a.id)))],
        ...checksFor(workflowId),
      };
    },
    homeOf: (activityId) => {
      const type = ownTypes(activityId)[0];
      return type ? typeById.get(type)!.workflow_ref : (model.workflows.find((w: WorkflowRawDef) => lists(w.id, activityId))?.id ?? null);
    },
  };
}
