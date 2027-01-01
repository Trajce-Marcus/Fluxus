// The model's client projection (docs/CLIENT_TRUST_BOUNDARY.md §2): one pure
// function turning the stored model into the copy a browser on the runtime
// plane is given. One place to audit, one place to test.
//
// The rule the whole file rests on: **it builds its output by naming each field
// that goes in.** Removing fields instead (`delete config.hooks`) leaks every
// field added to the model later, until somebody remembers; naming what goes in
// makes new fields invisible until somebody deliberately exposes them. If you
// add a field to the SDM and it does not appear here, it does not reach the
// browser — which is the correct default.

import type {
  ClientActivityRawDef,
  ClientAttributeDef,
  ClientAttributeTypeConfig,
  ClientCustomFieldDef,
  ClientRecordTypeDef,
  ClientSolutionModel,
  ClientWorkflowRawDef,
  AttributeUsageDef,
  FunctionDef,
  SectionMarkerDef,
  SolutionModel,
} from '@fluxus/engine';
import { attributeFieldRef, includedActivityIds } from '@fluxus/engine';

/**
 * The record-type read surface (RBAC_COMPACT: role list, default deny, server
 * partition filter). Returns the set of type ids readable to the caller in the
 * operation, or `null` when RBAC is off (everything readable) — only when
 * auth is unconfigured (env stub). A solution that declares no `access.roles`
 * gets the empty set: nothing readable (strict, 2026-10-11; until then it read
 * open — the "adoption posture").
 * Otherwise **default deny**: a type is readable only if its `access.read`
 * lists a role the user holds. A held role set comes from `runtimeRoles`.
 *
 * The same answer governs which records ship (`records.get` and its
 * references) and which of the model ships (`projectModel`) — which is why it
 * lives here rather than in either caller.
 */
export function computeReadable(
  authConfigured: boolean | undefined,
  config: SolutionModel,
  roles: string[] | undefined,
): Set<string> | null {
  if (!authConfigured) return null; // env stub ⇒ everything open
  // Strict (ruled 2026-10-11, reversing the July "adoption posture"): a
  // solution that declares no roles shows nothing — no role, no access. Only
  // an unconfigured environment (no auth at all) stays open, above.
  if (!config.access?.roles?.length) return new Set();
  const held = new Set(roles ?? []);
  const readable = new Set<string>();
  for (const rt of config.recordTypes) {
    if ((rt.access?.read ?? []).some((r) => held.has(r))) readable.add(rt.id); // default deny
  }
  return readable;
}

/** A field's identity, what it is called, and its FK wiring — enough to display
 *  a value and to traverse a relationship. Storage constraints stay
 *  server-side; nothing in a browser builds a record. */
function clientCustomField(cf: ClientCustomFieldDef): ClientCustomFieldDef {
  return {
    key: cf.key,
    ...(cf.label !== undefined ? { label: cf.label } : {}),
    type: cf.type,
    ...(cf.fk_record_type !== undefined ? { fk_record_type: cf.fk_record_type } : {}),
    ...(cf.fk_display_field !== undefined ? { fk_display_field: cf.fk_display_field } : {}),
  };
}

/**
 * Everything that decides how a value is captured and displayed — including
 * `max_count`, which the widget checks so the user is stopped at the add tile
 * rather than at submit. It is client-side **validation**, never enforcement:
 * `validateSubmission` is what actually holds the ceiling.
 *
 * `max_size_mb` stays server-side: it gates the presign, before any bytes move.
 */
function clientTypeConfig(cfg: ClientAttributeTypeConfig): ClientAttributeTypeConfig {
  const out: ClientAttributeTypeConfig = {};
  if (cfg.fk_record_type !== undefined) out.fk_record_type = cfg.fk_record_type;
  // The field a reference attribute fills, which is what names the type its
  // picker browses. Missing here until 2026-09-18 — the same omission as
  // `source`, from the same commit — so a `field`-typed reference had no
  // target in the browser and its picker refused to open.
  if (cfg.field !== undefined) out.field = cfg.field;
  // The field a reference attribute fills, which is what names the type its
  // picker browses. Missing here until 2026-09-18 — the same omission as
  // `source`, from the same commit — so a `field`-typed reference had no
  // target in the browser and its picker refused to open.
  if (cfg.values !== undefined) out.values = cfg.values;
  if (cfg.expression !== undefined) out.expression = cfg.expression;
  if (cfg.multi !== undefined) out.multi = cfg.multi;
  if (cfg.datasource !== undefined) out.datasource = cfg.datasource;
  if (cfg.key_field !== undefined) out.key_field = cfg.key_field;
  if (cfg.display_field !== undefined) out.display_field = cfg.display_field;
  if (cfg.columns !== undefined) out.columns = cfg.columns;
  if (cfg.multiline !== undefined) out.multiline = cfg.multiline;
  if (cfg.decimal_places !== undefined) out.decimal_places = cfg.decimal_places;
  if (cfg.accept !== undefined) out.accept = cfg.accept;
  if (cfg.max_count !== undefined) out.max_count = cfg.max_count;
  if (cfg.attributes !== undefined) out.attributes = cfg.attributes.map(clientUsage);
  return out;
}

