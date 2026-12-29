// Reading what an activity does without running it (docs/WORKFLOW_VIEWER.md
// §4.5): the status it leaves, the records it creates, changes and deletes, and
// the activities it starts.
//
// The after hook is followed statement by statement over a small picture of the
// records it touches. A branch is followed both ways and the two pictures are
// joined, so "may" is simply more than one possible status. What cannot be
// followed is recorded as not known, never dropped.

import { parseExpression, parseFunction, parseScript } from '@fluxus/dsl';
import type { Call, Expr, Script, Stmt } from '@fluxus/dsl';
import type { ActivityRawDef, AttributeDef, AttributeUsageDef, RecordTypeDef, SolutionModel } from './types';
import { joinScript, shortName } from './bridge';
import { attributeFieldRef } from './attributeTypes';
import { walkCalls } from './formGets';
import { mergeUsage } from './memoryAdapter';
import { recordTypesByActivity } from './activityPool';
import { pathOf, statusKey } from './conditionReading';
import type { Status } from './conditionReading';

/** Why a status is not known: a script works it out, a form offers choices
 *  that cannot be read, or the hook itself cannot be read. */
export type UnknownStatus = 'script' | 'form' | 'unreadable';

/** The statuses a record may be left at. */
export interface StatusOutcomes {
  /** By `statusKey`, holding the text as written. */
  values: Map<string, Status>;
  /** It may also be left as it was. */
  unchanged: boolean;
  unknown: Set<UnknownStatus>;
}

export interface TouchedRecord {
  typeId: string;
  outcomes: StatusOutcomes;
  /** False when it only may happen. */
  certain: boolean;
}

export interface ActivityEffects {
  /** What happens to the record it runs on, or the one a create makes. */
  own: StatusOutcomes;
  ownDeleted: 'no' | 'may' | 'yes';
  created: TouchedRecord[];
  /** Other records whose status it sets. `path` is how its own record points
   *  to one, when it does and it is the only one of its type. */
  changed: (TouchedRecord & { path?: string })[];
  deleted: { typeId: string; certain: boolean }[];
  started: { activityId: string; certain: boolean }[];
  /** It changes a record that cannot be worked out: `status` when that change
   *  may be to a status, `other` when it is certainly not. */
  unidentified: 'no' | 'other' | 'status';
}

/** A hook's text; `unreadable` when stored in a shape that is not text. */
export type ReadHook = { kind: 'none' } | { kind: 'unreadable'; source: string } | { kind: 'read'; source: string; script: Script };

export function readHook(hook: unknown): ReadHook {
  if (hook === null || hook === undefined) return { kind: 'none' };
  // Text is checked first: `parseScript` reads any other shape as an empty
  // script, without complaint.
  const isText = typeof hook === 'string' || (Array.isArray(hook) && hook.every((l) => typeof l === 'string'));
  if (!isText) return { kind: 'unreadable', source: JSON.stringify(hook, null, 2) };
  const source = joinScript(hook as string | string[])!;
  if (source.trim() === '') return { kind: 'none' };
  try {
    return { kind: 'read', source, script: parseScript(source) };
  } catch {
    return { kind: 'unreadable', source };
  }
}

const outcomes = (values: Status[] = [], unchanged = false, unknown: UnknownStatus[] = []): StatusOutcomes => ({
  values: new Map(values.map((v) => [statusKey(v), v])), unchanged, unknown: new Set(unknown),
});

function joinOutcomes(a: StatusOutcomes, b: StatusOutcomes): StatusOutcomes {
  return { values: new Map([...b.values, ...a.values]), unchanged: a.unchanged || b.unchanged, unknown: new Set([...a.unknown, ...b.unknown]) };
}

const blankToNull = (text: string): Status => (text.trim() === '' ? null : text);

// ── The picture ──────────────────────────────────────────────────────────────

type SlotKind = 'own' | 'created' | 'other';

