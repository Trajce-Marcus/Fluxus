// ── SDM config types (shape of the hand-edited JSON) ─────────────────────────
//
// Every config type comes in two grades (docs/CLIENT_TRUST_BOUNDARY.md §2):
// a `Client*` grade — what a browser on the RUNTIME plane is given — and the
// full grade, which **extends** it with the fields only the server and the
// design plane may see. The narrow one is declared first and the full one
// extends it, deliberately: code typed against the narrow grade cannot compile
// a reference to a stripped field, so the trim is structurally unreachable
// rather than merely filtered at runtime. `projectModel` (server) is the one
// place that turns the full grade into the narrow one.

export interface ClientCustomFieldDef {
  key: string;
  /**
   * What a person is shown where the field appears — grid headings, the record
   * view, the schema navigator. **Optional, and the key is the fallback**: the
   * key was the only name a field had until 2026-08-09, so every stored field
   * predates this and a missing label must read as "use the key". Go through
   * `fieldLabel(cf)` rather than reading it directly, so the fallback is one
   * rule rather than a habit.
   */
  label?: string;
  type: string; // "text" | "int" | "bool" | "date" | "fk_ref" | ...
  fk_record_type?: string;   // required when type === "fk_ref"
  fk_display_field?: string; // required when type === "fk_ref"
}

/** Storage constraints are the server's business — nothing client-side builds
 *  a record, so a browser is given the field's identity and its FK wiring
 *  (which it needs to display and to traverse) and nothing else. */
export interface CustomFieldDef extends ClientCustomFieldDef {
  default?: string;
  required?: boolean;
  unique?: boolean;
  immutable?: boolean;
  indexed?: boolean;
}

export interface ClientAttributeTypeConfig {
  fk_record_type?: string;
  /**
   * `reference` attributes: the field this attribute fills, fully qualified —
   * `rt_wbs_nodes.parent_id` (2026-09-15). The attribute key is an identity
   * for a captured value, not a pointer to a field; stating the field here
   * lets many attributes land in a `parent_id` on different record types, each
   * validated against that type's own declaration. The target comes from the
   * named field, so it is never repeated and the two cannot disagree.
   */
  field?: string;
  values?: string[];
  expression?: unknown;
  /**
   * Cardinality flag (ATTRIBUTE_TYPES_FILES_SCALARS §2): when true the captured
   * value is always an array and `required` means ≥ 1 item. Legal on every type
   * except composite (repeating composites deferred, §11). Replaces the former
   * `list`-only `selection: 'multi'` — one spelling of cardinality platform-wide.
   */
  multi?: boolean;
  // ── 'list' attributes (DSL-driven) ──
  /** FluxScript expression yielding a list: literal, records query, or service call. */
  datasource?: string;
  /** Field used as the stored value (default 'id' for record datasources). */
  key_field?: string;
  /** Field shown to the user (default 'name'). */
  display_field?: string;
  columns?: string[];
  // ── 'text' attributes ──
  /** Render as a textarea — one value with many lines (§1); NOT the multi mechanism. */
  multiline?: boolean;
  // ── 'decimal' attributes ──
  /** Input step + display rounding — presentation only, like `multiline` (§1). */
  decimal_places?: number;
  // ── 'photo' / 'file' attributes (§1) ──
  /** 'file' only: file-dialog filter — a list of extensions/MIME types. */
  accept?: string[];
  /**
   * Per-attribute file-count ceiling for a multi value. Ships to the client so
   * the widget can stop the user at the add tile — **validation, never
   * enforcement**: `validateSubmission` holds the real ceiling at submit.
   */
  max_count?: number;
  // ── 'composite' attributes (one question's row of sub-fields) ──
  /**
   * The sub-attributes of a composite: usage wrappers pointing at REAL pool
   * attributes (same shape an activity's attribute list uses, overrides
   * included) — reuse over inline definitions (ruled 2026-07-18). Any type
   * except 'composite' (no nesting) and 'reference' (parked). A captured cell
   * is addressed `attr.sub` — one dot.
   */
  attributes?: AttributeUsageDef[];
}

/** The presign gate (CLIENT_TRUST_BOUNDARY §2): this ceiling is applied before
 *  any bytes move, so the browser is not told it. */
export interface AttributeTypeConfig extends ClientAttributeTypeConfig {
  /** Per-attribute byte ceiling (MB); enforced at presign, re-checked at submit. */
  max_size_mb?: number;
}

