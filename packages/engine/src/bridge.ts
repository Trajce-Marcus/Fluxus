// Bridge between the SDM runtime and @fluxus/dsl: maps the config to the
// validator's DslSchema, the Store to the evaluator's RecordsHost, and builds
// EvalHosts for script execution. Scripts use short type names (records.assets),
// the store uses prefixed ids (rt_assets) — the bridge owns that translation.

import type { RunHandle } from './services/notify';
import { withModelTypes, resolvedCaptureLists } from './modelProjection';
import { DEFAULT_TIME_ZONE, FkPointer, PdfValue, dayOf, parseFunction, readMoment, servicesSchema, wholeDayOf, type DslRecord, type DslSchema, type EvalHost, type QueryExpr, type Quotas, type RecordQuery, type RecordsHost, type RecordsMutationHost, type ServiceModuleDef, type WriteThroughMutationHost } from '@fluxus/dsl';
import type {
  ActivityRawDef,
  AttributeDef,
  ClientActivityRawDef,
  ClientCustomFieldDef,
  ClientSolutionModel,
  ContextUser,
  SolutionModel,
  RecordInstance,
} from './types';
import type { Savepoint, WaitingStore } from './store';
import { mapMaybe, settle, type MaybePromise } from './maybe';
import { RecordAccessDeniedError } from './errors';
import { APPS_RECORD_TYPE, APPS_RECORD_TYPE_DEF } from './platformApps';

/**
 * `context.user` when no authenticated user is injected — the auth-unconfigured
 * posture (fresh clone, tests, local dev). roles [] so role expressions
 * evaluate uniformly either way.
 */
export const DEMO_USER: ContextUser = { id: 'demo', name: 'Demo User', email: null, roles: [] };

export const shortName = (rtId: string): string => rtId.replace(/^rt_/, '');
export const fullId = (short: string): string => `rt_${short}`;

/**
 * What to show a person for a custom field. `label` is optional and arrived
 * late (2026-08-09), so the key is the fallback — every field stored before it
 * has no label, and none of them should suddenly render blank. One helper so
 * that fallback is stated once instead of at each display site.
 */
export const fieldLabel = (field: ClientCustomFieldDef): string => field.label?.trim() || field.key;

/**
 * Scripts in the SDM JSON (hooks, function bodies) are canonically strings; an
 * array of lines is a hand-editing convenience, joined on load (DSL_SPEC §8).
 */
export function joinScript(script: string | string[] | null | undefined): string | null {
  if (script === null || script === undefined) return null;
  return Array.isArray(script) ? script.join('\n') : script;
}

/**
 * An activity's two hooks, joined, from a config of either grade — absent on
 * the client's grade (CLIENT_TRUST_BOUNDARY §2), where they read as null. The
 * one place that widens `ClientActivityRawDef` back to the full def, so the
 * assumption "hooks may simply not be here" is stated once instead of at every
 * hook-reading site.
 */
export function activityHooks(activity: ClientActivityRawDef): { before: string | null; after: string | null } {
  const full = activity as Partial<ActivityRawDef>;
  return { before: joinScript(full.before_hook), after: joinScript(full.after_hook) };
}

/**
 * Flatten an evaluation result to plain data. Expression results carry DSL
 * shapes — DslRecord (`{id, type, fields}`), FkPointer field values — and
 * every consumer outside the DSL is SDM-blind: a page component, and now a
 * GET activity's caller. Records flatten to `{ id, ...fields }`, pointers to
 * their raw id. Moved here from page-runtime when GET landed, so the server
 * and the page host shape results identically. A moment becomes the text it
 * would be saved as (OPERATION_TIME_ZONE §2.3).
 */
export function toComponentValue(value: unknown, timeZone: string): unknown {
  if (value instanceof FkPointer) return value.id;
  if (value instanceof Date) return dateText(value, timeZone);
  if (Array.isArray(value)) return value.map((v) => toComponentValue(v, timeZone));
  if (value !== null && typeof value === 'object') {
    const maybe = value as { id?: unknown; type?: unknown; fields?: unknown };
    if (typeof maybe.type === 'string' && maybe.fields !== null && typeof maybe.fields === 'object') {
      const flat: Record<string, unknown> = { id: maybe.id };
      for (const [k, v] of Object.entries(maybe.fields as Record<string, unknown>)) {
        flat[k] = toComponentValue(v, timeZone);
      }
      return flat;
    }
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, toComponentValue(v, timeZone)]),
    );
  }
  return value;
}

