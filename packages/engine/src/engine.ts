// The shared activity engine: one pipeline, host-agnostic. A host (workbench,
// page builder) constructs an Engine from its Store + config + service modules
// and drives all record mutation through runActivity — no write path bypasses
// activities — and all model-defined reads through runQuery. Extracted from
// the sdm workbench at the Extraction milestone; UI concerns (selection,
// toasts, console channels) stay with the host.

import { DEFAULT_TIME_ZONE, evaluateExpression, evaluateExpressionAsync, executeScriptAsync, FluxFailError, type ServiceModuleDef } from '@fluxus/dsl';
import type { ActivityDef, ActivityHistoryEntry, ActivityOption, ClientSolutionModel, ContextUser, QueryActivityResult, RecordInstance, RunActivityResult } from './types';
import type { Store, WaitingStore } from './store';
import { blockingReferences, buildEvalHost, coerceCaptured, compositeSubs, flattenCaptured, nestComposite, serializeFields, toComponentValue, toFormValues, type ScriptContext } from './bridge';
import { validateSubmission } from './validateSubmission';
import { validateModel, reportModelFindings, type Finding, type ValidateModelOptions } from './validateModel';
import { buildLoggerModule } from './services/logger';
import { attributeFieldRef } from './attributeTypes';
import { newEntryId } from './memoryAdapter';
import type { RunHandle } from './services/notify';
import { recordTypesByActivity } from './activityPool';
import type { AppScope } from './platformApps';

export interface EngineOptions<S extends WaitingStore = Store> {
  store: S;
  /**
   * Either grade of the model (CLIENT_TRUST_BOUNDARY §2). The server passes the
   * full one, a browser host the trimmed one; the engine reads hooks off the
   * Store's resolved activities, never off the config, so the pipeline is the
   * same either way — a browser simply has no hook bodies to run, which is the
   * point.
   */
  model: ClientSolutionModel;
  services?: ServiceModuleDef[];
  /**
   * The identity every evaluation sees as `context.user` and every committed
   * entry records as `author`. The server passes the per-request verified
   * user; absent → the demo stub (auth unconfigured, tests, browser hosts
   * that only evaluate).
   */
  user?: ContextUser;
  /**
   * The app a call came through (APPS_AND_INSTANCES §2.2): every script this
   * engine runs sees it as `context.app` — conditions, hooks, GETs — as a
   * page's scripts do. Absent for a call with no app (the Console).
   */
  app?: AppScope;
  /**
   * The operation's time zone, an IANA name (OPERATION_TIME_ZONE §2.2): every
   * script this engine runs, every value submitted to it and every date it
   * saves is read and written in it. Absent → UTC: an engine with no
   * operation (the save check, tests).
   */
  timeZone?: string;
}

export interface ActivityAvailability {
  available: boolean;
  error?: string;
}

/**
 * The after hook failed, so the run failed: no entry is made, and a caller
 * that holds the writes in a transaction rolls all of them back — an activity
 * run is all or nothing (the user, 2026-12-21; FILES_AND_AUTOMATION_ENTRIES
 * 4.1). Said the same way for every activity (the user, 2026-12-14 —
 * PDF_SERVICE §6): "<Activity name> could not be completed: … Nothing was
 * changed." When a run the hook started failed, its reason is given once,
 * naming it: "… could not be completed: Inspection Report: … Nothing was
 * changed."
 */
export class AfterHookFailedError extends Error {
  constructor(message: string, readonly reason: unknown, activityName = 'The activity') {
    const cause = message.trim().replace(/[.\s]+$/, '');
    super(`${activityName} could not be completed: ${cause}. Nothing was changed.`);
  }
}

/**
 * The author of an entry written by a run a hook started (`addActivity`) — and
 * the `added_by` of a file the server saves (FILES_AND_AUTOMATION_ENTRIES).
 */
export const AUTOMATION_AUTHOR = 'automation';

export interface RunActivityOptions {
  acknowledgedWarnings?: boolean;
  waived?: Record<string, string>;
  /**
   * The workflow's condition on this activity — the `show_condition` on its
   * item in the workflow it was reached through: the app's list, or with no
   * app the record type's workflow. It must pass along with the activity's
   * own, by the same gate: strictly `true`, failing closed.
   */
  condition?: string;
}

/**
 * Which field each captured attribute lands in, where the attribute says so
 * (`type_config.field`, `rt_type.field_key`). Attributes that name no field are
 * absent from the map and keep the exact-key rule — the key is the field key.
 *
 * An attribute naming a field on **another** record type is absent too: it did
 * not mean this record, so its value drops the way an unmatched attribute
 * always has.
 */
function landingFields(activity: ActivityDef, typeId: string): Map<string, string> {
  const landing = new Map<string, string>();
  for (const attr of activity.attributes) {
    const ref = attributeFieldRef(attr.type_config as Record<string, unknown> | undefined);
    if (ref && ref.typeId === typeId) landing.set(attr.key, ref.fieldKey);
  }
  return landing;
}

