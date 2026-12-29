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
import { PUBLIC_ROLE } from './platformApps';
import { conditionFacts, couldPass, dependsOnMore, readCondition, statusKey } from './conditionReading';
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
  /** In the order the workflow reaches them, unreached ones last. */
  statuses: Status[];
}

/** The statuses or roles a condition could pass for: these, or all but these.
 *  `not` with no names is any of them. */
export interface ShortList { not: boolean; names: (string | null)[] }

export interface ConditionSummary {
  /** It can never pass. */
  never: boolean;
  statuses: { typeId: string; typeName: string; own: boolean; list: ShortList }[];
  roles: ShortList | null;
  /** It tests something else too, or cannot be put as statuses and roles. */
  more: boolean;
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
  condition(workflowId: string, activityId: string): ConditionSummary;
  /** What it does, on the record type the workflow is about. */
  effects(workflowId: string, activityId: string): ActivityEffects;
  /** The status column: what it may leave its record at, or null when it has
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

  const appWays = (activityId: string, onlyList?: string): Way[] =>
    (apps ?? []).flatMap((app) => {
      const list = listOfPage.get(app.pageId);
      return list && lists(list, activityId) && (onlyList === undefined || list === onlyList) ? [{ app, condition: itemCondition(list, activityId) }] : [];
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

  // ── Statuses ───────────────────────────────────────────────────────────────

  interface StatusFacts { all: Map<string, Status>; set: Set<string>; unknown: boolean }
  const nonGets = model.activities.filter((a) => !isGet(a));
  const anywhere = nonGets.flatMap((a) => (ownTypes(a.id).length > 0 ? ownTypes(a.id) : [null]).map((typeId) => ({ activity: a, typeId, effects: hooks.effects(a.id, typeId) })));
  const lostTrack = anywhere.some((x) => x.effects.unidentified === 'status');

  const statusFacts = new Map<string, StatusFacts>();
  for (const type of model.recordTypes) {
    if (!hasStatus(type.id)) continue;
    const facts: StatusFacts = { all: new Map(), set: new Set(), unknown: lostTrack };
    const add = (status: Status, isSet: boolean) => {
      const key = statusKey(status);
      if (!facts.all.has(key)) facts.all.set(key, status);
      if (isSet) facts.set.add(key);
    };
    const start = String(type.custom_fields.find((f) => f.key.toLowerCase() === 'status')?.default ?? '');
    if (start.trim() !== '') add(start, true);
    for (const { typeId, effects } of anywhere) {
      const touching = [...(typeId === type.id ? [effects.own] : []), ...[...effects.created, ...effects.changed].filter((r) => r.typeId === type.id).map((r) => r.outcomes)];
      for (const o of touching) {
        for (const s of o.values.values()) add(s, true);
        if (o.unknown.size > 0) facts.unknown = true;
      }
    }
    statusFacts.set(type.id, facts);
  }
  const everyCondition = [
    ...model.activities.map((a) => ({ activityId: a.id, condition: ownCondition(a.id) })),
    ...model.workflows.flatMap((w) => w.activities.map((u) => ({ activityId: u.activity_ref, condition: read(u.show_condition) }))),
  ];
  for (const { activityId, condition } of everyCondition) {
    for (const typeId of ownTypes(activityId)) {
      for (const { path, status } of factsOf(condition).statuses) {
        const at = typeAt(typeId, path);
        const facts = at ? statusFacts.get(at) : undefined;
        if (facts && !facts.all.has(statusKey(status))) facts.all.set(statusKey(status), status);
      }
    }
  }
  const statusesOf = (typeId: string): Status[] => [...(statusFacts.get(typeId)?.all.values() ?? [])];

  /** One type's statuses in the order activities lead through them: each one
   *  before those it can lead to, and side branches (a cancel) after the way
   *  forward. Any that nothing leads to come last. */
  const orderCache = new Map<string, Status[]>();
  function inOrder(typeId: string): Status[] {
    const held = orderCache.get(typeId);
    if (held) return held;
    const all = statusFacts.get(typeId)!.all;
    const position = new Map(activitiesOf(typeById.get(typeId)!.workflow_ref).map((a, i) => [a.id, i]));
    const own = anywhere.filter((x) => x.typeId === typeId).sort((x, y) => (position.get(x.activity.id) ?? 0) - (position.get(y.activity.id) ?? 0));
    const keys = (o: StatusOutcomes) => [...o.values.keys()].filter((k) => all.has(k));

    const seen = new Set<string>();
    const finished: string[] = [];
    // Depth first with the last branch visited first, then read backwards.
    const visit = (key: string) => {
      if (seen.has(key)) return;
      seen.add(key);
      const at: Known = { record: true, statuses: new Map([['', all.get(key)!]]) };
      own.filter((x) => !isCreate(x.activity) && couldPass(ownCondition(x.activity.id), at)).flatMap((x) => keys(x.effects.own)).reverse().forEach(visit);
      finished.push(key);
    };
    const starts = [
      ...own.filter((x) => isCreate(x.activity)).flatMap((x) => keys(x.effects.own)),
      ...anywhere.flatMap((x) => x.effects.created.filter((r) => r.typeId === typeId).flatMap((r) => keys(r.outcomes))),
    ];
    const order: string[] = [];
    const walkFrom = (from: string[]) => { [...from].reverse().forEach(visit); order.push(...finished.splice(0).reverse()); };
    walkFrom(starts);
    walkFrom(anywhere.flatMap((x) => x.effects.changed.filter((r) => r.typeId === typeId).flatMap((r) => keys(r.outcomes))));
    order.push(...[...all.keys()].filter((k) => !seen.has(k)));
    const out = order.map((k) => all.get(k)!);
    orderCache.set(typeId, out);
    return out;
  }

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
        if (on.length === 0) return !selection.noRecord && passes(activity.id, way, { record: true, roleIds });
        const paths = testedPaths(typeId, [ownCondition(activity.id), way.condition]);
        const relevant = on.filter(([type]) => type === typeId || paths.has(type));
        if (relevant.length === 0) return false;
        return combinations(relevant).some((chosen) => assumptions(paths, typeId, chosen).some((statuses) => passes(activity.id, way, { record: true, statuses, roleIds })));
      }));
      if (could) out.add(activity.id);
    }
    return out;
  }

  // ── The condition column ───────────────────────────────────────────────────

  function shorter(all: (string | null)[], pass: (string | null)[]): ShortList {
    const fail = all.filter((x) => !pass.includes(x));
    return fail.length < pass.length ? { not: true, names: fail } : { not: false, names: pass };
  }

  function condition(workflowId: string, activityId: string): ConditionSummary {
    const activity = activityById.get(activityId)!;
    const conditions = [ownCondition(activityId), itemCondition(workflowId, activityId)];
    const both = (known: Known) => conditions.every((c) => couldPass(c, known));
    const record = !isCreate(activity);
    const statuses = new Map<string, ConditionSummary['statuses'][number]>();
    const everything = new Map<string, Status>();
    if (record) {
      for (const typeId of typesIn(workflowId, activityId)) {
        for (const [type, paths] of testedPaths(typeId, conditions)) {
          const all = inOrder(type);
          const pass = all.filter((s) => paths.some((path) => both({ record, statuses: new Map([[path, s]]) })));
          statuses.set(type, { typeId: type, typeName: typeName(type), own: type === typeId, list: shorter(all, pass) });
          for (const path of paths) everything.set(path, null);
        }
      }
    }
    const named = new Set(conditions.flatMap((c) => [...factsOf(c).roleIds].map((r) => r.toLowerCase())));
    const pass = roles.filter((r) => both({ record, roleIds: [r.id] }));
    // What passes for any status, or any role, is not worth a mention.
    const says = (l: ShortList) => !l.not || l.names.length > 0;
    const byRole = shorter(roles.map((r) => r.name), pass.map((r) => r.name));
    const byStatus = [...statuses.values()].filter((s) => says(s.list));
    const shown = byStatus.length > 0 || (named.size > 0 && says(byRole));
    return {
      never: !both({ record }),
      statuses: byStatus,
      roles: named.size > 0 && says(byRole) ? byRole : null,
      more: (!shown && conditions.some((c) => factsOf(c).statusPaths.size > 0 || factsOf(c).roleIds.size > 0)) || conditions.some((c) => dependsOnMore(c, { record, statuses: everything, roleIds: [] })),
    };
  }

  // ── Before and after ───────────────────────────────────────────────────────

  /** A change of one type's status: what it was, and what it now may be. */
  interface Step { typeId: string; before: Status | undefined | 'none'; after: Status | undefined; pointed: boolean }

  const could = (workflowId: string, activityId: string, known: Known) =>
    everyWay(workflowId, activityId).some((way) => passes(activityId, way, known));

  /** Whether an activity on `typeId` could run with `about`'s status so: on the
   *  record itself, or on one pointing to it. Null when it does not look. */
  function couldWith(workflowId: string, activityId: string, typeId: string, about: string, status: Status | undefined): boolean | null {
    const at = (path: string): Known => ({ record: true, statuses: status === undefined ? undefined : new Map([[path, status]]) });
    if (typeId === about) return could(workflowId, activityId, at(''));
    let looks = false;
    for (const way of everyWay(workflowId, activityId)) {
      for (const path of testedPaths(typeId, [ownCondition(activityId), way.condition]).get(about) ?? []) {
        looks = true;
        if (passes(activityId, way, at(path))) return true;
      }
    }
    return looks ? false : null;
  }

  function stepsOf(workflowId: string, activityId: string): { steps: Step[]; incomplete: boolean } {
    const activity = activityById.get(activityId)!;
    const steps: Step[] = [];
    let incomplete = false;
    const add = (typeId: string, before: Step['before'], o: StatusOutcomes) => {
      if (o.unknown.size > 0) incomplete = true;
      for (const s of o.values.values()) steps.push({ typeId, before, after: s, pointed: true });
      if (o.unchanged && before !== 'none') steps.push({ typeId, before, after: before, pointed: true });
    };
    for (const typeId of ownTypes(activityId).length > 0 ? ownTypes(activityId) : [null]) {
      const effects = hooks.effects(activityId, typeId);
      if (effects.unidentified === 'status') incomplete = true;
      if (typeId !== null && effects.ownDeleted !== 'yes') {
        const tracked = hasStatus(typeId);
        if (isCreate(activity)) {
          if (tracked) add(typeId, 'none', effects.own);
          else steps.push({ typeId, before: 'none', after: undefined, pointed: false });
        } else if (tracked && statusesOf(typeId).length > 0) {
          for (const s of statusesOf(typeId)) {
            if (could(workflowId, activityId, { record: true, statuses: new Map([['', s]]) })) add(typeId, s, effects.own);
          }
        } else if (could(workflowId, activityId, { record: true })) {
          steps.push({ typeId, before: undefined, after: undefined, pointed: false });
        }
      }
      for (const r of effects.created) {
        if (hasStatus(r.typeId)) add(r.typeId, 'none', r.outcomes);
        else steps.push({ typeId: r.typeId, before: 'none', after: undefined, pointed: false });
      }
      for (const r of effects.changed) {
        if (r.outcomes.unknown.size > 0) incomplete = true;
        for (const after of r.outcomes.values.values()) {
          const others = statusesOf(r.typeId).filter((s) => statusKey(s) !== statusKey(after));
          for (const before of others.length > 0 ? others : [after]) steps.push({ typeId: r.typeId, before, after, pointed: true });
        }
      }
    }
    return { steps, incomplete };
  }

  const followCache = new Map<string, Followers>();
  function follow(workflowId: string, activityId: string): Followers {
    // Only a page's list with no operation chosen changes the ways in.
    const scope = apps === null && typesUsing(workflowId).length === 0 ? workflowId : '';
    const key = `${scope}|${activityId}`;
    const held = followCache.get(key);
    if (held) return held;
    const { steps, incomplete } = stepsOf(workflowId, activityId);
    const list: Follower[] = [];
    for (const next of nonGets) {
      if (isCreate(next)) continue; // a create starts a record of its own
      let possible = false, made = false;
      for (const typeId of ownTypes(next.id)) {
        for (const step of steps) {
          if (made) break;
          if (typeId !== step.typeId && !step.pointed) continue;
          if (couldWith(workflowId, next.id, typeId, step.typeId, step.after) !== true) continue;
          possible = true;
          // A record just created could take nothing before; for one pointing
          // to it, there was nothing to point to, which reads as Blank.
          made = step.before === 'none'
            ? typeId === step.typeId || couldWith(workflowId, next.id, typeId, step.typeId, null) !== true
            : couldWith(workflowId, next.id, typeId, step.typeId, step.before) !== true;
        }
      }
      if (possible) list.push({ activityId: next.id, madePossible: made });
    }
    const result = { list, incomplete };
    followCache.set(key, result);
    return result;
  }

  function predecessors(workflowId: string, activityId: string): Followers {
    const list: Follower[] = [];
    let incomplete = false;
    if (isGet(activityById.get(activityId)!) || isCreate(activityById.get(activityId)!)) return { list, incomplete };
    for (const a of nonGets) {
      const f = follow(workflowId, a.id);
      const hit = f.list.find((x) => x.activityId === activityId);
      if (hit) list.push({ activityId: a.id, madePossible: hit.madePossible });
      else if (f.incomplete && ownTypes(a.id).some((t) => ownTypes(activityId).includes(t))) incomplete = true;
    }
    return { list, incomplete };
  }

  // ── Who, and what starts it ────────────────────────────────────────────────

  const starters = new Map<string, string[]>();
  for (const a of nonGets) {
    const hook = readHook(a.after_hook);
    if (hook.kind !== 'read' || a.record_map === 'DELETE') continue;
    for (const id of new Set(hooks.startsActivities(hook.script.body))) starters.set(id, [...(starters.get(id) ?? []), a.id]);
  }

  function offeredBy(activityId: string): WayOffered[] {
    const activity = activityById.get(activityId)!;
    const types = ownTypes(activityId).length > 0 ? ownTypes(activityId) : [null];
    return appWays(activityId).map((way) => ({
      app: way.app!,
      roles: way.app!.roleIds.map((roleId) => {
        const name = roles.find((r) => r.id === roleId)?.name ?? roleId;
        const readable = types.filter((t) => admits(activityId, t, way, [roleId]));
        if (readable.length === 0) return { roleId, name, can: false, reason: `cannot read ${types.map((t) => typeName(t!)).join(' or ')}` };
        if (!passes(activityId, way, { record: !isCreate(activity), roleIds: [roleId] })) return { roleId, name, can: false, reason: 'its condition rules it out' };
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
      statuses: inOrder(typeId).filter((s) => facts.set.has(statusKey(s)) && !moves(s)),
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
            else if (!facts.set.has(statusKey(status))) add('status-never-set', `its condition names the ${typeName(at!)} status “${status}”, which nothing sets`);
          }
        }
        for (const id of factsOf(c).roleIds) if (!roleIds.has(id.toLowerCase())) add('unknown-role', `its condition names the role “${id}”, which the solution does not have`);
      }

      const started = (starters.get(a.id) ?? []).length > 0;
      if (!isGet(a) && !started) {
        const lists_ = model.workflows.filter((w) => lists(w.id, a.id)).map((w): Way => ({ app: null, condition: itemCondition(w.id, a.id) }));
        const all = ownTypes(a.id).length > 0 ? ownTypes(a.id) : [null];
        const tracked = (t: string | null): t is string => t !== null && !isCreate(a) && statusesOf(t).length > 0;
        const uncertain = all.filter((t) => tracked(t) && statusFacts.get(t)!.unknown) as string[];
        const can = all.some((t) => lists_.some((way) => (tracked(t)
          ? statusesOf(t).filter((s) => statusFacts.get(t)!.set.has(statusKey(s))).some((s) => passes(a.id, way, { record: true, statuses: new Map([['', s]]) }))
          : passes(a.id, way, { record: !isCreate(a) }))));
        if (uncertain.length > 0) uncertain.forEach((t) => skipped.add(t));
        else if (!can) add('nobody-can', 'its conditions can never pass, in any workflow that lists it');
        if (apps !== null && typesUsing(workflowId).length > 0 && appWays(a.id).length === 0) add('no-app', 'no app in this operation offers it');
      }

      if (ownCondition(a.id).kind === 'unreadable') add('unreadable', 'its condition cannot be read');
      if (itemCondition(workflowId, a.id).kind === 'unreadable') add('unreadable', 'this workflow’s condition on it cannot be read');
      if (readHook(a.before_hook).kind === 'unreadable') add('unreadable', 'its before hook cannot be read');
      if (readHook(a.after_hook).kind === 'unreadable') add('unreadable', 'its after hook cannot be read');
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
    statuses: (workflowId) => involved(workflowId).map((typeId) => ({ typeId, typeName: typeName(typeId), statuses: inOrder(typeId) })),
    roles: (workflowId) => roles.map((r) => ({
      roleId: r.id,
      name: r.name,
      count: activitiesOf(workflowId).filter((a) => [ownCondition(a.id), itemCondition(workflowId, a.id)].some((c) => [...factsOf(c).roleIds].some((id) => id.toLowerCase() === r.id.toLowerCase()))).length,
    })),
    hasCreates: (workflowId) => activitiesOf(workflowId).some(isCreate),
    listed,
    condition,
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
    functionsCalled(activityId) {
      const a = activityById.get(activityId)!;
      const names = new Set<string>();
      const take = (node: unknown) => hooks.functionsCalled(node).forEach((n) => names.add(n));
      for (const hook of [a.before_hook, a.after_hook]) { const r = readHook(hook); if (r.kind === 'read') take(r.script.body); }
      const conditions = model.workflows.filter((w) => lists(w.id, activityId)).map((w) => itemCondition(w.id, activityId));
      for (const c of [ownCondition(activityId), readCondition(joinScript(a.returns)), ...conditions]) if (c.kind === 'read') take(c.expr);
      return (model.functions ?? []).filter((f) => names.has(f.name.toLowerCase())).map((f) => f.name);
    },
    offeredBy,
    startedBy: (activityId) => starters.get(activityId) ?? [],
    successors: (workflowId, activityId) => (isGet(activityById.get(activityId)!) ? { list: [], incomplete: false } : follow(workflowId, activityId)),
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
        if (isGet(a)) continue;
        for (const typeId of typesIn(workflowId, a.id)) {
          for (const r of hooks.effects(a.id, typeId).created) if (!types.includes(r.typeId)) creates.set(`${a.id}|${r.typeId}`, { activityId: a.id, typeId: r.typeId, certain: r.certain });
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