/** A usage wrapper is client-facing in full — every field on it decides what
 *  the form does. Keep it that way: this is a whitelist, so a field added to
 *  `AttributeUsageDef` and not added here is silently dropped and whatever
 *  depends on it stops working in the browser only. `source` was exactly that
 *  between 2026-09-15 and 2026-09-17 — the WBS create form asked for the
 *  project the page was already showing. `usageFieldsAreDecided` in
 *  test/projection.test.ts fails the next omission. */
function clientUsage(usage: AttributeUsageDef): AttributeUsageDef {
  return {
    attribute_ref: usage.attribute_ref,
    ...(usage.source !== undefined ? { source: usage.source } : {}),
    ...(usage.default_value !== undefined ? { default_value: usage.default_value } : {}),
    ...(usage.show_condition !== undefined ? { show_condition: usage.show_condition } : {}),
    ...(usage.required !== undefined ? { required: usage.required } : {}),
    ...(usage.validation !== undefined ? { validation: usage.validation } : {}),
    ...(usage.validation_message !== undefined ? { validation_message: usage.validation_message } : {}),
    ...(usage.can_waive !== undefined ? { can_waive: usage.can_waive } : {}),
  };
}

/**
 * Validation expressions ship deliberately: the client needs them for inline
 * validation, they are not secret (the user discovers the rule by hitting it
 * anyway), and the server revalidates regardless.
 */
function clientAttribute(attr: ClientAttributeDef): ClientAttributeDef {
  return {
    key: attr.key,
    label: attr.label,
    description: attr.description,
    type: attr.type,
    ...(attr.type_config !== undefined ? { type_config: clientTypeConfig(attr.type_config) } : {}),
    ...(attr.source !== undefined ? { source: attr.source } : {}),
    ...(attr.show_condition !== undefined ? { show_condition: attr.show_condition } : {}),
    ...(attr.required !== undefined ? { required: attr.required } : {}),
    ...(attr.validation !== undefined ? { validation: attr.validation } : {}),
    ...(attr.validation_message !== undefined ? { validation_message: attr.validation_message } : {}),
    ...(attr.can_waive !== undefined ? { can_waive: attr.can_waive } : {}),
  };
}

/** The form definition — never the hooks, which are the whole prize (§2),
 *  and never the availability condition: the server answers which actions are
 *  offered (`page.activities`, ACTIONS_OFFERED_BY_SERVER), so the browser has
 *  no use for it. */
function clientActivity(act: ClientActivityRawDef): ClientActivityRawDef {
  return {
    id: act.id,
    name: act.name,
    description: act.description,
    ...(act.record_map !== undefined ? { record_map: act.record_map } : {}),
    attributes: act.attributes.map((entry) =>
      'attribute_ref' in entry
        ? clientUsage(entry)
        : ({ section: entry.section, ...(entry.description !== undefined ? { description: entry.description } : {}) } satisfies SectionMarkerDef),
    ),
  };
}

function clientRecordType(rt: ClientRecordTypeDef): ClientRecordTypeDef {
  return {
    id: rt.id,
    name: rt.name,
    description: rt.description,
    workflow_ref: rt.workflow_ref,
    custom_fields: rt.custom_fields.map(clientCustomField),
  };
}

/** Every FluxScript source that survives the trim — the reachability roots for
 *  named functions below. */
function shippedExpressions(
  activities: ClientActivityRawDef[],
  attributes: ClientAttributeDef[],
): string[] {
  const sources: string[] = [];
  const push = (source: string | undefined) => {
    if (source) sources.push(source);
  };
  for (const act of activities) {
    for (const entry of act.attributes) {
      if (!('attribute_ref' in entry)) continue;
      push(entry.default_value);
      push(entry.show_condition);
      push(entry.validation);
    }
  }
  for (const attr of attributes) {
    push(attr.show_condition);
    push(attr.validation);
    push(attr.type_config?.datasource);
  }
  return sources;
}

/** Bare-name calls, the only way FluxScript reaches a named function. Matching
 *  is deliberately loose — an over-inclusive scan ships a function nobody
 *  calls, an under-inclusive one breaks an expression at runtime. */