export interface ClientAttributeDef {
  key: string;
  label: string;
  description: string;
  type: string; // "text" | "reference" | "list" | "composite" | "section" (resolved marker) | ...
  type_config?: ClientAttributeTypeConfig;
  /**
   * Resolved sub-attributes of a composite (pool defs merged with the usage
   * overrides from type_config.attributes). Populated at resolution time by
   * the adapter; absent on raw pool defs and non-composite types.
   */
  sub_attributes?: ClientAttributeDef[];
  /**
   * Where the value comes from, instead of being asked for (2026-09-15, the
   * user's design). A FluxScript expression evaluated when the form opens:
   * `context.page.record.id` fills a new WBS node's project from the project
   * whose page the button was on. A sourced attribute is **not shown** — it is
   * not a question, and offering a picker invites someone to change it into
   * something the click did not mean.
   *
   * It exists because a CREATE has no anchor, so `context.record` is null and
   * the record a new one is created *under* had no way of reaching it except a
   * seed, which carries exactly one attribute.
   *
   * An expression that cannot resolve leaves the value blank — and the
   * attribute stays hidden (2026-09-21; it used to become visible again).
   * Sourcing declares the value is not this person's question, and failing to
   * resolve does not turn it back into one. `context.page.record` is null
   * wherever there is no page, such as the workbench, and an activity whose
   * source reads a field the page's record does not have is being used on a
   * page it was not written for.
   */
  source?: string;
  /**
   * The attribute's default value, for the person to keep or change: a
   * FluxScript expression, worked out as the form opens. Carried over from the
   * usage, the only place it is set. Never in an UPDATE: there an attribute's
   * default value is the current value of the record's field with its key, and
   * nothing is specified. It reads what `source` can: on a page, the record's
   * fields the form was not sent are blank. An activity started by a script or
   * the API gets none.
   */
  default_value?: string;
  /** FluxScript expression; carried over from the usage wrapper during resolution. */
  show_condition?: string;
  /** Must be captured before the activity can submit; carried over from the usage wrapper. */
  required?: boolean;
  /** FluxScript rule; must evaluate true for the captured value (`value` root available). */
  validation?: string;
  /** Shown when validation fails; defaults to "<label> is invalid". */
  validation_message?: string;
  /**
   * The user may declare the value unavailable ("can't provide") with a
   * mandatory reason instead of entering it — no fake data to satisfy
   * `required`. The waiver is recorded on the history entry; the record field
   * is never written. Carried over from the usage wrapper.
   */
  can_waive?: boolean;
}

/** An attribute is the same thing on both planes — validation expressions ship
 *  deliberately (the client validates inline, the server revalidates) — so all
 *  the full grade adds is the storage gate inside `type_config`. */
export interface AttributeDef extends ClientAttributeDef {
  type_config?: AttributeTypeConfig;
  sub_attributes?: AttributeDef[];
}

/**
 * Presentation-only marker in an activity's attribute list: renders as a
 * section heading over the usages that follow it. No key, no value, no
 * storage — headless callers ignore it. Resolved to a pseudo-AttributeDef of
 * type 'section' so the ordered list keeps one shape.
 */
export interface SectionMarkerDef {
  section: string;
  description?: string;
}

// Usage wrapper in a raw activity — resolved to AttributeDef at runtime by the adapter
export interface AttributeUsageDef {
  attribute_ref: string;
  /** Where the value comes from instead of being asked for — see AttributeDef.source. */
  source?: string;
  /** Its default value, in an activity that is not an UPDATE — see AttributeDef.default_value. */
  default_value?: string;
  /** FluxScript expression deciding whether this attribute is presented. */
  show_condition?: string;
  /** Must be captured before the activity can submit. Hidden attributes are exempt. */
  required?: boolean;
  /** FluxScript rule; must evaluate true for the captured value (`value` root available). */
  validation?: string;
  validation_message?: string;
  /** "Can't provide" escape hatch — see AttributeDef.can_waive. */
  can_waive?: boolean;
}

// Raw activity shape (as it appears in the JSON config).
// Hooks are FluxScript scripts; an array of lines is a hand-editing convenience
// (joined on load), same as function bodies.
export interface ClientActivityRawDef {
  id: string;
  name: string;
  description: string;
  /**
   * How the run touches storage. `GET` is the read path (DSL_SPEC §5a): it
   * writes nothing and answers with its `returns` expression. The client is
   * told which activities are GETs — it names them — but never gets the query
   * itself; `returns` lives on the server grade below.
   */
  record_map?: 'CREATE' | 'UPDATE' | 'DELETE' | 'GET';
  /** Ordered capture list: attribute usages plus presentation section markers. */
  attributes: (AttributeUsageDef | SectionMarkerDef)[];
}