/** Named function sources for the evaluator/validator (bodies joined). */
export function resolveFunctions(config: ClientSolutionModel): string[] {
  return (config.functions ?? []).map((fn) => joinScript(fn.body) ?? '');
}

/**
 * Signature map for ValidateOptions.functions, parsed from the bodies.
 * Unparseable bodies are skipped — validateModel reports those.
 */
export function functionSignatures(config: ClientSolutionModel): Record<string, { params: string[] }> {
  const out: Record<string, { params: string[] }> = {};
  for (const fn of config.functions ?? []) {
    try {
      const decl = parseFunction(joinScript(fn.body) ?? '');
      out[decl.name] = { params: decl.params };
    } catch {
      // reported by validateModel
    }
  }
  return out;
}

/** A moment as stored text: `YYYY-MM-DD` when it is midnight in the operation's
 *  zone (matching hand-entered form values), the full moment otherwise. */
const dateText = (value: Date, timeZone: string): string => wholeDayOf(value, timeZone) ?? value.toISOString();

/** Script values → stored field values. Dates persist as strings (`dateText`). */
function serializeFieldValue(value: unknown, timeZone: string): unknown {
  // Never written anywhere (PDF_SERVICE §2.3) — the evaluator refuses first;
  // this is the last line, so a PDF cannot reach a record or its history.
  if (value instanceof PdfValue) throw new Error('A PDF cannot be stored in a field — pass it on to be saved as a file');
  if (value instanceof Date) return dateText(value, timeZone);
  if (Array.isArray(value)) return value.map((v) => serializeFieldValue(v, timeZone));
  if (value !== null && typeof value === 'object') {
    // Nested bags (composite attribute values) — serialize each cell
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, serializeFieldValue(v, timeZone)]));
  }
  return value;
}

export function serializeFields(fields: Record<string, unknown>, timeZone: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, serializeFieldValue(v, timeZone)]));
}

export function buildDslSchema(config: ClientSolutionModel, services: ServiceModuleDef[] = []): DslSchema {
  const types: DslSchema['types'] = {};
  for (const rt of config.recordTypes) {
    const fields: DslSchema['types'][string]['fields'] = {};
    for (const cf of rt.custom_fields) {
      fields[cf.key] = {
        type: cf.type,
        ...(cf.type === 'fk_ref' && cf.fk_record_type
          ? { fkTarget: shortName(cf.fk_record_type) }
          : {}),
      };
    }
    types[shortName(rt.id)] = { fields };
  }
  return { types, services: servicesSchema(services) };
}

/** The fields of an app's record a script may see (APPS_AND_INSTANCES §2.2):
 *  its page, name and definition — never its stored `role_ids`. */
const APP_FIELDS = APPS_RECORD_TYPE_DEF.custom_fields.map((cf) => cf.key);

export function toDslRecord(record: RecordInstance): DslRecord {
  // An app's record reaches a script only as an app's own activity's
  // `context.record`. Its type is narrowed at save, but a script that hands
  // the record on whole (a GET returning `context.record`) would carry every
  // stored field, so it is trimmed here, where every script record is made.
  const fields = record.typeRef === APPS_RECORD_TYPE
    ? Object.fromEntries(APP_FIELDS.filter((k) => k in record.customFields).map((k) => [k, record.customFields[k]]))
    : record.customFields;
  return { id: record.id, type: shortName(record.typeRef), fields };
}

/**
 * The Store as the evaluator's `records` root. Works over either store: over a
 * MemoryAdapter every answer is plain, over the database store a promise the
 * waiting evaluator awaits (SERVER_DATA_LOADING §4).
 */