/**
 * One engine per request, never shared: it holds per-run state (the system
 * log, the `invoke` in-flight set) that relies on runs not interleaving.
 *
 * Two kinds of function (SERVER_DATA_LOADING §4.2). **Immediate** — the
 * browser's: `evaluate`; it needs a store that answers immediately.
 * **Waiting** — the server's, and its scripts' and tests': everything
 * returning a promise; they take either store. Availability is waiting only
 * since the server decides which actions are offered
 * (ACTIONS_OFFERED_BY_SERVER) — the browser no longer has the conditions.
 */
export interface Engine<S extends WaitingStore = Store> {
  readonly store: S;
  /** The operation's time zone this engine reads and writes dates in. */
  readonly timeZone: string;
  /** Availability gate result — see ActivityRawDef.show_condition. The
   *  server's gate, waiting on the store. */
  activityAvailabilityAsync(activity: ActivityDef, anchorRecord: RecordInstance | null, condition?: string): Promise<ActivityAvailability>;
  isActivityAvailableAsync(activity: ActivityDef, anchorRecord: RecordInstance | null): Promise<boolean>;
  /**
   * Which of a workflow's activities are offered, in its order
   * (ACTIONS_OFFERED_BY_SERVER §2.1) — what `page.activities` answers.
   *
   * - **About a record:** every activity but a GET. A CREATE's condition sees
   *   the record it is offered on, as a page always did, although the CREATE
   *   then runs with none — that is what lets `context.record is null` keep a
   *   create action off a record's own page.
   * - **No record** (a record type's create button): CREATEs only, with
   *   `context.record` null — exactly what their run gate sees.
   *
   * Each condition is this engine's gate: strictly `true`, failing closed.
   * `conditions` are the workflow's, per activity (`workflowConditions`): an
   * activity with one is offered only when both pass.
   */
  offeredActivities(activities: ActivityDef[], record: RecordInstance | null, conditions?: ReadonlyMap<string, string>): Promise<ActivityOption[]>;
  runActivity(
    activity: ActivityDef,
    captured: Record<string, unknown>,
    anchorRecord: RecordInstance | null,
    options?: RunActivityOptions
  ): Promise<RunActivityResult>;
  /**
   * The read path: run a GET activity's `returns` with the captured
   * attributes as its parameters (DSL_SPEC §5a). Same gate and same before
   * hook as a write; no record changes — but the run is logged light on the
   * anchor record, like every other activity (step 3). `condition` is the
   * app's own on the GET, as for a write (`RunActivityOptions.condition`).
   * `log: false` runs it on its anchor without an entry there — an app's own
   * GET, which runs on its app's record and leaves no history (§2.4).
   */
  runQuery(
    activity: ActivityDef,
    captured: Record<string, unknown>,
    anchorRecord: RecordInstance | null,
    options?: { condition?: string; log?: boolean },
  ): Promise<QueryActivityResult>;
  /**
   * The read door `invoke(activityId, params)` opens, exposed so a caller can
   * put it in a `ScriptContext` and let an expression name a GET — which is
   * what `validateSubmission` does to re-run a producer at submission
   * (DATA_THROUGH_ACTIVITIES step 4). Hooks and `returns` get it injected
   * already; nothing else has to.
   *
   * It evaluates **here**, in this engine, against this store — so a host that
   * must not answer reads locally (a browser) must not hand this to an
   * expression. Today only the server does.
   */
  invoke(
    activityId: string,
    params: Record<string, unknown>,
    anchorRecord: RecordInstance | null,
  ): Promise<unknown>;
  /**
   * Evaluate a FluxScript expression (datasource, show condition) against the
   * live store, with the given script context injected as the four roots.
   */
  evaluate(source: string, script: ScriptContext): unknown;
  /** `evaluate`, waiting on the store, services and `invoke`. */
  evaluateAsync(source: string, script: ScriptContext): Promise<unknown>;
  /** Config-save-time validation of every FluxScript script in the config. */
  validateModel(options?: ValidateModelOptions): Finding[];
  /** validateModel with diagnostics reported to the console. */
  reportModelFindings(): void;
}

/** Drop null cells from a composite's live value. */
function stripNullCells(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== null));
}

// Reserved entry keys a run produces about itself, beside the existing
// `system_log` / `system_warnings` (runtime SPEC, "entry shape rulings"). Both
// are written on a logged read: a write says how it went by persisting, a read
// has only what it can state.
const SYSTEM_OUTCOME = 'system_outcome';
// The messages an activity sent — emails now, text messages later — by id, in
// order (EMAIL_SERVICE 1.3, SMS_SERVICE Part 1). Always set by the platform: a
// value under it from anywhere else is removed, and the key is left off when
// the activity sent nothing.
const SYSTEM_MESSAGES = 'system_messages';
// The people an activity added to the operation, each with the roles given:
// `{ <email>: [role ids] }` (PUBLIC_ACCESS §11). Set only by the platform, as
// the messages are.
const SYSTEM_USERS = 'system_users';
const SYSTEM_DURATION = 'system_duration_ms';