interface Slot {
  typeId: string | null;
  kind: SlotKind;
  status: StatusOutcomes;
  /** A status was set on it, on some path. */
  set: boolean;
  deleted: 'no' | 'may' | 'yes';
  certain: boolean;
}

/** What an expression holds, as far as this reader follows. */
type Val =
  | { k: 'record'; slot: string; typeId: string | null }
  | { k: 'status'; outcomes: StatusOutcomes }
  | { k: 'object'; entries: Map<string, Val> }
  | { k: 'unknown' };

const UNKNOWN: Val = { k: 'unknown' };

interface Picture {
  slots: Map<string, Slot>;
  vars: Map<string, Val>;
  started: Map<string, boolean>;
  /** Types it creates a record of, whichever way it goes. */
  creates: Set<string>;
  unidentified: ActivityEffects['unidentified'];
}

const worst = (a: Picture['unidentified'], b: Picture['unidentified']): Picture['unidentified'] =>
  (a === 'status' || b === 'status' ? 'status' : a === 'other' || b === 'other' ? 'other' : 'no');

const copy = (p: Picture): Picture => ({
  slots: new Map([...p.slots].map(([k, s]) => [k, { ...s }])), vars: new Map(p.vars), started: new Map(p.started), creates: new Set(p.creates), unidentified: p.unidentified,
});

function joinDeleted(a: Slot['deleted'], b: Slot['deleted']): Slot['deleted'] {
  return a === b ? a : 'may';
}

function join(a: Picture | null, b: Picture | null): Picture | null {
  if (!a || !b) return a ?? b;
  const slots = new Map<string, Slot>();
  for (const key of new Set([...a.slots.keys(), ...b.slots.keys()])) {
    const x = a.slots.get(key), y = b.slots.get(key);
    if (x && y) {
      slots.set(key, { ...x, status: joinOutcomes(x.status, y.status), set: x.set || y.set, deleted: joinDeleted(x.deleted, y.deleted), certain: x.certain && y.certain });
    } else {
      // Touched on one path only. A record created there exists only there;
      // any other was simply left alone on the other path.
      const s = (x ?? y)!;
      slots.set(key, s.kind === 'created'
        ? { ...s, certain: false }
        : { ...s, certain: false, status: joinOutcomes(s.status, outcomes([], true)), deleted: joinDeleted(s.deleted, 'no') });
    }
  }
  const vars = new Map<string, Val>();
  for (const [name, x] of a.vars) {
    const y = b.vars.get(name);
    if (!y) continue;
    vars.set(name, x === y || (x.k === 'record' && y.k === 'record' && x.slot === y.slot) ? x
      : x.k === 'status' && y.k === 'status' ? { k: 'status', outcomes: joinOutcomes(x.outcomes, y.outcomes) } : UNKNOWN);
  }
  const started = new Map<string, boolean>();
  for (const id of new Set([...a.started.keys(), ...b.started.keys()])) started.set(id, a.started.get(id) === true && b.started.get(id) === true);
  const creates = new Set([...a.creates].filter((typeId) => b.creates.has(typeId)));
  return { slots, vars, started, creates, unidentified: worst(a.unidentified, b.unidentified) };
}

// ── The reader ───────────────────────────────────────────────────────────────

const WRITES = new Set(['create', 'update', 'delete', 'addactivity']);
/** Chain steps that answer records of the type they started from. */
const SAME_RECORDS = new Set(['where', 'orderby', 'top', 'first']);

/** The activity whose hook is being followed: a started one has its own. */
interface Frame {
  activity: ActivityRawDef;
  own: Val;
  /** Values a hook passed (`addActivity`); null for a person's form,
   *  'unknown' when they cannot be followed. */
  passed: Map<string, Val> | 'unknown' | null;
  /** Keeps records apart when one hook is followed inside another. */
  prefix: string;
  /** Pictures at an early `return`. */
  exits: Picture[];
  chain: ReadonlySet<string>;
}