export function buildRecordsHost(adapter: WaitingStore, config: ClientSolutionModel, addActivity?: StartActivity, timeZone: string = DEFAULT_TIME_ZONE): RecordsHost {
  const byShortName = new Map(config.recordTypes.map((rt) => [shortName(rt.id), rt]));

  return {
    hasType: (type) => byShortName.has(type),
    getAll: (type) => {
      const rt = byShortName.get(type);
      if (!rt) return [];
      return mapMaybe(adapter.getRecordTypeData(rt.id), (rows) => rows.map(toDslRecord));
    },
    getById: (type, id) =>
      settle(
        (function* () {
          try {
            const record = (yield adapter.getRecord(String(id))) as RecordInstance;
            return record.typeRef === fullId(type) ? toDslRecord(record) : null;
          } catch (err) {
            // A record withheld from this caller is not a missing one: the
            // reader is told, rather than shown a blank (2026-10-12).
            if (err instanceof RecordAccessDeniedError) throw err;
            return null;
          }
        })(),
      ),
    fkTarget: (type, field) => {
      const cf = byShortName.get(type)?.custom_fields.find((c) => c.key === field);
      return cf?.type === 'fk_ref' && cf.fk_record_type ? shortName(cf.fk_record_type) : null;
    },
    reverseRef: (type, name) => {
      const source = byShortName.get(name);
      if (!source) return null;
      const fk = source.custom_fields.find(
        (c) => c.type === 'fk_ref' && c.fk_record_type === fullId(type),
      );
      return fk ? { sourceType: name, field: fk.key } : null;
    },
    declaredFields: (type) => {
      const rt = byShortName.get(type);
      return rt ? Object.fromEntries(rt.custom_fields.map((cf) => [cf.key, cf.type])) : null;
    },
    query: adapter.queryRecords
      ? (query) => mapMaybe(adapter.queryRecords!(storeQuery(query)), (answer) => (typeof answer === 'number' ? answer : answer.map(toDslRecord)))
      : undefined,
    mutate: adapter.savepoint ? writeThroughMutations(adapter, byShortName, timeZone, addActivity) : stagedMutations(adapter, byShortName, timeZone),
  };
}

/**
 * The engine's half of `r.addActivity(activityId, values)`
 * (FILES_AND_AUTOMATION_ENTRIES 4.2): run the activity on the record as a
 * person's run does, started by the run whose hook called it. Answers the
 * record it ran on, read fresh.
 */
export type StartActivity = (record: RecordInstance, activityId: string, values: Record<string, unknown>) => Promise<RecordInstance>;

/** A record query in the store's ids: scripts name types short (`jobs`), the store knows them as `rt_jobs`. */
function storeQuery(query: RecordQuery): RecordQuery {
  const part = (p: QueryExpr): QueryExpr => {
    switch (p.kind) {
      case 'field':
        return { ...p, path: p.path.map((step) => ({ ...step, type: fullId(step.type) })) };
      case 'binary':
        return { ...p, left: part(p.left), right: part(p.right) };
      case 'not':
      case 'neg':
        return { ...p, operand: part(p.operand) };
      case 'in':
        return { ...p, target: part(p.target), items: p.items.map(part) };
      case 'between':
        return { ...p, target: part(p.target), lower: part(p.lower), upper: part(p.upper) };
      case 'like':
        return { ...p, target: part(p.target), pattern: part(p.pattern) };
      case 'isnull':
        return { ...p, target: part(p.target) };
      case 'call':
        return { ...p, args: p.args.map(part) };
      default:
        return p;
    }
  };
  return {
    ...query,
    type: fullId(query.type),
    where: query.where.map(part),
    orderBy: query.orderBy.map((o) => ({ ...o, key: part(o.key) })),
  };
}

type RecordTypesByShortName = Map<string, ClientSolutionModel['recordTypes'][number]>;

/**
 * An app in an operation's apps list never changes through a script
 * (APPS_AND_INSTANCES §2.4) — an app's own activity runs on its record, so a
 * hook holds it as `context.record`. Checked on every update and delete, since
 * those key on the record's id alone. `validateModel` refuses the same at save.
 */
