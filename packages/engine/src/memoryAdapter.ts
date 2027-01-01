import { v7 as uuidv7 } from 'uuid';
import type { Store } from './store';
import type { ActivityDef, AttributeDef, AttributeUsageDef, RecordTypeDef, WorkflowDef, RecordInstance, ActivityHistoryEntry, ClientSolutionModel, ReverseRefEntry } from './types';
import { DEFAULT_TIME_ZONE } from '@fluxus/dsl';
import { activityHooks, coerceValue, joinScript } from './bridge';
import { RecordAccessDeniedError } from './errors';

// THE Store in memory: all reference-Store behaviour (workflow resolution,
// constraint checks, staged mutation halves) with no storage attached. Browser
// hosts fill one from @fluxus/client's snapshot and evaluate against it
// immediately. The server does not hold records in one any more
// (SERVER_DATA_LOADING step 2): its database store uses one, empty, for the
// model, and shapes new records with `shapeNewRecord` below.

export interface MemoryAdapterOptions {
  initialRecords?: Iterable<readonly [string, RecordInstance]>;
}

/**
 * A reference's label without the record behind it (CONSOLE_RECORD_FETCHING
 * §4): what a list row's reference column shows — `label` is the display
 * field `field` of record `id`, of type `typeRef`. Sent beside a list's rows.
 */
export interface ReferenceLabel { id: string; typeRef: string; field: string; label: string }

/** An attribute as one activity uses it: the usage's settings over the pool's.
 *  `required` does not fall back to the pool's once a usage sets anything
 *  (SPEC, "Defect: `resolveUsage` drops the pool's `required`"). */
export function mergeUsage(def: AttributeDef, usage: AttributeUsageDef): AttributeDef {
  if (!(usage.show_condition || usage.required || usage.validation || usage.can_waive || usage.source || usage.default_value)) return def;
  return {
    ...def,
    source: usage.source ?? def.source,
    default_value: usage.default_value,
    show_condition: usage.show_condition ?? def.show_condition,
    required: usage.required,
    validation: usage.validation ?? def.validation,
    validation_message: usage.validation_message ?? def.validation_message,
    can_waive: usage.can_waive ?? def.can_waive,
  };
}

export class MemoryAdapter implements Store {
  protected recordTypes: RecordTypeDef[];
  protected workflows: Map<string, WorkflowDef>;
  protected activities: Map<string, ActivityDef>;
  protected records: Map<string, RecordInstance>;
  private listeners: Set<() => void> = new Set();
  private reverseIndex: Map<string, ReverseRefEntry[]>;

  // Either grade of config (CLIENT_TRUST_BOUNDARY §2): the server host builds
  // one from the full model, a browser host from the trimmed copy. Nothing here
  // needs a field the trim removes — the client never builds a record and never
  // runs a hook — so the narrow grade is the honest parameter type.
  constructor(model: ClientSolutionModel, options: MemoryAdapterOptions = {}) {
    this.recordTypes = model.recordTypes;

    // Build an attribute lookup keyed by attribute.key, then resolve each
    // activity's attribute_ref wrappers into full AttributeDef objects.
    // Section markers resolve to pseudo-defs of type 'section' (presentation
    // only — no key to capture against). A composite def's
    // type_config.attributes (sub-usages) resolve through the same merge into
    // `sub_attributes` — a composite is a mini-form over pool attributes.
    const attrMap = new Map(model.attributes.map(a => [a.key, a]));
    const resolveUsage = (usage: AttributeUsageDef): AttributeDef => {
      const def = attrMap.get(usage.attribute_ref);
      if (!def) throw new Error(`Attribute not found: ${usage.attribute_ref}`);
      const merged = mergeUsage(def, usage);
      if (merged.type !== 'composite') return merged;
      return { ...merged, sub_attributes: (merged.type_config?.attributes ?? []).map(resolveUsage) };
    };
    // Each pool activity is resolved once, so two workflows listing one
    // activity hand back the same object.
    let sectionSeq = 0;
    this.activities = new Map((model.activities ?? []).map(act => {
      // Hooks may be written as arrays of lines in the JSON — joined here;
      // absent altogether on a client model, where they resolve to null.
      const hooks = activityHooks(act);
      const resolved: ActivityDef = {
        ...act,
        before_hook: hooks.before,
        after_hook: hooks.after,
        // Same array-of-lines convenience as hooks; absent on a client
        // model, where the query never leaves the server.
        returns: joinScript((act as { returns?: string | string[] }).returns),
        attributes: act.attributes.map(entry =>
          'attribute_ref' in entry
            ? resolveUsage(entry)
            : {
                key: `_section_${++sectionSeq}`,
                label: entry.section,
                description: entry.description ?? '',
                type: 'section',
              }
        ),
      };
      return [act.id, resolved];
    }));
    // A workflow is its references, filled from the pool in its order.
    this.workflows = new Map(model.workflows.map(wf => [
      wf.id,
      {
        id: wf.id,
        name: wf.name,
        description: wf.description,
        activities: wf.activities.map(usage => {
          const act = this.activities.get(usage.activity_ref);
          if (!act) throw new Error(`Activity not found: ${usage.activity_ref} (workflow ${wf.id})`);
          return act;
        }),
      },
    ]));

    this.reverseIndex = new Map();
    for (const rt of this.recordTypes) {
      for (const cf of rt.custom_fields) {
        if (cf.type === 'fk_ref' && cf.fk_record_type) {
          const bucket = this.reverseIndex.get(cf.fk_record_type) ?? [];
          bucket.push({ sourceTypeId: rt.id, fieldKey: cf.key });
          this.reverseIndex.set(cf.fk_record_type, bucket);
        }
      }
    }

    this.records = new Map(options.initialRecords ?? []);
  }