export interface HookReader {
  /** What an activity does, run on a record of `typeId` (null: an app's own). */
  effects(activityId: string, typeId: string | null): ActivityEffects;
  /** The named functions a script calls, and those they call. */
  functionsCalled(node: unknown): string[];
  /** Whether a script, or a function it calls, contains `fail(…)`. */
  canRefuse(node: unknown): boolean;
  /** A function's text parses. */
  functionReads(name: string): boolean;
  /** Activity ids a script starts, functions included. */
  startsActivities(node: unknown): string[];
}

export function createHookReader(model: SolutionModel): HookReader {
  const typeById = new Map<string, RecordTypeDef>(model.recordTypes.map((t) => [t.id, t]));
  const typeByShort = new Map(model.recordTypes.map((t) => [shortName(t.id).toLowerCase(), t.id]));
  const activityById = new Map(model.activities.map((a) => [a.id, a]));
  const attributeByKey = new Map<string, AttributeDef>(model.attributes.map((a) => [a.key.toLowerCase(), a]));
  const typesOf = recordTypesByActivity(model);

  const functionBodies = new Map<string, Stmt[] | null>();
  for (const fn of model.functions ?? []) {
    let body: Stmt[] | null = null;
    try { body = parseFunction(joinScript(fn.body) ?? '').body; } catch { /* a save reports it */ }
    functionBodies.set(fn.name.toLowerCase(), body);
  }

  const statusField = (typeId: string | null) => (typeId ? typeById.get(typeId)?.custom_fields.find((f) => f.key.toLowerCase() === 'status') : undefined);
  const defaultStatus = (typeId: string): Status => blankToNull(String(statusField(typeId)?.default ?? ''));

  /** Visit every call a script makes, the functions it calls included. */
  function eachCall(node: unknown, visit: (call: Call) => void, onFunction?: (name: string) => void): void {
    const seen = new Set<string>();
    const go = (n: unknown) => walkCalls(n, (call) => {
      visit(call);
      if (call.callee.kind !== 'ident') return;
      const name = call.callee.name.toLowerCase();
      const body = functionBodies.get(name);
      if (body === undefined || seen.has(name)) return;
      seen.add(name);
      onFunction?.(name);
      if (body) go(body);
    });
    go(node);
  }

  const writesRecords = (name: string): boolean => {
    let writes = false;
    if (functionBodies.get(name) === null) return true; // it cannot be read, so it may
    eachCall(functionBodies.get(name) ?? [], (c) => { if (c.callee.kind === 'member' && WRITES.has(c.callee.name)) writes = true; });
    return writes;
  };

  /** The record type a field leads to: a reference, or records pointing back. */
  function follow(typeId: string | null, field: string): string | null {
    const type = typeId ? typeById.get(typeId) : undefined;
    if (!type) return null;
    const own = type.custom_fields.find((f) => f.key.toLowerCase() === field);
    if (own) return own.type === 'fk_ref' ? own.fk_record_type ?? null : null;
    const source = typeByShort.get(field);
    return source && typeById.get(source)!.custom_fields.some((f) => f.type === 'fk_ref' && f.fk_record_type === typeId) ? source : null;
  }

  /** The values an attribute can give a status. */
  function attributeOutcomes(usage: AttributeUsageDef, def: AttributeDef | undefined): StatusOutcomes {
    const used: Partial<AttributeDef> = def ? mergeUsage(def, usage) : usage;
    const { source } = used;
    if (source) {
      try {
        const expr = parseExpression(source);
        if (expr.kind === 'string') return outcomes([blankToNull(expr.value)]);
        if (expr.kind === 'null') return outcomes([null]);
      } catch { /* not known, below */ }
      return outcomes([], false, ['script']);
    }
    // Hidden or waived, it is not sent and the field is left alone; optional,
    // it can be sent empty and the field is cleared.
    const base = outcomes(used.required ? [] : [null], !!used.show_condition || !!used.can_waive);
    const config = def?.type_config;
    if (config?.datasource && !config.multi) {
      try {
        const expr = parseExpression(config.datasource);
        const key = (config.key_field ?? 'id').toLowerCase();
        if (expr.kind === 'list') {
          const stored = expr.items.map((item) => (item.kind === 'object' ? item.entries.find((e) => e.key.toLowerCase() === key)?.value : item));
          if (stored.every((v) => v?.kind === 'string')) {
            return joinOutcomes(outcomes(stored.map((v) => blankToNull((v as { value: string }).value))), base);
          }
        }
      } catch { /* not known, below */ }
    }
    return joinOutcomes(outcomes([], false, ['form']), base);
  }

  /** Form values a script assigns to (`attributes.x = …`), which are not then
   *  what the form sent. */
  const assignedCache = new Map<unknown, Set<string>>();
  function assignedAttributes(source: unknown): Set<string> {
    const held = assignedCache.get(source);
    if (held) return held;
    const names = new Set<string>();
    const go = (body: Stmt[]) => {
      for (const s of body) {
        if (s.kind === 'assign' && s.target.kind === 'member' && pathOf(s.target.object) === 'attributes') names.add(s.target.name.toLowerCase());
        if (s.kind === 'if') { go(s.then); go(s.else ?? []); }
        if (s.kind === 'foreach') go(s.body);
      }
    };
    const hook = readHook(source);
    if (hook.kind === 'read') go(hook.script.body);
    assignedCache.set(source, names);
    return names;
  }

  const usageOf = (activity: ActivityRawDef, key: string): AttributeUsageDef | undefined =>
    activity.attributes.find((u): u is AttributeUsageDef => 'attribute_ref' in u && u.attribute_ref.toLowerCase() === key);

  const asOutcomes = (v: Val | undefined): StatusOutcomes => (v?.k === 'status' ? v.outcomes : outcomes([], false, ['script']));

  /** What the form writes to the status field, or null when it writes none. */
  function formOutcomes(frame: Frame): StatusOutcomes | null {
    if (frame.activity.record_map !== 'CREATE' && frame.activity.record_map !== 'UPDATE') return null;
    // An attribute fills the field with exactly its key, capitals included.
    const key = statusField(frame.own.k === 'record' ? frame.own.typeId : null)?.key ?? 'status';
    const usage = frame.activity.attributes.find((u): u is AttributeUsageDef => 'attribute_ref' in u && u.attribute_ref === key);
    if (!usage) return null;
    if (frame.passed === 'unknown' || assignedAttributes(frame.activity.before_hook).has('status')) return outcomes([], false, ['script']);
    if (frame.passed) {
      const passed = frame.passed.get('status');
      return passed ? asOutcomes(passed) : null;
    }
    return attributeOutcomes(usage, model.attributes.find((a) => a.key === key));
  }

  // ── Expressions ────────────────────────────────────────────────────────────

  function slotOf(p: Picture, key: string, typeId: string | null): Val {
    if (!p.slots.has(key)) p.slots.set(key, { typeId, kind: 'other', status: outcomes([], true), set: false, deleted: 'no', certain: true });
    return { k: 'record', slot: key, typeId };
  }

  function value(expr: Expr, p: Picture, frame: Frame): Val {
    switch (expr.kind) {
      case 'string': return { k: 'status', outcomes: outcomes([blankToNull(expr.value)]) };
      case 'null': return { k: 'status', outcomes: outcomes([null]) };
      case 'ident': return p.vars.get(expr.name) ?? UNKNOWN;
      case 'object': return { k: 'object', entries: new Map(expr.entries.map((e) => [e.key.toLowerCase(), value(e.value, p, frame)])) };
      case 'member': return member(expr.object, expr.name, p, frame);
      case 'index': value(expr.index, p, frame); return value(expr.object, p, frame);
      case 'call': return call(expr, p, frame);
      case 'list': expr.items.forEach((e) => value(e, p, frame)); return UNKNOWN;
      case 'unary': value(expr.operand, p, frame); return UNKNOWN;
      case 'binary': value(expr.left, p, frame); value(expr.right, p, frame); return UNKNOWN;
      default: return UNKNOWN;
    }
  }

  function member(object: Expr, name: string, p: Picture, frame: Frame): Val {
    const root = pathOf(object);
    if (root === 'context' && name === 'record') return frame.own;
    if (root === 'records') {
      const typeId = typeByShort.get(name);
      return typeId ? { k: 'record', slot: `${frame.prefix}records.${name}@${object.pos.line}:${object.pos.col}`, typeId } : UNKNOWN;
    }
    if (root === 'attributes') {
      if (frame.passed === 'unknown' || [frame.activity.before_hook, frame.activity.after_hook].some((h) => assignedAttributes(h).has(name))) return UNKNOWN;
      if (frame.passed) return frame.passed.get(name) ?? UNKNOWN;
      const def = attributeByKey.get(name);
      if (def?.type === 'reference') {
        const lands = attributeFieldRef(def.type_config as Record<string, unknown> | undefined);
        const typeId = lands ? follow(lands.typeId, lands.fieldKey.toLowerCase()) : def.type_config?.fk_record_type ?? null;
        return typeId ? { k: 'record', slot: `${frame.prefix}attributes.${name}`, typeId } : UNKNOWN;
      }
      const usage = usageOf(frame.activity, name);
      if (!usage) return UNKNOWN;
      // Hidden or waived, a script reads it as blank.
      const { unchanged, ...given } = attributeOutcomes(usage, def);
      return { k: 'status', outcomes: joinOutcomes({ ...given, unchanged: false }, outcomes(unchanged ? [null] : [])) };
    }
    const held = value(object, p, frame);
    if (held.k === 'object') return held.entries.get(name) ?? UNKNOWN;
    if (held.k !== 'record') return UNKNOWN;
    if (name === 'first') return held;
    const typeId = follow(held.typeId, name);
    return typeId ? { k: 'record', slot: `${held.slot}.${name}`, typeId } : UNKNOWN;
  }

  function call(expr: Call, p: Picture, frame: Frame): Val {
    const args = () => expr.args.map((a) => value(a.value, p, frame));
    if (expr.callee.kind === 'ident') {
      const name = expr.callee.name.toLowerCase();
      const held = args();
      if (name === 'iif' && held[1]?.k === 'status' && held[2]?.k === 'status') {
        return { k: 'status', outcomes: joinOutcomes(held[1].outcomes, held[2].outcomes) };
      }
      if (functionBodies.has(name) && writesRecords(name)) loseTrack(p, frame);
      return UNKNOWN;
    }
    if (expr.callee.kind !== 'member') return UNKNOWN;
    const { name, object } = expr.callee;
    if (!WRITES.has(name)) {
      const held = value(object, p, frame);
      // A filter's bare names are fields of the row, not values of ours.
      if (SAME_RECORDS.has(name) && held.k === 'record') return held;
      args();
      return UNKNOWN;
    }

    const target = value(object, p, frame);
    const held = args();
    if (target.k !== 'record') {
      // `services.users.add` and the like are not record writes, and neither
      // name here belongs to a service: the target is a record we lost.
      const literal = name === 'update' && held[0]?.k === 'object' && !held[0].entries.has('status');
      if (!pathOf(object)?.startsWith('services.')) p.unidentified = worst(p.unidentified, literal || name === 'delete' ? 'other' : 'status');
      return UNKNOWN;
    }
    const at = `${expr.pos.line}:${expr.pos.col}`;

    if (name === 'create') {
      const fields = held[0];
      const status = fields?.k === 'object' ? fields.entries.get('status') : undefined;
      const key = `${frame.prefix}create@${at}`;
      p.creates.add(target.typeId!);
      p.slots.set(key, {
        typeId: target.typeId, kind: 'created', set: true, deleted: 'no', certain: true,
        status: !statusField(target.typeId) ? outcomes() : status ? asOutcomes(status) : fields && fields.k !== 'object' ? outcomes([], false, ['script']) : outcomes([defaultStatus(target.typeId!)]),
      });
      return { k: 'record', slot: key, typeId: target.typeId };
    }
    if (name === 'delete') {
      slotOf(p, target.slot, target.typeId);
      p.slots.get(target.slot)!.deleted = 'yes';
      if (target.typeId) p.creates.delete(target.typeId); // it may be the one created
      return UNKNOWN;
    }
    if (name === 'update') {
      const fields = held[0];
      const status = fields?.k === 'object' ? fields.entries.get('status') : undefined;
      if (status || fields?.k !== 'object') {
        slotOf(p, target.slot, target.typeId);
        const slot = p.slots.get(target.slot)!;
        slot.status = asOutcomes(status);
        slot.set = true;
      }
      return target;
    }
    return start(expr, target, held, p, frame);
  }

  /** `r.addActivity('act_…', { … })`: what that activity does, done here. */
  function start(expr: Call, target: Val & { k: 'record' }, held: Val[], p: Picture, frame: Frame): Val {
    const first = expr.args[0]?.value;
    const activity = first?.kind === 'string' ? activityById.get(first.value) : undefined;
    if (!activity) { p.unidentified = 'status'; return UNKNOWN; }
    p.started.set(activity.id, true);
    if (frame.chain.has(activity.id)) return target; // refused when it runs
    const passed = !held[1] ? new Map<string, Val>() : held[1].k === 'object' ? held[1].entries : 'unknown';
    const prefix = `${frame.prefix}${activity.id}@${expr.pos.line}:${expr.pos.col}/`;
    let own: Val = target;
    if (activity.record_map === 'CREATE') {
      const typeId = typesOf.get(activity.id)?.[0] ?? null;
      if (typeId) p.creates.add(typeId);
      own = { k: 'record', slot: `${prefix}own`, typeId };
      p.slots.set(`${prefix}own`, { typeId, kind: 'created', status: outcomes([], true), set: true, deleted: 'no', certain: true });
    } else {
      slotOf(p, target.slot, target.typeId);
    }
    const after = run({ activity, own, passed, prefix, exits: [], chain: new Set([...frame.chain, activity.id]) }, p);
    if (after) Object.assign(p, { ...after, vars: p.vars });
    return own;
  }

  /** A function changes records, and functions are not followed. */
  function loseTrack(p: Picture, frame: Frame): void {
    p.unidentified = 'status';
    if (frame.own.k !== 'record') return;
    const slot = p.slots.get(frame.own.slot);
    if (slot) {
      slot.status = joinOutcomes(slot.status, outcomes([], false, ['script']));
      slot.set = true;
    }
  }

  // ── Statements ─────────────────────────────────────────────────────────────

  const isFail = (e: Expr) => e.kind === 'call' && e.callee.kind === 'ident' && e.callee.name === 'fail';

  const restore = (p: Picture, name: string, outer: Val | undefined) => {
    if (outer) p.vars.set(name, outer);
    else p.vars.delete(name);
  };

  /** Follow a block; null when no path reaches its end. A `let` in it lasts to
   *  its end, and hides an outer variable of that name until then. */
  function statements(body: Stmt[], start: Picture, frame: Frame): Picture | null {
    const hidden = new Map<string, Val | undefined>();
    const end = follows(body, start, frame, hidden);
    if (end) for (const [name, outer] of hidden) restore(end, name, outer);
    return end;
  }

  function follows(body: Stmt[], start: Picture, frame: Frame, hidden: Map<string, Val | undefined>): Picture | null {
    let p: Picture | null = start;
    for (const s of body) {
      if (!p) return null;
      switch (s.kind) {
        case 'let': {
          const v = value(s.value, p, frame);
          if (!hidden.has(s.name)) hidden.set(s.name, p.vars.get(s.name));
          p.vars.set(s.name, v);
          break;
        }
        case 'assign': {
          const v = value(s.value, p, frame);
          if (s.target.kind === 'ident') p.vars.set(s.target.name, v);
          // Changing an object is not followed, and two variables may hold the
          // same one: from here on, none of them is known.
          else for (const [name, held] of p.vars) if (held.k === 'object') p.vars.set(name, UNKNOWN);
          break;
        }
        case 'if': {
          value(s.cond, p, frame);
          const other = copy(p);
          p = join(statements(s.then, p, frame), statements(s.else ?? [], other, frame));
          break;
        }
        case 'foreach': {
          const list = value(s.source, p, frame);
          // Twice, so a variable the loop changes is seen changed. Zero times
          // is always possible.
          for (let turn = 0; turn < 2; turn++) {
            const inside = copy(p);
            inside.vars.set(s.name, list.k === 'record' ? list : UNKNOWN);
            const end = statements(s.body, inside, frame);
            if (end) restore(end, s.name, p.vars.get(s.name));
            p = join(p, end)!;
          }
          break;
        }
        case 'return':
          if (s.value) value(s.value, p, frame);
          frame.exits.push(p);
          return null;
        case 'queue': break; // a service call, after the save
        case 'exprstmt':
          if (isFail(s.expr)) return null; // nothing of this path is kept
          value(s.expr, p, frame);
          break;
      }
    }
    return p;
  }

  /** An activity's form, then its after hook. */
  function run(frame: Frame, p: Picture): Picture | null {
    if (frame.own.k === 'record') {
      const slot = p.slots.get(frame.own.slot);
      if (slot) {
        const form = formOutcomes(frame);
        if (form) {
          slot.status = form.unchanged ? joinOutcomes({ ...form, unchanged: false }, slot.status) : form;
          slot.set = true;
        }
        if (frame.activity.record_map === 'CREATE' && slot.status.unchanged) {
          slot.status = joinOutcomes({ ...slot.status, unchanged: false }, outcomes(!slot.typeId ? [null] : statusField(slot.typeId) ? [defaultStatus(slot.typeId)] : []));
        }
      }
    }
    // A delete ends before its after hook, and a GET has none.
    if (frame.activity.record_map === 'DELETE' || frame.activity.record_map === 'GET') return p;
    const hook = readHook(frame.activity.after_hook);
    if (hook.kind === 'unreadable') {
      const slot = frame.own.k === 'record' ? p.slots.get(frame.own.slot) : undefined;
      if (slot) slot.status = joinOutcomes(slot.status, outcomes([], false, ['unreadable']));
      p.unidentified = 'status';
      return p;
    }
    if (hook.kind === 'none') return p;
    const outer = p.vars;
    const end = statements(hook.script.body, { ...copy(p), vars: new Map() }, frame);
    const all = [end, ...frame.exits].reduce<Picture | null>((a, b) => join(a, b), null);
    return all && { ...all, vars: outer };
  }

  /** How the activity's own record points to each record it changes. Only where
   *  that is sure: the one record of its type changed, by a reference the hook
   *  does not itself move. */
  function pathsFrom(activity: ActivityRawDef, slots: [string, Slot][]): Map<Slot, string> {
    const paths = new Map<Slot, string>();
    const hook = readHook(activity.after_hook);
    if (hook.kind !== 'read') return paths;
    const moved = new Set<string>();
    let lost = false;
    eachCall(hook.script.body, (c) => {
      if (c.callee.kind !== 'member' || (c.callee.name !== 'update' && c.callee.name !== 'addactivity')) return;
      const fields = c.args[0]?.value;
      if (c.callee.name === 'update' && fields?.kind === 'object') fields.entries.forEach((e) => moved.add(e.key.toLowerCase()));
      else lost = true;
    });
    if (lost) return paths;
    for (const [key, slot] of slots) {
      if (!key.startsWith('own.') || slots.filter(([, s]) => s !== slot && s.kind === 'other' && s.typeId === slot.typeId).length > 0) continue;
      const path = key.slice('own.'.length);
      if (!path.split('.').some((step) => moved.has(step))) paths.set(slot, path);
    }
    return paths;
  }

  const cache = new Map<string, ActivityEffects>();
  function effects(activityId: string, typeId: string | null): ActivityEffects {
    const key = `${activityId}|${typeId ?? ''}`;
    const held = cache.get(key);
    if (held) return held;
    const activity = activityById.get(activityId)!;
    const p: Picture = { slots: new Map(), vars: new Map(), started: new Map(), creates: new Set(), unidentified: 'no' };
    p.slots.set('own', { typeId, kind: 'own', status: outcomes([], true), set: false, deleted: activity.record_map === 'DELETE' ? 'yes' : 'no', certain: true });
    const end = run({ activity, own: { k: 'record', slot: 'own', typeId }, passed: null, prefix: '', exits: [], chain: new Set([activityId]) }, p);
    // Every path fails: it never completes, so it leaves nothing.
    const slots = [...(end?.slots ?? new Map<string, Slot>()).entries()];
    const pathTo = pathsFrom(activity, slots);
    const own = end?.slots.get('own');
    const rest = slots.filter(([k, s]) => k !== 'own' && s.typeId !== null).map(([, s]) => s);
    // Created whichever way it goes, though no one `create` always runs: one
    // record, at any of their statuses.
    let created = rest.filter((s) => s.kind === 'created' && s.deleted !== 'yes');
    for (const typeId of end?.creates ?? []) {
      const of = created.filter((s) => s.typeId === typeId);
      if (of.length === 0 || of.some((s) => s.certain)) continue;
      created = [...created.filter((s) => s.typeId !== typeId), { ...of[0], certain: true, status: of.map((s) => s.status).reduce(joinOutcomes) }];
    }
    const touched = (s: Slot): TouchedRecord => ({ typeId: s.typeId!, outcomes: s.status, certain: s.certain });
    const result: ActivityEffects = {
      own: own?.status ?? outcomes(),
      ownDeleted: own?.deleted ?? 'no',
      created: created.map(touched),
      changed: rest.filter((s) => s.kind === 'other' && s.set && s.deleted !== 'yes').map((s) => ({ ...touched(s), path: pathTo.get(s) })),
      deleted: rest.filter((s) => s.kind !== 'created' && s.deleted !== 'no').map((s) => ({ typeId: s.typeId!, certain: s.deleted === 'yes' && s.certain })),
      started: [...(end?.started ?? [])].map(([id, certain]) => ({ activityId: id, certain })),
      unidentified: end?.unidentified ?? 'no',
    };
    cache.set(key, result);
    return result;
  }

  return {
    effects,
    functionsCalled(node) {
      const names: string[] = [];
      eachCall(node, () => {}, (n) => names.push(n));
      return names;
    },
    canRefuse(node) {
      let refuses = false;
      eachCall(node, (c) => { if (c.callee.kind === 'ident' && c.callee.name === 'fail') refuses = true; });
      return refuses;
    },
    functionReads: (name) => functionBodies.get(name.toLowerCase()) !== null,
    startsActivities(node) {
      const ids: string[] = [];
      eachCall(node, (c) => {
        const first = c.args[0]?.value;
        if (c.callee.kind === 'member' && c.callee.name === 'addactivity' && first?.kind === 'string') ids.push(first.value);
      });
      return ids;
    },
  };
}