function refuseApp(type: string): void {
  if (fullId(type) === APPS_RECORD_TYPE) {
    throw new Error("An app in the operation's apps list never changes through a script — it is set up in the Console");
  }
}

/** Staged mutations (DSL Phase 2): validate/shape now, persist on commit. */
function stagedMutations(adapter: WaitingStore, byShortName: RecordTypesByShortName, timeZone: string): RecordsMutationHost {
  return {
    prepareCreate: (type, fields) => {
      const rt = byShortName.get(type);
      if (!rt) throw new Error(`Unknown record type '${type}'`);
      return mapMaybe(adapter.buildRecord(rt.id, serializeFields(fields, timeZone)), toDslRecord);
    },
    prepareUpdate: (type, id, fields) => {
      refuseApp(type);
      return adapter.validateUpdate(String(id), serializeFields(fields, timeZone));
    },
    prepareDelete: (type, id) =>
      settle(
        (function* () {
          refuseApp(type);
          // Reads the record to prove it exists (getRecord throws if not) and to
          // check it is the type the script named — a script that deleted a
          // record of the wrong type would be silently destructive.
          const record = (yield adapter.getRecord(String(id))) as RecordInstance;
          if (record.typeRef !== fullId(type)) {
            throw new Error(`Record '${id}' is not a ${type}`);
          }
        })(),
      ),
    apply: (ops) =>
      settle(
        (function* () {
          // Referential integrity, checked across the WHOLE staged set before a
          // single op lands (2026-09-21, the user's rule: a delete is refused
          // while something still points at the record).
          //
          // Why here and not in prepareDelete: a script deleting a subtree stages
          // the parent and its children together, and a per-record check against
          // the store would see the children still present and refuse the parent
          // — the script blocking itself. A reference only counts if the record
          // holding it is not itself on the way out, which is knowable only once
          // the set is complete. Nothing has been written at this point, so
          // throwing here leaves the store untouched.
          const going = new Set(ops.filter((op) => op.op === 'delete').map((op) => op.id));
          for (const id of going) {
            const record = (yield adapter.getRecord(id)) as RecordInstance;
            const blocked = yield* referencesTo(adapter, record.typeRef, id, going);
            if (blocked) throw new Error(blocked);
          }
          for (const op of ops) {
            if (op.op === 'create') {
              yield adapter.insertRecord({
                id: op.record.id,
                typeRef: fullId(op.type),
                customFields: serializeFields(op.record.fields, timeZone),
                activityHistory: [],
              });
            } else if (op.op === 'update') {
              yield adapter.updateRecord(op.id, serializeFields(op.fields, timeZone));
            } else {
              // The row and its embedded history both go. The reporting rows
              // projected from that history are NOT touched here — deciding
              // their fate is deferred (2026-09-21), and leaving them is the
              // behaviour a DELETE record map already has.
              yield adapter.deleteRecord(op.id);
            }
          }
        })(),
      ),
  };
}

/**
 * Mutations on a write-through store (SERVER_DATA_LOADING ruling 10): each goes
 * to the database as it happens, inside the savepoint `begin` opens for the
 * script; a failed script rolls back to it. What still points at a deleted
 * record is checked once, when the script ends — the same rule as the staged
 * set (a subtree may go; a parent something still points at may not), and by
 * then the children deleted with it are already gone.
 */