/**
 * The entry's attribute bag as the caller supplied it — shared by both
 * pipelines, because a GET's parameters are attributes and land on its entry
 * exactly as a capture form's values land on a write's. Scalars stay raw as
 * captured; composites are nested attr → sub with only non-empty, non-waived
 * cells, so their flat dotted / nested raw forms never appear alongside.
 */
function capturedEntryAttributes(
  activity: ActivityDef,
  captured: Record<string, unknown>,
  stringValues: Record<string, unknown>,
  waived: Record<string, string>,
): Record<string, unknown> {
  const compositeKeys = new Set(
    activity.attributes.filter((attr) => compositeSubs(attr)).map((attr) => attr.key),
  );
  const entryAttributes: Record<string, unknown> = Object.fromEntries(
    Object.entries(captured).filter(
      ([k]) => !compositeKeys.has(k) && !(k.includes('.') && compositeKeys.has(k.split('.')[0])),
    ),
  );
  for (const attr of activity.attributes) {
    const subs = compositeSubs(attr);
    if (!subs) continue;
    const nested = nestComposite(attr.key, subs, stringValues, waived);
    if (Object.keys(nested).length > 0) entryAttributes[attr.key] = nested;
  }
  return entryAttributes;
}

export function createEngine<S extends WaitingStore = Store>({ store, model: config, services: hostServices = [], user, app, timeZone = DEFAULT_TIME_ZONE }: EngineOptions<S>): Engine<S> {
  // services.logger — engine-owned (see services/logger.ts): lines noted
  // during a run land on the entry as the reserved `system_log` attribute —
  // only if the run commits an entry (rejected submissions leave no trace,
  // DELETEs have no entry).
  if (hostServices.some((m) => m.name.toLowerCase() === 'logger')) {
    throw new Error("Service module name 'logger' is reserved by the engine");
  }
  let runLog: string[] = [];
  const loggerModule = buildLoggerModule((line) => {
    runLog.push(line);
  });
  const services = [...hostServices, loggerModule];

  // Every script this engine runs, with the app a call came through, if any,
  // as `context.app` — beside whatever the caller put in the context itself.
  const evalHost = (script: ScriptContext) =>
    buildEvalHost(store, config, { ...script, timeZone, ...(app ? { contextExtras: { app, ...script.contextExtras } } : {}) }, services);

  // A CREATE activity targets the record type whose workflow lists it —
  // derived from config here so hosts never have to say which type is
  // "selected" (the pipeline must work headless). `validateModel` refuses a
  // CREATE that two record types reach, so there is one.
  const createTypeByActivity = new Map<string, string>();
  const creates = new Set((config.activities ?? []).filter((a) => a.record_map === 'CREATE').map((a) => a.id));
  for (const [activityId, types] of recordTypesByActivity(config)) {
    if (creates.has(activityId)) createTypeByActivity.set(activityId, types[0]);
  }

  // Activity-level show_condition — the availability gate. Strict boolean: only
  // `true` makes the activity available. Evaluation errors FAIL CLOSED (unlike
  // attribute show_conditions, which leave the input visible): this is an access
  // rule, and a broken gate must not wave the activity through.
  //
  // The workflow's condition on the activity (its item's `show_condition`) is
  // a second gate of the same kind: both must pass. It sees what the
  // activity's own sees.
  async function activityAvailabilityAsync(
    activity: ActivityDef,
    anchorRecord: RecordInstance | null,
    condition?: string,
  ): Promise<ActivityAvailability> {
    for (const source of [activity.show_condition, condition]) {
      if (!source) continue;
      try {
        const result = await evaluateExpressionAsync(source, availabilityHost(activity, anchorRecord));
        if (result !== true) return { available: false };
      } catch (err) {
        return failedClosed(activity, err);
      }
    }
    return { available: true };
  }

  // One condition after another, not together: they share the store's record
  // cache, so conditions following the same reference (a finding's job) read
  // it once instead of racing to read it several times.
  async function offeredActivities(activities: ActivityDef[], record: RecordInstance | null, conditions?: ReadonlyMap<string, string>): Promise<ActivityOption[]> {
    const candidates = activities.filter((a) => (record ? a.record_map !== 'GET' : a.record_map === 'CREATE'));
    const offered: ActivityOption[] = [];
    for (const activity of candidates) {
      if ((await activityAvailabilityAsync(activity, record, conditions?.get(activity.id))).available) {
        offered.push({ id: activity.id, name: activity.name });
      }
    }
    return offered;
  }

  function availabilityHost(activity: ActivityDef, anchorRecord: RecordInstance | null) {
    return evalHost({ anchorRecord, activity: { id: activity.id, name: activity.name }, user });
  }

  function failedClosed(activity: ActivityDef, err: unknown): ActivityAvailability {
    console.warn(`show_condition failed for activity '${activity.id}' — failing closed:`, err);
    return { available: false, error: err instanceof Error ? err.message : String(err) };
  }

  // `invoke(activityId, params)` — the hook-facing read door (DSL_SPEC §5a).
  // Read-only by construction: it can only reach a GET. Writes go through
  // `addActivity` instead (FILES_AND_AUTOMATION_ENTRIES 4.2), which runs the
  // activity as a person's run does, with its own loop guard.
  //
  // The in-flight set stops a GET whose gate invokes itself from hanging the
  // request. Recursion is the only way a read can run away, since nothing it
  // does changes what the next read sees.
  const inFlight = new Set<string>();

  // Only an activity some workflow lists can run (APPS_AND_INSTANCES §1.5);
  // one in the pool alone is "not found".
  function findActivity(activityId: string): ActivityDef | null {
    const workflows = store.listWorkflows?.() ?? store.listRecordTypes().map((rt) => store.getRecordTypeDef(rt.id).workflow);
    for (const wf of workflows) {
      const found = wf.activities.find((a) => a.id === activityId);
      if (found) return found;
    }
    return null;
  }

  async function invoke(activityId: string, params: Record<string, unknown>, anchorRecord: RecordInstance | null): Promise<unknown> {
    const activity = findActivity(activityId);
    if (!activity) throw new Error(`invoke('${activityId}') — no such activity`);
    if (activity.record_map !== 'GET') {
      throw new Error(`invoke('${activityId}') — only GET activities can be invoked; this one is ${activity.record_map ?? 'log-only'}`);
    }
    if (inFlight.has(activityId)) {
      throw new Error(`invoke('${activityId}') — already running; a GET cannot invoke itself`);
    }
    inFlight.add(activityId);
    try {
      // The invoking run's anchor carries through: a guard asks its question
      // about the record it is guarding. It is not logged as a run of its own —
      // a read reached from inside a hook is part of the run that triggered it
      // (runtime SPEC: reads are subsumed by the activity that triggered them),
      // and a separate entry would also mean a read persisting inside a write
      // the gate went on to reject.
      return (await executeQuery(activity, params, anchorRecord, { log: false })).data;
    } finally {
      inFlight.delete(activityId);
    }
  }

  // Availability gate — first step of every pipeline, read or write, before
  // the before hook. The UI hides unavailable activities, but the gate is the
  // enforcement point (headless callers skip the UI entirely).
  async function enforceAvailability(activity: ActivityDef, anchorRecord: RecordInstance | null, condition?: string): Promise<void> {
    const availability = await activityAvailabilityAsync(activity, anchorRecord, condition);
    if (!availability.available) {
      throw new Error(
        availability.error
          ? `'${activity.name}' availability check failed — blocked: ${availability.error}`
          : `'${activity.name}' is not available for this record`
      );
    }
  }

  // before hook = gate (DSL_SPEC §6): read-only; fail() rejects the run before
  // anything persists. A runtime error in the hook also blocks — a broken gate
  // must not wave submissions through. Returns the warnings it raised; what a
  // caller does with them differs (a write offers a soft stop, a read cannot).
  async function runGate(activity: ActivityDef, scriptContext: ScriptContext): Promise<string[]> {
    if (!activity.before_hook) return [];
    try {
      const result = await executeScriptAsync(activity.before_hook, evalHost(scriptContext), { mode: 'read' });
      return result.warnings;
    } catch (err) {
      if (err instanceof FluxFailError) throw new Error(err.message);
      throw new Error(`Before hook error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * The read path (DSL_SPEC §5a, DATA_THROUGH_ACTIVITIES steps 1 and 3).
   * Shares the front of the pipeline with `runActivity` — availability gate,
   * then the before hook as a gate — and then answers with the `returns`
   * expression instead of touching storage. No record changes, so there is no
   * record_map and no soft stop: gate warnings ride back with the answer
   * rather than asking for confirmation, because re-running a read that
   * changed nothing would only run it again.
   *
   * A GET is an activity, so its run is recorded like every other: one entry
   * on the anchor record, **logged light** — the parameters (which are its
   * attributes), the caller, how long it took and how it ended, and never the
   * answer (runtime SPEC, "the pipeline is the log"). An anchorless read has
   * nowhere to land and stays untraced; a page supplies its app record, which
   * is the other half of step 3.
   */
  function runQuery(
    activity: ActivityDef,
    captured: Record<string, unknown>,
    anchorRecord: RecordInstance | null,
    options?: { condition?: string; log?: boolean },
  ): Promise<QueryActivityResult> {
    return executeQuery(activity, captured, anchorRecord, { log: options?.log ?? true, condition: options?.condition });
  }

  async function executeQuery(
    activity: ActivityDef,
    captured: Record<string, unknown>,
    anchorRecord: RecordInstance | null,
    { log, condition }: { log: boolean; condition?: string },
  ): Promise<QueryActivityResult> {
    if (activity.record_map !== 'GET') {
      throw new Error(`'${activity.name}' is not a GET activity — run it through runActivity`);
    }
    if (!activity.returns) {
      throw new Error(`GET activity '${activity.id}' has no 'returns' expression`);
    }
    await enforceAvailability(activity, anchorRecord, condition);

    // A nested read logs nothing of its own, so it must not disturb the run it
    // belongs to: its logger lines join that run's system log rather than
    // replacing it.
    const outerLog = runLog;
    if (log) runLog = [];
    const startedAt = Date.now();

    // Parameters are attributes, so they arrive and coerce exactly as a
    // capture form's values do (DATA_THROUGH_ACTIVITIES §2).
    const stringValues = flattenCaptured(activity.attributes, captured);
    const liveAttributes = { ...coerceCaptured(activity.attributes, stringValues, timeZone) };
    const scriptContext: ScriptContext = {
      liveAttributes,
      anchorRecord,
      activity: { id: activity.id, name: activity.name },
      user,
      // Defence in depth under the validator's purity check: a mutation that
      // slipped past config-save throws here rather than writing.
      readonlyRecords: true,
      invoke: (id, params) => invoke(id, params, anchorRecord),
    };

    // A gate rejection leaves no trace, exactly as a rejected submission does:
    // the entry is the record of a run that happened.
    const warnings = await runGate(activity, scriptContext);

    // The light entry, written whichever way the answer goes. `outcome` is the
    // one thing a read has to say about itself that a write says by persisting;
    // an error's message rides the system log rather than earning a key.
    const record = async (outcome: string) => {
      if (!log || !anchorRecord) return;
      const entryAttributes = capturedEntryAttributes(activity, captured, stringValues, {});
      delete entryAttributes[SYSTEM_MESSAGES];
      delete entryAttributes[SYSTEM_USERS];
      entryAttributes[SYSTEM_OUTCOME] = outcome;
      entryAttributes[SYSTEM_DURATION] = Date.now() - startedAt;
      if (runLog.length > 0) entryAttributes['system_log'] = [...runLog];
      await store.appendActivity(anchorRecord.id, {
        id: newEntryId(),
        activityId: activity.id,
        activityName: activity.name,
        ...(user ? { author: user.id } : {}),
        capturedAttributes: entryAttributes,
        ...(warnings.length > 0 ? { warnings: [...warnings] } : {}),
        timestamp: new Date().toISOString(),
      });
    };

    let answer: unknown;
    try {
      answer = await evaluateExpressionAsync(
        activity.returns,
        evalHost(scriptContext),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      runLog.push(`returns failed: ${message}`);
      try {
        await record('error');
      } finally {
        if (log) runLog = outerLog;
      }
      throw err;
    }
    try {
      await record('ok');
      // Callers are SDM-blind (an app page, another host's fetch), so records
      // flatten to plain data on the way out — the same shaping a component gets.
      return { data: toComponentValue(answer, timeZone), warnings };
    } finally {
      if (log) runLog = outerLog;
    }
  }

  // ── Activity runs ────────────────────────────────────────────────────────────
  //
  // A person's run (`runActivity`) and the runs its hooks start with
  // `addActivity` (FILES_AND_AUTOMATION_ENTRIES 4.2) share one pipeline,
  // `executeRun`. What they share while the person's run lasts is its chain:
  //
  // - **entries**, one place per run, reserved when the run starts and filled
  //   when it ends, all written once the person's run has finished — its own
  //   first, then those of the runs its hooks started, in the order they
  //   started (a chain too: A, B, C), each timestamped when written;
  // - **running**, the activities in the chain that led to a run — a started
  //   run of one already there is refused, so a chain cannot loop;
  // - **warnings** from started runs' after hooks, joined to the person's result;
  // - **failure**, a started run's failure, so it is reported once, naming the
  //   started activity, however deep the chain.
  interface Chain {
    entries: ({ recordId: string; entry: Omit<ActivityHistoryEntry, 'timestamp'> } | null)[];
    running: Set<string>;
    warnings: string[];
    failure: Error | null;
  }
  let chain: Chain | null = null;

  /** How a run a hook started differs from a person's (4.2). */
  interface Started {
    /** The id of the causing run's entry. */
    predecessorId: string;
  }

  async function runActivity(
    activity: ActivityDef,
    captured: Record<string, unknown>,
    anchorRecord: RecordInstance | null,
    options?: RunActivityOptions
  ): Promise<RunActivityResult> {
    if (activity.record_map === 'GET') {
      throw new Error(`'${activity.name}' is a GET activity — read it through runQuery`);
    }
    const own: Chain = { entries: [], running: new Set([activity.id]), warnings: [], failure: null };
    chain = own;
    try {
      const result = await executeRun(activity, captured, anchorRecord, options ?? {}, null);
      if (result.status !== 'done' || result.deleted) return result;
      for (const place of own.entries) {
        if (!place) continue; // never left empty by a run that ended well
        await store.appendActivity(place.recordId, { ...place.entry, timestamp: new Date().toISOString() });
      }
      return own.warnings.length > 0 ? { ...result, warnings: [...result.warnings, ...own.warnings] } : result;
    } finally {
      chain = null;
    }
  }

  /**
   * `r.addActivity(activityId, values)` — a run a hook started (4.2): the
   * activity must be on the record type's workflow (for a create, the one
   * whose workflow lists it), may not delete or read, and may not already be
   * running in the chain. The hook's values become what a form would send,
   * their files are looked up (3.2), and the submission check runs — without
   * read rules, since the hook has already read what it passes. Answers the
   * record it ran on, read fresh.
   */
  async function startActivity(predecessorId: string, record: RecordInstance, activityId: string, values: Record<string, unknown>): Promise<RecordInstance> {
    const current = chain;
    if (!current) throw new Error('addActivity runs only inside an activity run');
    const activity = findActivity(activityId);
    if (!activity) throw new Error(`addActivity('${activityId}') — no such activity`);
    if (activity.record_map === 'DELETE') {
      throw new Error('Delete activities cannot be started from a hook — use r.delete()');
    }
    if (activity.record_map === 'GET') {
      throw new Error(`addActivity('${activityId}') — a GET reads; use invoke('${activityId}', …)`);
    }
    if (current.running.has(activity.id)) throw new Error(`'${activity.name}' is already running`);
    if (activity.record_map === 'CREATE') {
      if (!createTypeByActivity.has(activity.id)) throw new Error(`No record type's workflow creates via activity '${activity.id}'`);
    } else if (!store.getRecordTypeDef(record.typeRef).workflow.activities.some((a) => a.id === activity.id)) {
      throw new Error(`'${activity.id}' is not in ${record.typeRef}'s workflow, so it cannot run on this record`);
    }
    const anchor = activity.record_map === 'CREATE' ? null : store.lockRecord ? await store.lockRecord(record.id) : record;

    const named = (cause: unknown): Error => {
      const message = cause instanceof Error ? cause.message : String(cause);
      return new Error(`${activity.name}: ${message.trim().replace(/[.\s]+$/, '')}`);
    };
    current.running.add(activity.id);
    try {
      let captured: Record<string, unknown>;
      try {
        captured = toFormValues(activity.attributes, values, timeZone);
        if (store.fillSubmittedFiles) captured = await store.fillSubmittedFiles(activity, captured);
        const issues = await validateSubmission(self, activity, captured, anchor);
        if (issues.length > 0) throw new Error(issues.map((i) => i.message).join(' · '));
        const result = await executeRun(activity, captured, anchor, {}, { predecessorId });
        return await store.getRecord(result.recordId!);
      } catch (err) {
        // Reported once, naming the deepest started activity that failed.
        current.failure ??= named(err);
        throw current.failure;
      }
    } finally {
      current.running.delete(activity.id);
    }
  }

  async function executeRun(
    activity: ActivityDef,
    captured: Record<string, unknown>,
    anchorRecord: RecordInstance | null,
    options: RunActivityOptions,
    started: Started | null,
  ): Promise<RunActivityResult> {
    // A run a hook started skips conditions (BLUEPRINT "Workflows — one
    // kind"): the hook decided, and roles are written in conditions.
    if (!started) await enforceAvailability(activity, anchorRecord, options.condition);
    const current = chain!;

    const warnings: string[] = [];
    // Attributes declared unavailable: scripts see them as null, they never
    // write to record fields, and the waiver lands on the history entry.
    const waived = options.waived ?? {};
    // Its place among the chain's entries, reserved now so it is written
    // after the run that started it and before the runs it starts.
    const place = current.entries.length;
    current.entries.push(null);
    // A fresh system log per run. A started run keeps the causing run's to put
    // back, as a nested read does.
    const outerLog = runLog;
    runLog = [];
    try {
      // The entry's id is made now, not when the entry is written, so the run's
      // hooks can pass it on (FILES_AND_AUTOMATION_ENTRIES Part 1).
      const entryId = newEntryId();

      // Hooks see captured values coerced to their attribute's declared type (DSL_SPEC §5).
      // The live bag is shared across both hooks WITHOUT copying: hooks may write
      // attributes (`attributes.crew = …`) and the writes land on the history
      // entry below. coerceCaptured already maps empty strings to null.
      // Composite cells are normalised first: payloads may carry them nested or
      // as dotted flat keys; scripts always see them nested under the attribute.
      const stringValues = flattenCaptured(activity.attributes, captured);
      const liveAttributes = { ...coerceCaptured(activity.attributes, stringValues, timeZone) };
      const initialAttributes = { ...liveAttributes };
      // Composite values are objects, so reference identity can't detect hook
      // writes into their cells — snapshot their JSON instead.
      const initialCompositeJson = new Map<string, string>();
      for (const attr of activity.attributes) {
        if (compositeSubs(attr)) initialCompositeJson.set(attr.key, JSON.stringify(liveAttributes[attr.key]));
      }
      const scriptContext: ScriptContext = {
        liveAttributes,
        anchorRecord,
        activity: { id: activity.id, name: activity.name },
        user,
        entryId,
        invoke: (id, params) => invoke(id, params, anchorRecord),
        addActivity: (record, id, values) => startActivity(entryId, record, id, values),
      };

      warnings.push(...(await runGate(activity, scriptContext)));
      // Gate warnings are a soft stop: hand them back for the user to confirm.
      // Nothing has persisted (the gate is read-only), so cancelling is free.
      // A started run has no one to ask: it continues, and the warnings ride
      // its entry as acknowledged (the user, 2026-12-21).
      if (warnings.length > 0 && !options.acknowledgedWarnings && !started) {
        return { status: 'needs-confirmation', warnings };
      }
      // Acknowledged gate warnings ride the entry; after-hook warnings are
      // execution outcome and only travel in the result.
      const gateWarnings = [...warnings];

      let targetRecordId: string;
      let recordBefore: RecordInstance | undefined;

      if (activity.record_map === 'CREATE') {
        const typeId = createTypeByActivity.get(activity.id);
        if (!typeId) throw new Error(`No record type's workflow creates via activity '${activity.id}'`);
        // Exact-key matching: only attributes whose key matches a custom_field key are written.
        // Unmatched attributes (e.g. 'raise_notes' on the sample Raise activity) are silently dropped.
        // This is SDM §1.9.3 rule 2 — DO NOT treat it as a bug.
        const cfKeys = new Set(
          store.getRecordTypeDef(typeId).custom_fields.map(cf => cf.key)
        );
        const landing = landingFields(activity, typeId);
        const mappedFields: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(captured)) {
          const field = landing.get(k) ?? k;
          if (cfKeys.has(field) && !(k in waived)) mappedFields[field] = v; // waived: field seeds from default
        }
        const newRecord = await store.createRecord(typeId, mappedFields);
        targetRecordId = newRecord.id;
      } else if (activity.record_map === 'UPDATE') {
        // Exact-key matching against the anchor record's custom fields — SDM §1.9.5.
        const cfKeys = new Set(
          store.getRecordTypeDef(anchorRecord!.typeRef).custom_fields.map(cf => cf.key)
        );
        const landing = landingFields(activity, anchorRecord!.typeRef);
        const mappedFields: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(captured)) {
          const field = landing.get(k) ?? k;
          // Waived = "can't provide it now" — it must never blank a value
          // someone captured earlier
          if (cfKeys.has(field) && !(k in waived)) mappedFields[field] = v;
        }
        recordBefore = { ...anchorRecord!, customFields: { ...anchorRecord!.customFields } };
        await store.updateRecord(anchorRecord!.id, mappedFields);
        targetRecordId = anchorRecord!.id;
      } else if (activity.record_map === 'DELETE') {
        // Four steps, the user's sequence (2026-09-21): initiate, confirm, the
        // record and its history go, the caller is told what happened.
        //
        // **Confirm** is the platform's existing soft-stop, not a hidden
        // attribute. Until this date the engine looked for a captured attribute
        // literally named `confirm` holding the string 'DELETE' — a contract
        // stated nowhere in the model, and worse, a run that did not satisfy it
        // returned 'done' having deleted nothing. Now a delete always raises the
        // stop, so the confirmation is guaranteed rather than left to whether an
        // author remembered to ask; an author wanting their own wording adds a
        // `warn()` in the before hook and it is shown alongside.
        //
        // Never a started run: `addActivity` refuses a delete.
        const recordId = anchorRecord!.id;
        if (!options.acknowledgedWarnings) {
          return {
            status: 'needs-confirmation',
            warnings: [...warnings, `Deleting '${recordId}' also deletes its history. This cannot be undone.`],
          };
        }
        // **Referential integrity**, the same rule a hook's delete() obeys: a
        // record other records point at is refused, and the message names them.
        const blocked = await blockingReferences(store, recordId);
        if (blocked) throw new Error(blocked);
        await store.deleteRecord(recordId);
        // **The result.** `deleted` is what tells a caller the record is gone
        // rather than merely changed — the id alone cannot say which.
        return { status: 'done', warnings: [], recordId, deleted: true };
      } else {
        // ordinary capture — append against the anchor record
        targetRecordId = anchorRecord!.id;
      }

      // after hook = effects (DSL_SPEC §6–§7). It runs before the entry is
      // made so hook-written attributes and the system log land in it.
      //
      // **All or nothing** (the user, 2026-12-21): a failing after hook fails
      // the run. No entry is made, and the caller holding the writes in a
      // transaction (the server) rolls the whole run back — the record map's
      // change, the hook's writes, the runs it started. On the in-memory store,
      // which has no transaction, the record map's change stays (tests only).
      // Its queued calls wait for the request's commit, and so never go.
      //
      // The hook gets the handle for this activity (EMAIL_SERVICE 1.3) — made
      // here, when the record exists, even for a create.
      const messageIds: string[] = [];
      const addedUsers: Record<string, string[]> = {};
      if (activity.after_hook) {
        const runHandle: RunHandle = {
          entryId,
          recordId: targetRecordId,
          addMessage: (id) => { messageIds.push(id); },
          addUser: (email, roleIds) => { addedUsers[email] = [...roleIds]; },
        };
        try {
          const result = await executeScriptAsync(
            activity.after_hook,
            evalHost({ ...scriptContext, anchorRecord: await store.getRecord(targetRecordId), recordBefore, runHandle }),
            { mode: 'mutate' },
          );
          warnings.push(...result.warnings);
        } catch (err) {
          // A run this hook started failed: that failure is the reason, given
          // once. Otherwise the hook's own error.
          const reason = current.failure ?? err;
          if (started) throw reason;
          throw new AfterHookFailedError(reason instanceof Error ? reason.message : String(reason), reason, activity.name);
        }
      }

      // Entry attributes: what the user entered, plus what hooks wrote into the
      // live bag (new or changed keys), plus the run's system log under the
      // reserved `system_log` key.
      const hookWritten: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(liveAttributes)) {
        const compositeBefore = initialCompositeJson.get(k);
        if (compositeBefore !== undefined) {
          // Composite: JSON compare (cells mutate in place); store without null cells
          if (compositeBefore !== JSON.stringify(v)) hookWritten[k] = stripNullCells(v);
        } else if (!(k in initialAttributes) || initialAttributes[k] !== v) {
          hookWritten[k] = v;
        }
      }
      const entryAttributes = capturedEntryAttributes(activity, captured, stringValues, waived);
      Object.assign(entryAttributes, serializeFields(hookWritten, timeZone));
      if (runLog.length > 0) entryAttributes['system_log'] = [...runLog];
      delete entryAttributes[SYSTEM_MESSAGES];
      delete entryAttributes[SYSTEM_USERS];
      if (messageIds.length > 0) entryAttributes[SYSTEM_MESSAGES] = [...messageIds];
      if (Object.keys(addedUsers).length > 0) entryAttributes[SYSTEM_USERS] = addedUsers;

      current.entries[place] = {
        recordId: targetRecordId,
        entry: {
          id: entryId,
          activityId: activity.id,
          activityName: activity.name,
          ...(started ? { author: AUTOMATION_AUTHOR, predecessorId: started.predecessorId } : user ? { author: user.id } : {}),
          capturedAttributes: entryAttributes,
          ...(gateWarnings.length > 0 ? { warnings: gateWarnings } : {}),
          ...(Object.keys(waived).length > 0 ? { waived: { ...waived } } : {}),
        },
      };

      // After-hook warnings are informational; surfacing them is the host's
      // job — the engine has no UI channel. A started run's join the person's.
      // The gate's are left out: the person has answered them already, and a
      // host showing these would ask the same thing twice.
      const afterWarnings = warnings.slice(gateWarnings.length);
      if (started) current.warnings.push(...afterWarnings);
      return { status: 'done', warnings: afterWarnings, recordId: targetRecordId };
    } finally {
      runLog = outerLog;
    }
  }

  const self: Engine<S> = {
    store,
    timeZone,
    activityAvailabilityAsync,
    isActivityAvailableAsync: async (activity, anchorRecord) => (await activityAvailabilityAsync(activity, anchorRecord)).available,
    offeredActivities,
    runActivity,
    runQuery,
    invoke: (activityId, params, anchorRecord) => invoke(activityId, params, anchorRecord),
    evaluate: (source, script) => evaluateExpression(source, evalHost({ user, ...script })),
    evaluateAsync: (source, script) => evaluateExpressionAsync(source, evalHost({ user, ...script })),
    validateModel: (options) => validateModel(config, services, options),
    reportModelFindings: () => reportModelFindings(config, services),
  };
  return self;
}