/**
 * Hooks are the prize (CLIENT_TRUST_BOUNDARY §2): business logic and every
 * effect never leave the server, so they are absent — not null — from the
 * client's grade. Read them through `activityHooks` wherever a config may be
 * either grade.
 */
export interface ActivityRawDef extends ClientActivityRawDef {
  /**
   * FluxScript availability condition: whether this activity is offered
   * (`page.activities`) and invocable (the pipeline gate). Evaluated before
   * capture begins, so `attributes` is not available; `context.record` is the
   * anchor (null for CREATE when it runs). Unlike the attribute setting of the
   * same name, evaluation errors FAIL CLOSED — a broken access rule must not
   * wave the activity through. Server grade since ACTIONS_OFFERED_BY_SERVER:
   * the server answers which actions are offered, so the browser never needs
   * the condition.
   */
  show_condition?: string;
  /** FluxScript, validate-only: may fail()/warn(), never mutates (DSL_SPEC §6). */
  before_hook: string | string[] | null;
  /** FluxScript, effects: mutations staged and committed atomically (DSL_SPEC §7). */
  after_hook: string | string[] | null;
  /**
   * GET activities only (DSL_SPEC §5a): the FluxScript expression that
   * produces the answer, with the captured attributes as its parameters.
   * Read-only — the validator rejects mutations and `queue` in it. Required on
   * a GET, rejected on anything else. Server grade deliberately: an app names
   * the activity, the model answers, and the query never reaches the browser
   * (DATA_THROUGH_ACTIVITIES).
   */
  returns?: string | string[];
  /**
   * GET activities only (PUBLIC_ACCESS §6.3, RECORD_READ_CONDITIONS §4a): the
   * GET reads every record it names, whatever the caller's read conditions.
   * A visitor may run only GETs so marked (or ones on the magic link's
   * record). No effect for signed-in users until read conditions are built.
   * Server grade: the browser is never told.
   */
  reads_all_records?: boolean;
}

/** One action offered on a record, in the order its workflow lists it — what
 *  `engine.offeredActivities` and `page.activities` answer. */
export interface ActivityOption {
  id: string;
  name: string;
}

// Resolved activity (attributes resolved from the standalone collection, hook lines joined)
export interface ActivityDef {
  id: string;
  name: string;
  description: string;
  record_map?: 'CREATE' | 'UPDATE' | 'DELETE' | 'GET';
  /** Availability condition — see ActivityRawDef.show_condition. */
  show_condition?: string;
  attributes: AttributeDef[];
  before_hook: string | null;
  after_hook: string | null;
  /** GET only: the answer expression — see ActivityRawDef.returns. */
  returns?: string | null;
}

/**
 * One entry in a workflow's list: which pool activity, at this position
 * (APPS_AND_INSTANCES §1.2). An object rather than a bare id so settings per
 * workflow can be added later without a reshape, as attribute usages carry
 * theirs. **Order is the list's order** — an activity shared by two workflows
 * has no single position of its own, so it carries none.
 */
export interface ActivityUsage {
  activity_ref: string;
  /**
   * This workflow's condition on the activity (BLUEPRINT "Workflows — one
   * kind"), on any workflow: reached through it, the activity is offered, and
   * runs, only when its own condition and this both pass. Never sent to a
   * browser (`projectModel` sends `activity_ref` alone).
   */
  show_condition?: string;
}

/** A workflow is the same on both planes: a name and an ordered list of
 *  references. What each reference reaches is graded in the pool. */
export interface ClientWorkflowRawDef {
  id: string;
  name: string;
  description: string;
  activities: ActivityUsage[];
}

export type WorkflowRawDef = ClientWorkflowRawDef;

export interface WorkflowDef {
  id: string;
  name: string;
  description: string;
  activities: ActivityDef[];
}

export interface ClientRecordTypeDef {
  id: string;
  name: string;
  description: string;
  workflow_ref: string;
  custom_fields: ClientCustomFieldDef[];
}