function writeThroughMutations(adapter: WaitingStore, byShortName: RecordTypesByShortName, timeZone: string, startActivity?: StartActivity): WriteThroughMutationHost {
  let savepoint: Savepoint | null = null;
  return {
    // Only where the engine supplied a way to start a run — an activity run's
    // hooks. Anywhere else the evaluator refuses the call.
    ...(startActivity
      ? {
          addActivity: async (type: string, id: string, activityId: string, values: Record<string, unknown>) => {
            refuseApp(type);
            const record = await adapter.getRecord(String(id));
            if (record.typeRef !== fullId(type)) throw new Error(`Record '${id}' is not a ${type}`);
            return toDslRecord(await startActivity(record, activityId, values));
          },
        }
      : {}),
    writesThrough: true,
    begin: async () => {
      savepoint = await adapter.savepoint!();
    },
    create: (type, fields) => {
      const rt = byShortName.get(type);
      if (!rt) throw new Error(`Unknown record type '${type}'`);
      return mapMaybe(adapter.createRecord(rt.id, serializeFields(fields, timeZone)), toDslRecord);
    },
    update: (type, id, fields) => {
      refuseApp(type);
      return adapter.updateRecord(String(id), serializeFields(fields, timeZone));
    },
    delete: (type, id) =>
      settle(
        (function* () {
          refuseApp(type);
          const record = (yield adapter.getRecord(String(id))) as RecordInstance;
          if (record.typeRef !== fullId(type)) {
            throw new Error(`Record '${id}' is not a ${type}`);
          }
          yield adapter.deleteRecord(String(id));
        })(),
      ),
    finish: (deleted) =>
      settle(
        (function* () {
          for (const { type, id } of deleted) {
            const blocked = yield* referencesTo(adapter, fullId(type), id, new Set());
            if (blocked) throw new Error(blocked);
          }
          yield savepoint!.release();
          savepoint = null;
        })(),
      ),
    undo: async () => {
      const open = savepoint;
      savepoint = null;
      if (open) await open.rollback();
    },
    afterCommit: (fn) => adapter.afterCommit!(fn),
  };
}

export interface ScriptContext {
  attributes?: Record<string, unknown>;
  /**
   * When set, used directly (not copied) as the `attributes` root, so member
   * assignments made by hook scripts (`attributes.crew = …`) are visible to
   * the caller afterwards — how hook-written attributes land on the history
   * entry. Values must already be normalised (no empty strings).
   */
  liveAttributes?: Record<string, unknown>;
  anchorRecord?: RecordInstance | null;
  /** The record as it was before the update, in an update's after hook only:
   *  `context.record_before`. */
  recordBefore?: RecordInstance;
  activity?: { id: string; name: string };
  /**
   * The id of the activity history entry this run will write, made at the
   * start of the run (FILES_AND_AUTOMATION_ENTRIES Part 1). Carried like the
   * anchor and user; no script reads it.
   */
  entryId?: string;
  workflow?: { id: string; name: string };
  /** Embedding-point extra roots, e.g. { value } for attribute validation rules. */
  extras?: Record<string, unknown>;
  /**
   * Extra members merged into the `context` root itself (not new roots) —
   * how the page host injects `context.page` and `context.app` (page wiring
   * redesign: page context IS the ctx root, not a parallel construct).
   */
  contextExtras?: Record<string, unknown>;
  /**
   * The identity behind `context.user`. Engines created with a user inject it
   * into every evaluation; absent → the demo stub (auth unconfigured / tests).
   */
  user?: ContextUser;
  /**
   * Omit the records mutation host, so record writes fail at runtime even in
   * 'mutate'-mode scripts. Page callbacks run this way: service effects
   * allowed, direct record writes never — mutations flow through activities.
   */
  readonlyRecords?: boolean;
  /**
   * Backs the `invoke(activityId, params)` built-in. Supplied by the engine,
   * which is the only thing that can run an activity; a host that only
   * evaluates leaves it absent and `invoke` fails loudly.
   */
  invoke?: (activityId: string, params: Record<string, unknown>) => unknown;
  /**
   * Backs `r.addActivity(…)` (FILES_AND_AUTOMATION_ENTRIES 4.2). Supplied by
   * the engine for an activity run's hooks, carrying that run's entry id as
   * the started run's predecessor; absent elsewhere, and the call is refused.
   */
  addActivity?: StartActivity;
  /**
   * The activity in progress, for a service declaring `takesRun`
   * (EMAIL_SERVICE 1.3). The engine makes it for an activity's after hook,
   * when the record exists; it reaches the evaluator as `EvalHost.runHandle`,
   * never a root a script can read.
   */
  runHandle?: RunHandle;
  /**
   * The operation's time zone (OPERATION_TIME_ZONE §2.2): what the script's
   * dates are read, moved and saved in. An engine supplies its own; a host
   * that builds its evaluations itself passes it here. Absent → UTC.
   */
  timeZone?: string;
  /**
   * Per-call interpreter limits, merged over DEFAULT_QUOTAS. Absent → the
   * defaults, which is what hooks and page evaluation use. The DSL editor's
   * server call (`scripts.query`) raises them: it is an operation admin's
   * inspection, and a 1s budget is too short to be interactive.
   */
  quotas?: Partial<Quotas>;
  /**
   * Answer `model.*` from this config as well as `records.*` from the store
   * (docs/QUERYING_THE_MODEL.md). Absent — which is every hook, page binding
   * and datasource — means the model collections are not in the host at all,
   * so naming one fails as an unknown collection. That absence is how exposure
   * stays opt-in.
   */
  modelTypes?: boolean;
}