const CALLS = /([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;

function calledNames(source: string): Set<string> {
  const names = new Set<string>();
  for (const [, name] of source.matchAll(CALLS)) names.add(name.toLowerCase());
  return names;
}

/**
 * Functions reachable from a shipped expression, transitively — a shipped
 * function may call another. First cut per §2: no further pruning inside a
 * body. Hook-only helpers never ship, which is the point: they are hook logic
 * living under another name.
 */
function reachableFunctions(all: FunctionDef[], sources: string[]): FunctionDef[] {
  if (all.length === 0) return [];
  const byName = new Map(all.map((fn) => [fn.name.toLowerCase(), fn]));
  const kept = new Map<string, FunctionDef>();
  const queue = sources.flatMap((source) => [...calledNames(source)]);
  while (queue.length > 0) {
    const name = queue.pop()!;
    const fn = byName.get(name);
    if (!fn || kept.has(name)) continue;
    kept.set(name, fn);
    const body = Array.isArray(fn.body) ? fn.body.join('\n') : fn.body;
    queue.push(...calledNames(body));
  }
  return all.filter((fn) => kept.has(fn.name.toLowerCase()));
}

/**
 * The stored model → the copy this caller gets, trimmed by role.
 *
 * Two cuts are described in §2; this is the first, the security one. The second
 * — trimming by page, the larger payload win — waits on the page declaration
 * (§7) and lands as a second option on this same function.
 *
 * The solution's `default_menu` is not sent (2026-10-18): the Runtime's menu is
 * the operation's app menu, which `apps.user` builds for each caller
 * (APPS_AND_INSTANCES §2.5).
 */
export function projectModel(
  config: SolutionModel,
  { roles, enforced, appLists }: {
    roles: string[] | undefined;
    enforced: boolean | undefined;
    /**
     * The lists of the apps this caller may run (APPS_AND_INSTANCES step 5):
     * each is sent holding only its app's own activities — those no record
     * type's workflow lists — so the browser can find and open them. What
     * else a list holds arrives with its record types, or not at all.
     */
    appLists?: ReadonlySet<string>;
  },
): ClientSolutionModel {
  const readable = computeReadable(enforced, config, roles);

  // Unreadable record types go entirely, and their workflows and activities
  // with them — an activity you could never run on a record you could never
  // read is not "unrunnable" by a second rule, it is the same rule.
  const recordTypes = config.recordTypes.filter((rt) => readable === null || readable.has(rt.id));
  const shippedWorkflowIds = new Set(recordTypes.map((rt) => rt.workflow_ref));
  const typedWorkflowIds = new Set(config.recordTypes.map((rt) => rt.workflow_ref));
  const typed = includedActivityIds({ workflows: config.workflows.filter((wf) => typedWorkflowIds.has(wf.id)) });
  const workflows: ClientWorkflowRawDef[] = [
    ...config.workflows
      .filter((wf) => shippedWorkflowIds.has(wf.id))
      .map((wf) => ({
        id: wf.id,
        name: wf.name,
        description: wf.description,
        activities: wf.activities.map((usage) => ({ activity_ref: usage.activity_ref })),
      })),
    ...config.workflows
      .filter((wf) => appLists?.has(wf.id) && !typedWorkflowIds.has(wf.id))
      .map((wf) => ({
        id: wf.id,
        name: wf.name,
        description: wf.description,
        activities: wf.activities.filter((usage) => !typed.has(usage.activity_ref)).map((usage) => ({ activity_ref: usage.activity_ref })),
      }))
      // A list with none of its app's own is not sent: nothing in it is new.
      .filter((wf) => wf.activities.length > 0),
  ];

  // The activity pool is trimmed the same way: only activities a shipped
  // workflow lists. One listed by two shipped workflows is sent once; one no
  // shipped workflow lists is not sent (APPS_AND_INSTANCES §1.3).
  const shippedActivityIds = includedActivityIds({ workflows });
  const activities = config.activities
    .filter((act) => shippedActivityIds.has(act.id))
    .map(clientActivity);

  // The attribute pool ships by reference, not wholesale: an attribute reached
  // only by a workflow that did not survive describes a form this caller can
  // never open. Composites reach further pool attributes through their
  // sub-usages, so the walk is transitive.
  const pool = new Map(config.attributes.map((a) => [a.key, a]));
  const referenced = new Set<string>();
  const reach = (key: string) => {
    if (referenced.has(key)) return;
    const attr = pool.get(key);
    if (!attr) return; // dangling refs are a save-time error, not this function's business
    referenced.add(key);
    for (const sub of attr.type_config?.attributes ?? []) reach(sub.attribute_ref);
  };
  for (const act of activities) {
    for (const entry of act.attributes) {
      if ('attribute_ref' in entry) reach(entry.attribute_ref);
    }
  }
  const attributes = config.attributes.filter((a) => referenced.has(a.key)).map(clientAttribute);

  const functions = reachableFunctions(config.functions ?? [], shippedExpressions(activities, attributes));

  return {
    attributes,
    activities,
    recordTypes: recordTypes.map(clientRecordType),
    workflows,
    // Absent stays absent, as everywhere else in the model.
    ...(functions.length > 0 ? { functions } : {}),
  };
}

/**
 * The model a visitor receives (PUBLIC_ACCESS §4 B): only what the public app
 * needs. Its list's activities and the GETs its forms call, with their
 * attributes; the workflows of the record types they run on, trimmed to
 * those; its list itself, holding the app's own activities; those record
 * types, and the page record's type, with only the fields used — a listed
 * activity's attribute of the same key, or a field an attribute names; the
 * functions all that reaches. No hooks, no access rules, no other record
 * type. The app's definition comes with the app.
 */
export function projectPublicAppModel(
  config: SolutionModel,
  { listWorkflowId, formGets, pageRecordType }: { listWorkflowId: string | null; formGets: ReadonlySet<string>; pageRecordType: string | null },
): ClientSolutionModel {
  const list = listWorkflowId ? config.workflows.find((wf) => wf.id === listWorkflowId) : undefined;
  const keep = new Set([...(list?.activities.map((u) => u.activity_ref) ?? []), ...formGets]);
  const activities = config.activities.filter((act) => keep.has(act.id)).map(clientActivity);

  // Attributes by reference, transitively through composites.
  const pool = new Map(config.attributes.map((a) => [a.key, a]));
  const referenced = new Set<string>();
  const reach = (key: string) => {
    if (referenced.has(key)) return;
    const attr = pool.get(key);
    if (!attr) return;
    referenced.add(key);
    for (const sub of attr.type_config?.attributes ?? []) reach(sub.attribute_ref);
  };
  for (const act of activities) for (const entry of act.attributes) if ('attribute_ref' in entry) reach(entry.attribute_ref);
  const attributes = config.attributes.filter((a) => referenced.has(a.key)).map(clientAttribute);

  // The fields used: a field named like a listed activity's attribute, or one
  // an attribute names (`type_config.field`, "rt_jobs.customer").
  const usedFields = new Map<string, Set<string>>();
  const useField = (typeId: string, key: string) => {
    if (!usedFields.has(typeId)) usedFields.set(typeId, new Set());
    usedFields.get(typeId)!.add(key);
  };
  for (const attr of attributes) {
    const ref = attributeFieldRef(attr.type_config as Record<string, unknown> | undefined);
    if (ref) useField(ref.typeId, ref.fieldKey);
  }

  const typedWorkflowIds = new Set(config.recordTypes.map((rt) => rt.workflow_ref));
  const workflows: ClientWorkflowRawDef[] = [];
  const recordTypes: ClientRecordTypeDef[] = [];
  for (const rt of config.recordTypes) {
    const wf = config.workflows.find((w) => w.id === rt.workflow_ref);
    const listed = (wf?.activities ?? []).filter((u) => keep.has(u.activity_ref));
    const named = usedFields.has(rt.id) || rt.id === pageRecordType;
    if (listed.length === 0 && !named) continue;
    for (const u of listed) {
      const act = config.activities.find((a) => a.id === u.activity_ref);
      for (const entry of act?.attributes ?? []) if ('attribute_ref' in entry) useField(rt.id, entry.attribute_ref);
    }
    const fields = usedFields.get(rt.id) ?? new Set<string>();
    recordTypes.push(clientRecordType({ ...rt, custom_fields: rt.custom_fields.filter((cf) => fields.has(cf.key)) }));
    if (wf) workflows.push({ id: wf.id, name: wf.name, description: wf.description, activities: listed.map((u) => ({ activity_ref: u.activity_ref })) });
  }
  // The list itself, holding the app's own activities (those no record type's
  // workflow lists) — how the page finds them, as for any app.
  if (list && !typedWorkflowIds.has(list.id)) {
    const typed = includedActivityIds({ workflows: config.workflows.filter((wf) => typedWorkflowIds.has(wf.id)) });
    const own = list.activities.filter((u) => !typed.has(u.activity_ref));
    if (own.length > 0) workflows.push({ id: list.id, name: list.name, description: list.description, activities: own.map((u) => ({ activity_ref: u.activity_ref })) });
  }

  const functions = reachableFunctions(config.functions ?? [], shippedExpressions(activities, attributes));
  return { attributes, activities, recordTypes, workflows, ...(functions.length > 0 ? { functions } : {}) };
}