export interface RecordTypeDef extends ClientRecordTypeDef {
  custom_fields: CustomFieldDef[];
  /** RBAC read surface (RBAC_COMPACT): role ids that may read this type.
   *  **Default deny** — absent/empty means no role reads it, not "open". The
   *  only open posture is a solution that declares no `access.roles` at all,
   *  which switches RBAC off wholesale. Enforced server-side (partition
   *  filter), never in script env. */
  access?: { read?: string[] };
}

// A runtime role, declared per solution (RBAC_COMPACT "Roles"): id `role_<plural>`,
// display name plural. Definitions live here; assignments live in the
// governance store, never in the config.
export interface RoleDef {
  id: string;
  name: string;
  /** What the role is for — shown in the Console's roles table (2026-08-01).
   *  Documentation only; nothing resolves against it. */
  description?: string;
}

// Named reusable FluxScript function (stored in the SDM's functions collection).
// body is canonically a string; an array of lines is accepted and joined on load.
export interface FunctionDef {
  id: string;
  name: string;
  description: string;
  body: string | string[];
}

/**
 * The model as a browser on the runtime plane receives it — the output of
 * `projectModel` and the input every client-side host is typed against
 * (CLIENT_TRUST_BOUNDARY §2). Trimmed two ways: field by field (no hooks, no
 * storage gate, no read rules) and row by row (no unreadable record type, no
 * unrunnable activity, no unreferenced attribute or function).
 *
 * `access` is absent entirely — the client learns its own roles from `me`, and
 * has no business knowing the rules that exclude it.
 */
export interface ClientSolutionModel {
  attributes: ClientAttributeDef[];
  /**
   * The activity pool (APPS_AND_INSTANCES Part 1): every activity, stored once
   * per solution, which workflows reference by id. On the client's grade only
   * the activities some shipped workflow uses.
   */
  activities: ClientActivityRawDef[];
  recordTypes: ClientRecordTypeDef[];
  workflows: ClientWorkflowRawDef[];
  functions?: FunctionDef[];
}

// One solution's model, exactly as stored: the six `sdm_*` tables assembled by
// `getSolutionModel`, and every snapshot in `sdm_config_versions`. Renamed from
// `ConfigRaw` 2026-08-07 — the `Raw` suffix paired with nothing (there is no
// cooked top-level config), while the inner `*RawDef` types still do carry the
// unresolved-vs-resolved distinction.
export interface SolutionModel extends ClientSolutionModel {
  attributes: AttributeDef[];
  activities: ActivityRawDef[];
  recordTypes: RecordTypeDef[];
  workflows: WorkflowRawDef[];
  /** Solution-scoped RBAC role definitions (RBAC_COMPACT). Absent ⇒ RBAC
   *  dormant (adoption posture): all record types/pages read open. */
  access?: { roles?: RoleDef[] };
  /**
   * Document templates (PDF_SERVICE §1). **Server only, and only where asked
   * for**: the model loaded for a request leaves them out — `render` reads the
   * one it names — and the browser's projection never carries them. Present
   * on a published version and on an imported model.
   */
  templates?: TemplateDef[];
}

/**
 * A document template (PDF_SERVICE §1): one HTML document, styles inside it,
 * with Handlebars placeholders, which `services.pdf.render` fills. Id `tpl_…`.
 */
export interface TemplateDef {
  id: string;
  name: string;
  description?: string;
  body: string;
}

// Reverse-FK index entry — one per (sourceType, fieldKey) pair that points at a given target type
export interface ReverseRefEntry {
  sourceTypeId: string;
  fieldKey: string;
}

// Outcome of running an activity. 'needs-confirmation': the before hook raised
// warn()ings and nothing was persisted — re-run with acknowledgedWarnings to
// proceed, or drop it to cancel (the gate is read-only, so cancelling is free).
/**
 * Outcome of a GET (DSL_SPEC §5a). No `status`: a read has nothing to persist,
 * so there is no soft stop to confirm — the gate either blocks it (fail, which
 * throws) or it answers. `warnings` are the before hook's, returned rather than
 * blocking. `data` is plain JSON-safe data: records are flattened on the way
 * out, because callers are SDM-blind.
 */
export interface QueryActivityResult {
  data: unknown;
  warnings: string[];
}

/**
 * What an activity needs to start on a record (PAGE_RECORD_DATA §4): the
 * record's id and type, the current value of each field matching one of the
 * activity's attributes by key, and a label for each record its reference
 * fields point to — nothing else of the record.
 */
export interface ActivityValues {
  id: string;
  typeRef: string;
  values: Record<string, unknown>;
  labels: { id: string; typeRef: string; field: string; label: string }[];
}