// ── Composite attributes (one question's row of sub-fields) ──────────────────
// One capture value per sub-attribute, addressed by the dotted path
// `attr.sub` ('.' is reserved in keys for exactly this). Hosts and payloads
// carry cells FLAT (dotted string keys); scripts and the history entry see
// the composite NESTED (attr → sub). The helpers below own that translation.

/** The resolved sub-attributes of a composite; null for other types. */
export function compositeSubs(def: AttributeDef | undefined): AttributeDef[] | null {
  if (def?.type !== 'composite') return null;
  return def.sub_attributes ?? [];
}

/**
 * Whether a captured value counts as "not provided". Scalars: empty/whitespace
 * string. Multi: empty array. Descriptor bags (photo/file, §4) and any other
 * object are present. Shared by the emptiness/required checks across the
 * capture pipeline so structured values aren't mistaken for filled scalars.
 */
export function isBlank(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

/**
 * One captured leaf → its flat form. Structured values (descriptor bags and
 * multi arrays, §2/§4) pass through by-value — they must never be stringified
 * to "[object Object]". Primitives become strings, matching the form's inputs.
 */
function normalizeCaptured(value: unknown): unknown {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return value; // descriptor bag or array — by-value
  return String(value);
}

/**
 * Normalise a captured payload to flat values: scalar attributes as strings,
 * descriptor/multi attributes as by-value objects/arrays, composite cells as
 * dotted keys — whether the caller sent a composite nested
 * (`{ access_permission: { ok: 'TT' } }`) or already dotted
 * (`{ 'access_permission.ok': 'TT' }`). Unknown keys pass through untouched so
 * the payload checks downstream still see them.
 */
export function flattenCaptured(defs: AttributeDef[], captured: Record<string, unknown>): Record<string, unknown> {
  const byKey = new Map(defs.map((d) => [d.key, d]));
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(captured)) {
    if (compositeSubs(byKey.get(key)) && value !== null && typeof value === 'object' && !Array.isArray(value)) {
      for (const [subKey, cell] of Object.entries(value as Record<string, unknown>)) {
        out[`${key}.${subKey}`] = normalizeCaptured(cell);
      }
    } else {
      out[key] = normalizeCaptured(value);
    }
  }
  return out;
}

/**
 * The nested raw form of a composite's cells from a flat value bag — what the
 * history entry stores. Only non-blank, non-waived cells appear; descriptor
 * cells are kept by-value.
 */
export function nestComposite(
  attrKey: string,
  subs: AttributeDef[],
  flat: Record<string, unknown>,
  waived: Record<string, string> = {},
): Record<string, unknown> {
  const nested: Record<string, unknown> = {};
  for (const sub of subs) {
    const path = `${attrKey}.${sub.key}`;
    const raw = flat[path];
    if (isBlank(raw) || path in waived) continue;
    nested[sub.key] = raw;
  }
  return nested;
}

/**
 * Coerce captured form values (strings) into typed script values using each
 * attribute's declared type — so `value <= now()` works on a date attribute.
 * Empty strings become null; unparseable values stay as the raw string so the
 * rule fails visibly rather than silently.
 *
 * Composite cells arrive as dotted flat keys and come out NESTED under the
 * attribute key, with every declared sub-attribute present (empty → null) so
 * script access like `attributes.access_permission.ok` is total. Section
 * pseudo-defs carry no value and are skipped.
 */