  /**
   * Records the server would not send this caller — a reference to a record
   * of a type they may not read (2026-10-12). Reading one throws
   * `RecordAccessDeniedError` rather than reporting it missing, so a page
   * says "Record access denied" where it would have shown it, instead of a
   * blank that reads as "there is none".
   */
  private withheld = new Set<string>();

  /** Labels held without their records, keyed by id and display field. */
  private labels = new Map<string, ReferenceLabel>();

  /** Persistence hook, called after every mutation — no-op in memory. */
  protected persist(): void {}

  allRecords(): RecordInstance[] {
    return [...this.records.values()];
  }

  // Swap the whole snapshot and notify subscribers — how a client host
  // rebuilds it from what it holds without changing the adapter (or engine)
  // identity its UI is wired to. `withheld` replaces the set of records the
  // server would not send (see `withheld` above), `labels` the labels held
  // without their records.
  replaceRecords(
    records: Iterable<readonly [string, RecordInstance]>,
    withheld: Iterable<string> = [],
    labels: Iterable<ReferenceLabel> = [],
  ): void {
    this.records = new Map(records);
    this.withheld = new Set([...withheld].filter((id) => !this.records.has(id)));
    this.labels = new Map([...labels].map((l) => [`${l.id}\u0000${l.field}`, l]));
    this.persist();
    this.notify();
  }