/**
 * One line of an activity history entry, ready to draw (docs/ACTIVITY_HISTORY.md):
 * an attribute, or one cell of a composite. A reference arrives as the other
 * record's name, never its id.
 */
export interface ActivityHistoryLine {
  /** The attribute's key; a composite's cell is `attr.sub`. */
  key: string;
  label: string;
  /** The attribute's type; null when the model has none for it. */
  type: string | null;
  /** Null when the person could not provide it — `waived` says why. */
  value: unknown;
  waived?: string;
}

/** An activity history entry as the `ActivityHistory` component gets it. */
export interface ActivityHistoryView {
  id: string;
  activityId: string;
  /** The activity's name when the entry was saved. */
  name: string;
  /** Who did it, by name; null when the entry names nobody. Never an id. */
  person: string | null;
  timestamp: string;
  lines: ActivityHistoryLine[];
}

/** What `page.activityHistory` answers. */
export interface ActivityHistoryAnswer {
  entries: ActivityHistoryView[];
  /** Whether there are older ones. */
  more: boolean;
  /** The activities shown here that this record has entries of — its buttons. */
  activities: ActivityOption[];
}

export interface RunActivityResult {
  status: 'done' | 'needs-confirmation';
  /**
   * 'needs-confirmation': what the before hook asks. 'done': what the after
   * hooks said, for the host to show — never the ones already confirmed, which
   * are on the activity history entry.
   */
  warnings: string[];
  /**
   * The record the activity acted on (created, updated, appended to, or
   * deleted). Absent when nothing persisted — a run awaiting confirmation.
   */
  recordId?: string;
  /**
   * The record named by `recordId` no longer exists: a DELETE record map that
   * went through (2026-09-21). A caller cannot infer this from the id alone —
   * every other outcome leaves the record there — and it is what lets a host
   * say "deleted" rather than "saved", and navigate away from a page about a
   * record that is gone.
   */
  deleted?: boolean;
}

// ── Runtime types (store reads/writes these) ──────────────────────────────────

/**
 * The authenticated identity scripts see as `context.user` (RBAC_COMPACT
 * "Auth"). The server builds it per request from the verified session (or the
 * demo stub when auth is unconfigured) and passes it via EngineOptions.user.
 * `roles` are the role ids held in the current operation — resolved outside
 * the engine (roles-resolver seam); scripts stay scope-blind.
 */
export interface ContextUser {
  id: string;
  name: string;
  email?: string | null;
  roles?: string[];
}

export interface ActivityHistoryEntry {
  /**
   * The entry's own id: a uuid made when the entry is made, never changed
   * (FILES_AND_AUTOMATION_ENTRIES Part 1). An activity run makes it at the
   * start of the run, so its hooks can pass it on.
   */
  id: string;
  activityId: string;
  activityName: string;
  /**
   * The user id that ran the activity (RBAC_COMPACT: Neon Auth user id;
   * 'demo' under the unconfigured stub). Ids are stable where names aren't —
   * display names resolve at render; entries are never edited. Absent on
   * entries recorded before auth existed.
   */
  author?: string;
  /**
   * The id of the entry whose run caused this one — only on an automation
   * entry, written by a run a hook started with `addActivity`, whose author is
   * `"automation"` (FILES_AND_AUTOMATION_ENTRIES 4.2).
   */
  predecessorId?: string;
  /**
   * The activity's attributes: what the user entered, plus attributes hook
   * logic wrote (`attributes.crew = …`), plus the run's system log under the
   * reserved `system_log` key. Immutable means users never edit them; hooks
   * legitimately write them (ruled 2026-07-11, Extraction stage 2).
   */
  capturedAttributes: Record<string, unknown>;
  /**
   * Gate warnings the user acknowledged to proceed ("warned X, continued
   * anyway") — audit, kept separate from capturedAttributes. After-hook
   * warnings are execution outcome, not part of the entry (they belong to the
   * future activity log stream).
   */
  warnings?: string[];
  /**
   * Attributes declared unavailable at capture time, keyed by attribute →
   * the user's reason. Presence of a key is the flag; only waived attributes
   * appear. Waived attributes never write to record fields.
   */
  waived?: Record<string, string>;
  timestamp: string;
}

export interface RecordInstance {
  id: string;
  typeRef: string;
  customFields: Record<string, unknown>;
  activityHistory: ActivityHistoryEntry[];
}