export function coerceCaptured(defs: AttributeDef[], values: Record<string, unknown>, timeZone: string): Record<string, unknown> {
  const byKey = new Map(defs.map((d) => [d.key, d]));
  const out: Record<string, unknown> = {};
  for (const def of defs) {
    const subs = compositeSubs(def);
    if (!subs) continue;
    const row: Record<string, unknown> = {};
    for (const sub of subs) {
      row[sub.key] = coerceCapturedValue(sub.type, values[`${def.key}.${sub.key}`], timeZone);
    }
    out[def.key] = row;
  }
  for (const [key, raw] of Object.entries(values)) {
    if (key.includes('.')) continue; // composite cells — handled above
    const def = byKey.get(key);
    if (def?.type === 'section') continue;
    out[key] = coerceCapturedValue(def?.type, raw, timeZone);
  }
  return out;
}

/**
 * Coerce one captured value by its attribute's type. Multi values (arrays) map
 * element-wise; descriptor bags (photo/file, §4) are typed JSON already and
 * pass through by-value. Everything else falls to coerceValue on its string.
 */
export function coerceCapturedValue(type: string | undefined, value: unknown, timeZone: string): unknown {
  if (Array.isArray(value)) return value.map((item) => coerceCapturedValue(type, item, timeZone));
  if (value !== null && value !== undefined && typeof value === 'object') return value;
  return coerceValue(type, value === null || value === undefined ? '' : String(value), timeZone);
}

export function coerceValue(type: string | undefined, raw: string, timeZone: string): unknown {
  if (raw === '') return null;
  switch (type) {
    case 'date':
    case 'datetime': {
      // datetime carries a local offset (§1); Date preserves the instant so
      // `value <= now()` works. The raw ISO string is what persists — the entry
      // and record field keep the wall-clock the user saw (offset intact). A
      // date is midnight in the operation's zone.
      return readMoment(raw, timeZone) ?? raw;
    }
    case 'int':
    case 'decimal':
    case 'number': {
      const n = Number(raw);
      return Number.isNaN(n) ? raw : n;
    }
    case 'bool':
      return raw === 'true';
    // 'time' ('HH:MM', zone-less) stays a string — comparisons are lexical.
    default:
      return raw;
  }
}

/**
 * The values a hook passes to `addActivity`, as a form would have sent them
 * (FILES_AND_AUTOMATION_ENTRIES 4.2): a record or a reference becomes its id —
 * on its own, in a list or in a composite cell; a number or true/false the
 * text a form sends; a date the attribute's form (`YYYY-MM-DD` for a date
 * attribute, an ISO time for a datetime one); a file passes through, for the
 * run's file check. A PDF is refused. A key the activity does not declare is
 * passed on as given, for the submission check to report.
 */
export function toFormValues(defs: AttributeDef[], values: Record<string, unknown>, timeZone: string): Record<string, unknown> {
  const byKey = new Map(defs.map((d) => [d.key, d]));
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    const def = byKey.get(key);
    const subs = compositeSubs(def);
    if (subs && value !== null && typeof value === 'object' && !Array.isArray(value) && !isScriptRecord(value)) {
      const subTypes = new Map(subs.map((s) => [s.key, s.type]));
      out[key] = Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([sub, cell]) => [sub, toFormValue(subTypes.get(sub), cell, timeZone)]),
      );
    } else {
      out[key] = toFormValue(def?.type, value, timeZone);
    }
  }
  return out;
}

function isScriptRecord(value: unknown): value is DslRecord {
  return value !== null && typeof value === 'object' && 'id' in value && 'type' in value && 'fields' in value;
}