  // Add or replace some records without touching the rest. No host calls it
  // since 2026-11-09 — the client rebuilds the snapshot from what it holds
  // through `replaceRecords` (CONSOLE_RECORD_FETCHING §3).
  mergeRecords(records: Iterable<readonly [string, RecordInstance]>, withheld: Iterable<string> = []): void {
    for (const [id, record] of records) {
      this.records.set(id, record);
      this.withheld.delete(id);
    }
    for (const id of withheld) if (!this.records.has(id)) this.withheld.add(id);
    this.persist();
    this.notify();
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private notify(): void {
    this.listeners.forEach(cb => cb());
  }

  /** Every resolved workflow, orphans included (Store.listWorkflows). */
  listWorkflows(): WorkflowDef[] {
    return [...this.workflows.values()];
  }

  /** The resolved activity pool, used or not (Store.listActivities). */
  listActivities(): ActivityDef[] {
    return [...this.activities.values()];
  }

  listRecordTypes(): RecordTypeDef[] {
    return this.recordTypes;
  }

  getRecordTypeDef(typeId: string): RecordTypeDef & { workflow: WorkflowDef } {
    const rt = this.recordTypes.find(r => r.id === typeId);
    if (!rt) throw new Error(`RecordType not found: ${typeId}`);
    const workflow = this.workflows.get(rt.workflow_ref);
    if (!workflow) throw new Error(`Workflow not found: ${rt.workflow_ref}`);
    return { ...rt, workflow };
  }

  getRecordTypeData(typeId: string): RecordInstance[] {
    return [...this.records.values()].filter(r => r.typeRef === typeId);
  }

  getRecord(recordId: string): RecordInstance {
    const r = this.records.get(recordId);
    if (!r) {
      if (this.withheld.has(recordId)) throw new RecordAccessDeniedError(recordId);
      throw new Error(`Record not found: ${recordId}`);
    }
    return r;
  }

  // Validate + shape a create without persisting — the staging half of createRecord.
  // Hooks build records while their script runs and insert only on commit.
  buildRecord(typeId: string, customFields: Record<string, unknown>): RecordInstance {
    const rt = this.recordTypes.find(r => r.id === typeId);
    if (!rt) throw new Error(`RecordType not found: ${typeId}`);
    const record = shapeNewRecord(rt, customFields);

    for (const { key, value } of uniqueValues(rt, record.customFields)) {
      const clash = [...this.records.values()].find(
        r => r.typeRef === typeId && String(r.customFields[key] ?? '') === value
      );
      if (clash) throw new Error(`"${key}" must be unique — "${value}" already exists`);
    }

    // Record identity is (scope, id): an id must be unique across ALL record
    // types in the scope, not just its own type — storage keys on it. Kept as a
    // guard rather than dropped with the natural keys: it is one map lookup,
    // and it fails loudly rather than silently overwriting a record of another
    // type if an id ever arrives from somewhere other than shapeNewRecord.
    const clashingId = this.records.get(record.id);
    if (clashingId) {
      throw new Error(
        `Record id "${record.id}" already exists as ${clashingId.typeRef} — ids must be unique across all record types`,
      );
    }

    return record;
  }

  insertRecord(record: RecordInstance): void {
    this.records.set(record.id, record);
    this.persist();
    this.notify();
  }

  createRecord(typeId: string, customFields: Record<string, unknown>): RecordInstance {
    const record = this.buildRecord(typeId, customFields);
    this.insertRecord(record);
    return record;
  }

  // Constraint check for an update without applying it — the staging half of updateRecord.
  validateUpdate(recordId: string, fields: Record<string, unknown>): void {
    const r = this.records.get(recordId);
    if (!r) throw new Error(`Record not found: ${recordId}`);
    const rt = this.recordTypes.find(t => t.id === r.typeRef);
    for (const cf of rt?.custom_fields ?? []) {
      if (!(cf.key in fields)) continue;
      const newVal = String(fields[cf.key] ?? '').trim();
      if (cf.immutable && newVal !== String(r.customFields[cf.key] ?? ''))
        throw new Error(`"${cf.key}" is immutable and cannot be changed`);
      if (cf.unique && newVal) {
        const clash = [...this.records.values()].find(
          rec => rec.typeRef === r.typeRef && rec.id !== recordId && String(rec.customFields[cf.key] ?? '') === newVal
        );
        if (clash) throw new Error(`"${cf.key}" must be unique — "${newVal}" already exists`);
      }
    }
  }

  updateRecord(recordId: string, fields: Record<string, unknown>): void {
    this.validateUpdate(recordId, fields);
    const r = this.records.get(recordId)!;
    const rt = this.recordTypes.find(t => t.id === r.typeRef);
    r.customFields = { ...r.customFields, ...(rt ? coerceFieldValues(rt, fields) : fields) };
    this.persist();
    this.notify();
  }

  deleteRecord(recordId: string): void {
    if (!this.records.has(recordId)) throw new Error(`Record not found: ${recordId}`);
    this.records.delete(recordId);
    this.persist();
    this.notify();
  }

  appendActivity(recordId: string, entry: ActivityHistoryEntry): void {
    const r = this.records.get(recordId);
    if (!r) throw new Error(`Record not found: ${recordId}`);
    r.activityHistory = [...r.activityHistory, entry];
    this.persist();
    this.notify();
  }

  // A held record answers first; then a label held without its record, only
  // for the type and display field it was resolved with; else the raw id.
  resolveDisplayLabel(fkRecordType: string, fkDisplayField: string | undefined, rawId: string): string {
    if (!rawId) return '';
    if (!fkDisplayField) return rawId;
    const record = this.records.get(rawId);
    if (record) return record.typeRef === fkRecordType ? String(record.customFields[fkDisplayField] ?? rawId) : rawId;
    const held = this.labels.get(`${rawId}\u0000${fkDisplayField}`);
    return held && held.typeRef === fkRecordType ? held.label : rawId;
  }

  getReverseRefs(targetTypeId: string): ReverseRefEntry[] {
    return this.reverseIndex.get(targetTypeId) ?? [];
  }

  getRecordsByField(typeId: string, fieldKey: string, value: string): RecordInstance[] {
    return [...this.records.values()].filter(
      r => r.typeRef === typeId && String(r.customFields[fieldKey] ?? '') === value
    );
  }

  /**
   * What a record type's field points at — a plain lookup, no policy.
   *
   * Called with the field a reference attribute **declares**
   * (`type_config.field`, `rt_wbs_nodes.parent_id`), which is how one target
   * is stated in one place: the attribute names the field, the field names the
   * type it references.
   */
  resolveAttributeTarget(typeId: string, attrKey: string): string | undefined {
    const rt = this.recordTypes.find(r => r.id === typeId);
    const cf = rt?.custom_fields.find(c => c.key === attrKey);
    return cf?.type === 'fk_ref' ? cf.fk_record_type : undefined;
  }

  resolveAttributeDisplayField(typeId: string, attrKey: string): string | undefined {
    const rt = this.recordTypes.find(r => r.id === typeId);
    if (!rt) return undefined;
    const cf = rt.custom_fields.find(c => c.key === attrKey);
    if (!cf || cf.type !== 'fk_ref') return undefined;
    return cf.fk_display_field;
  }
}

/**
 * Numbers are stored as numbers (2026-09-22, correcting a defect).
 *
 * `runActivity` wrote the raw captured bag straight into the record, so a
 * `decimal` field kept whatever the form's `<input>` handed over — the CBS
 * budgets read `"2400000"`, a string. The coercion existed the whole time and
 * ran on the way to the hooks; it simply never reached storage. The cost was
 * paid downstream: `+` concatenated instead of adding, so no script could
 * total anything, and sorting a money column compared text.
 *
 * Every write into a record field passes through here — activity writes and
 * hook writes both land in `buildRecord`/`updateRecord` of whichever store,
 * which is why this is the one place it belongs.
 *
 * **A blank is stored as null, never `''`** (the user's ruling, 2026-09-26) —
 * whatever the field's type, and whitespace-only text counts as blank. This
 * reverses the rule written here on 2026-09-22 that a blank stays `''`
 * "because blank already means blank everywhere": it did not — a record query
 * reads `''` as null while the rest of the DSL read it as text, so the same
 * field needed `is null` in a filter and `= ''` beside it.
 *
 * A string that is not a number (`"2,400,000"`, a typo) still stays as typed,
 * so a bad value stays visible instead of silently becoming null.
 */
export function coerceFieldValues(rt: RecordTypeDef, fields: Record<string, unknown>): Record<string, unknown> {
  const numeric = new Set(rt.custom_fields.filter(cf => cf.type === 'int' || cf.type === 'decimal').map(cf => cf.key));
  const out: Record<string, unknown> = { ...fields };
  for (const key of Object.keys(out)) {
    const value = out[key];
    if (typeof value !== 'string') continue;
    if (value.trim() === '') {
      out[key] = null;
      continue;
    }
    if (!numeric.has(key)) continue;
    const coerced = coerceValue('decimal', value.trim(), DEFAULT_TIME_ZONE); // a number: the zone plays no part
    if (typeof coerced === 'number') out[key] = coerced;
  }
  return out;
}

/**
 * A new record of a type — defaults merged, numbers coerced, required fields
 * checked, its own id issued — before any store has checked uniqueness, which
 * needs the other records and so is each store's own.
 */
export function shapeNewRecord(rt: RecordTypeDef, customFields: Record<string, unknown>): RecordInstance {
  // Every declared field is present from the start — null when it has no
  // default (a blank is null, 2026-09-26; before, it started as `''`).
  const defaults = Object.fromEntries(rt.custom_fields.map(cf => [cf.key, cf.default ?? null]));
  const merged = coerceFieldValues(rt, { ...defaults, ...customFields });

  for (const cf of rt.custom_fields) {
    const val = String(merged[cf.key] ?? '').trim();
    if (cf.required && !val) throw new Error(`"${cf.key}" is required`);
  }

  // **Every record gets its own id** (ruled 2026-09-18). A record type could
  // nominate a field to key on (`id_field`), and the WBS keyed on its code —
  // which made the code load-bearing in three ways it was never meant to be:
  // deleting a node reserved its code forever against the reporting rows that
  // outlive it, renaming one left the id saying the old code, and two
  // solutions picking the same short code collided across types. The code is
  // a value; identity is the platform's to issue.
  //
  // UUIDv7, not v4: it leads with a timestamp, so ids sort by creation and
  // inserts land at the end of the index instead of scattering across it.
  return { id: newRecordId(), typeRef: rt.id, customFields: merged, activityHistory: [] };
}

/** A new record's id — the platform's to issue, UUIDv7 (see shapeNewRecord). */
export function newRecordId(): string {
  return uuidv7();
}

/**
 * A new activity history entry's id — UUIDv7 like a record's, made when the
 * entry is made and never changed (FILES_AND_AUTOMATION_ENTRIES Part 1).
 */
export function newEntryId(): string {
  return uuidv7();
}

/** The values a record would hold in its type's unique fields — what each store checks for a clash. */
export function uniqueValues(rt: RecordTypeDef, fields: Record<string, unknown>): { key: string; value: string }[] {
  const out: { key: string; value: string }[] = [];
  for (const cf of rt.custom_fields) {
    if (!cf.unique || !(cf.key in fields)) continue;
    const value = String(fields[cf.key] ?? '').trim();
    if (value) out.push({ key: cf.key, value });
  }
  return out;
}