function toFormValue(type: string | undefined, value: unknown, timeZone: string): unknown {
  if (value === null || value === undefined) return '';
  if (value instanceof PdfValue) throw new Error('A PDF cannot be an attribute value — save it as a file first');
  if (value instanceof FkPointer) return String(value.id);
  if (isScriptRecord(value)) return value.id;
  if (Array.isArray(value)) return value.map((item) => toFormValue(type, item, timeZone));
  if (value instanceof Date) {
    if (type === 'date') return dayOf(value, timeZone);
    if (type === 'datetime') return value.toISOString();
    return serializeFieldValue(value, timeZone);
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return value; // text, or a file's object
}

/** What a `default_value` came to, as the form holds it: '' (or an empty list)
 *  for nothing, and one value for an attribute that takes several is a list of it. */
export function defaultFormValue(def: AttributeDef, value: unknown, timeZone: string): unknown {
  const held = toFormValue(def.type, value, timeZone);
  if (!def.type_config?.multi) return held;
  return Array.isArray(held) ? held : held === '' ? [] : [held];
}

export function buildEvalHost(
  adapter: WaitingStore,
  config: ClientSolutionModel,
  script: ScriptContext,
  services: ServiceModuleDef[] = [],
): EvalHost {
  // Empty-string form values read as null in scripts, so `attributes.city is not null`
  // behaves before anything is selected.
  let attributes: Record<string, unknown>;
  if (script.liveAttributes) {
    attributes = script.liveAttributes;
  } else {
    attributes = {};
    for (const [key, value] of Object.entries(script.attributes ?? {})) {
      attributes[key] = value === '' ? null : value;
    }
  }

  const timeZone = script.timeZone ?? DEFAULT_TIME_ZONE;
  let records = buildRecordsHost(adapter, config, script.addActivity, timeZone);
  if (script.readonlyRecords) delete records.mutate;
  if (script.modelTypes) {
    records = withModelTypes(records, config as SolutionModel, {
      resolvedAttributes: resolvedCaptureLists(adapter),
    });
  }

  return {
    records,
    context: {
      user: script.user ?? DEMO_USER,
      record: script.anchorRecord ? toDslRecord(script.anchorRecord) : null,
      ...(script.recordBefore ? { record_before: toDslRecord(script.recordBefore) } : {}),
      activity: script.activity ?? null,
      workflow: script.workflow ?? null,
      ...script.contextExtras,
    },
    attributes,
    services,
    functions: resolveFunctions(config),
    invoke: script.invoke,
    runHandle: script.runHandle,
    // Async queue dispatch failures land after the script returned — console
    // is the workbench's channel for them (a toast slot may take over later).
    onQueuedFailure: (label, message) => console.warn(`[queued ${label}] failed: ${message}`),
    extras: script.extras,
    quotas: script.quotas,
    timeZone,
  };
}

/**
 * Why a record may not be deleted, or null when it may: the records still
 * pointing at it through an fk_ref, named so the author can work bottom-up
 * (2026-09-21, the user's rule).
 *
 * `alsoGoing` are ids being deleted in the same act. A reference held by one of
 * those does not count — otherwise deleting a subtree would refuse itself, the
 * children blocking the parent they are leaving with.
 *
 * Shared by both delete paths: a hook's `delete()` (through the mutate
 * surface) and an activity's DELETE record map. One act, one rule. Answers
 * plainly over a MemoryAdapter and with a promise over the database store.
 */
export function blockingReferences(
  store: WaitingStore,
  recordId: string,
  alsoGoing: ReadonlySet<string> = new Set(),
): MaybePromise<string | null> {
  return settle(
    (function* () {
      const record = (yield store.getRecord(recordId)) as RecordInstance;
      return yield* referencesTo(store, record.typeRef, recordId, alsoGoing);
    })(),
  );
}

function* referencesTo(
  store: WaitingStore,
  typeRef: string,
  recordId: string,
  alsoGoing: ReadonlySet<string>,
): Generator<unknown, string | null, unknown> {
  for (const ref of store.getReverseRefs(typeRef)) {
    const found = (yield store.getRecordsByField(ref.sourceTypeId, ref.fieldKey, recordId)) as RecordInstance[];
    const holders = found.filter((r) => !alsoGoing.has(r.id));
    if (holders.length === 0) continue;
    const names = holders.slice(0, 3).map((r) => r.id).join(', ');
    const more = holders.length > 3 ? `, and ${holders.length - 3} more` : '';
    return `'${recordId}' cannot be deleted — ${ref.sourceTypeId}.${ref.fieldKey} still points at it (${names}${more})`;
  }
  return null;
}
