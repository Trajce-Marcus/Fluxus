// The two data layers on one Neon Postgres (v1 deployment per root
// ARCHITECTURE.md "Data architecture — two layers"):
//
//   TRANSACTIONAL — records: SDM-partitioned JSONB rows in the exact
//   RecordInstance shape (activity history embedded). Lean by doctrine;
//   runtime queries are partition-fetch + filter.
//
//   REPORTING — rpt_activities / rpt_attributes: the fully normalized
//   projection of the activity stream (agreed 2026-07-12). One activities row
//   per run; one attributes row per attribute with a single text `value`
//   column; a waived attribute is the SAME row with value null and waive_desc
//   carrying the reason. Derived and rebuildable by re-projection — hooks stay
//   out of this layer.
//
// Partition keys (CONSOLE_RUNTIME_SPEC §1–2, endorsed rename of the opaque
// `scope`): design artifacts (SDM config, pages) key on **solutionId**;
// records + the reporting projection key on **operationId**. An operation
// links to exactly one solution, so a runtime call resolves operation →
// solution to read the config while its data stays operation-partitioned.

import { sql } from 'drizzle-orm';
import { pgTable, text, jsonb, timestamp, bigserial, bigint, integer, doublePrecision, foreignKey, index, primaryKey, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type {
  ActivityHistoryEntry,
  ActivityRawDef,
  AttributeDef,
  FunctionDef,
  TemplateDef,
  RecordTypeDef,
  RoleDef,
  SolutionModel,
  WorkflowRawDef,
} from '@fluxus/engine';

// A solution is the design artifact — the container for one SDM config, its
// pages, role defs and default menu (CONSOLE_RUNTIME_SPEC §1). No data, users
// or user roles. Provenance (M12): `origin` says where it came from —
// 'authored' (this org) or 'installed' (the Catalogue; unreachable until that
// exists) — and `origin_ref` is the installed lineage, an opaque catalogue ref
// (e.g. catalogue:<id>@<version>), null for authored work. The seam that stops
// anything assuming every solution is locally authored.
export const solutions = pgTable('solutions', {
  // **Globally unique, and deliberately so** — a solution is a distributable
  // package, and package registries (npm, crates, …) all key on a global name.
  // That is why `org_id` below is scoping only and the PK stays this column:
  // no foreign key or composite key anywhere has to know about the org.
  // A random UUID the server makes (2027-01-02); older ones were typed in.
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  // Which org's workspace this row lives in (added 2026-08-02) — the last table
  // to carry the org key; solutions predate the org tier (M13/M14), which is
  // the only reason it was missing. **Scoping, not identity**: two orgs that
  // install the same solution have different org_id and the same package. What
  // a solution *is* stays answered by `id` + `origin`/`origin_ref`.
  orgId: text('org_id').notNull().default('default'),
  origin: text('origin').notNull().default('authored'),
  originRef: text('origin_ref'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('solutions_org').on(t.orgId),
]);

// The tenant an operation runs for. `operations.org_id` and
// `user_roles.org_id` have carried an org key since the operations tier
// (M1) with nowhere to read a display name from; this table is that row.
// Added M13 (name only, for the Runtime header); M14 gives it the profile an
// onboarded org actually has — GitHub's model, where the org is a real thing
// with settings and a plan, and solutions/operations hang under it.
//
// `created_at` is the registration date; `plan` is what they are subscribed to
// (billing itself is later — this column just records the tier). One implicit
// 'default' org still: signing *up* a new org needs the auth tier to know
// which org a user belongs to, which doesn't exist yet.
export const orgs = pgTable('orgs', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** The root of authority (USERS.md §3, migration 0016). Named at registration,
   *  which also writes their `users` row — the org's first user — and their
   *  `org_admins` row (2026-12-27). Ownership itself is NOT an admin grant: the
   *  row is, and the owner may remove it. Console access is derived from this
   *  column, so an owner without the row can still reach the Console and
   *  re-appoint themselves.
   *
   *  **Also the org's contact address.** `contact_email` was dropped in
   *  migration 0018: the two were born identical (registration set both) and
   *  nothing read the contact for behaviour. A separate billing contact waits
   *  for billing to give it a meaning — and for anything that actually sends
   *  mail. Not editable through the org profile: changing it is ownership
   *  transfer, which would let an org admin promote themselves to root. */
  ownerEmail: text('owner_email'),
  plan: text('plan').notNull().default('free'),
  status: text('status').notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// An operation is the runtime unit — it links to exactly one solution and owns
// the record partition, its users/roles and its own runtime config (the menu
// today, §5). `config` is jsonb, not a table, until a second consumer demands
// one (spec §2). Single implicit org for MVP: `org_id` names a row in `orgs`
// (M13) but there is still no org-management UI.
export const operations = pgTable('operations', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().default('default'),
  // BINDING AND PERMANENT (ruled 2026-07-27). An operation is created against
  // exactly one solution and can never be re-pointed at another: its record
  // partition, user roles and menu override are all written against that
  // solution's model, so re-linking would orphan every one of them. Enforced by
  // absence — there is no update path, and none may be added.
  solutionId: text('solution_id').notNull().references(() => solutions.id),
  name: text('name').notNull(),
  /** The zone its dates are read, moved and printed in: an IANA name
   *  (docs/OPERATION_TIME_ZONE.md §2.1). Required, so nothing guesses. */
  timeZone: text('time_zone').notNull(),
  /** The operation's app menu (APPS_AND_INSTANCES §2.5) — its own column
   *  since migration 0024; it was `config.menu`. */
  menu: jsonb('menu').$type<MenuItem[]>().notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('operations_solution').on(t.solutionId),
]);

/**
 * One app menu item: a **leaf** pointing at one of the operation's apps, or a
 * **group** of leaves, one level deep. No roles and no page on either (the
 * user: "no role there, just a pointer"): a user sees only the leaves whose app
 * they may run, and a leaf shows its app's name. `id` identifies the item for
 * the editor's selection and drag.
 */
export type MenuItem = MenuLeaf | MenuGroup;
export interface MenuLeaf { id: string; appId: string }
export interface MenuGroup { id: string; label: string; items: MenuLeaf[] }

// Governance store (CONSOLE_RUNTIME_SPEC §2a — Option B, bespoke auth-tier
// tables; RBAC_COMPACT "Roles"): user roles live here, never in the solution.
// Plain reads — no SDM, no activities.

// ONE population of people, then grants (USERS.md §1, migration 0016). `users`
// answers *who is this person* and nothing else — it carries no level, no
// authority and no access. Everything else in this block is a grant laid on top,
// and every grant table is keyed `(target, person)`: the row IS the assignment.
//
// **Email is the key, not the auth id.** An invited user has no auth id until
// their first sign-in, so the pool keys on email and binds `auth_user_id` when
// they first authenticate. Grants can be made before they have ever logged in.
// There is no signup — entry is invite-only, and the long-term replacement is a
// company user-directory integration, which the email key keeps cheap.
export const users = pgTable('users', {
  orgId: text('org_id').notNull().default('default'),
  email: text('email').notNull(),
  name: text('name'),
  /** Bound at first successful sign-in; null while the invite is outstanding. */
  authUserId: text('auth_user_id'),
  /** Lifecycle lives here so it bites everywhere at once. Two ways to end
   *  someone's access, and the difference is what survives:
   *
   *    suspended  reversible pause — every grant survives, so reinstating is one
   *               act; meanwhile they are no admin anywhere and enter nothing.
   *    expired    the end of the relationship — every grant is dropped, but the
   *               row stays forever.
   *
   *  **The row is never deleted** (migration 0017). `author` on a history entry
   *  is an auth id, and this row is the only bridge from that id to a name;
   *  deleting it would leave the append-only spine recording acts it can no
   *  longer attribute. There is no hard delete. */
  status: text('status').$type<'invited' | 'active' | 'suspended' | 'expired'>().notNull().default('invited'),
  invitedAt: timestamp('invited_at', { withTimezone: true }).notNull().defaultNow(),
  /** When the relationship ended. Null unless `status` is 'expired' — the two
   *  are set and cleared together. */
  expiredAt: timestamp('expired_at', { withTimezone: true }),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.email] }),
  // Sign-in resolves an authenticated caller back to their pool row, so this
  // lookup is on the hot path of every gated request.
  index('users_auth_user').on(t.authUserId),
]);

// Who administers the organisation. Appointed by the **owner alone** — no
// administrator appoints another at their own level (USERS.md §3). Org admins
// invite users, own their lifecycle, create solutions and appoint their sol
// admins, create operations and appoint their op admins. They deliberately do
// NOT add ordinary op users or assign roles: identity and entry are theirs, what
// a person may do once inside is the op admin's.
export const orgAdmins = pgTable('org_admins', {
  orgId: text('org_id').notNull().default('default'),
  email: text('email').notNull(),
  appointedAt: timestamp('appointed_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.email] }),
]);

// Op users: may this person enter this operation at all. Deliberately separate
// from user_roles — an op user with no roles enters and sees nothing,
// which is a valid state; roles without an op_users row must NOT grant entry.
// Keyed on email to match the pool, so a user can be added to an operation
// before they have ever signed in.
export const opUsers = pgTable('op_users', {
  orgId: text('org_id').notNull().default('default'),
  operationId: text('operation_id').notNull(),
  email: text('email').notNull(),
  addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.operationId, t.email] }),
  index('op_users_operation').on(t.operationId),
  index('op_users_email').on(t.email),
]);

// Who administers one operation: adds its users, assigns their roles, sets its
// menu override. Appointed by an **org admin** when the operation is created or
// after — never by another op admin (USERS.md §3).
//
// **An admin row implies entry**: an op admin opens the operation they
// administer without a separate `op_users` row, because an administrator who
// cannot open the thing they administer would be nonsense. Entry checks read
// both tables.
export const opAdmins = pgTable('op_admins', {
  orgId: text('org_id').notNull().default('default'),
  operationId: text('operation_id').notNull(),
  email: text('email').notNull(),
  appointedAt: timestamp('appointed_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.operationId, t.email] }),
  index('op_admins_operation').on(t.operationId),
  index('op_admins_email').on(t.email),
]);

// Runtime-plane roles: which role ids a user holds in an operation. One row per
// (org, operation, email); the resolver's lookup 1. Renamed from
// `role_assignments` 2026-08-02 (migration 0015).
//
// **Keyed on email**, like the three membership tables — this was the last one
// still keyed on the auth provider's id, and that broke two things: roles could
// not be granted to an invited user before their first sign-in (which the Users
// ruling says they can), and `removeOpUser`, which clears roles by email, was
// silently clearing nothing.
//
// Not a membership layer of its own: this is an attribute of being an op user.
// The two stay independent — an op user with no row here enters and sees
// nothing (valid); a row here without an `op_users` row grants no entry at all.
export const userRoles = pgTable('user_roles', {
  orgId: text('org_id').notNull().default('default'),
  operationId: text('operation_id').notNull(),
  email: text('email').notNull(),
  roleIds: jsonb('role_ids').$type<string[]>().notNull().default([]),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.operationId, t.email] }),
  index('user_roles_operation').on(t.operationId),
]);

// Who builds a solution — the design plane's grant, appointed by an org admin
// (USERS.md §3). Sol admins model, build pages and set the default menu; they
// appoint nobody, invite nobody, and see no user list anywhere, including this
// one. Reaching an operation's live data is a separate grant like anyone else's.
//
// **One grade** (migration 0016). The `read`/`write` split it replaces guarded
// nothing once the appointment rules moved onto the admin tiers: `read` could
// look at the model, which is what opening the solution already means. So the
// question is binary — you build it or you do not.
//
// **Keyed on email, not the auth user id** (rekeyed 2026-08-02, migration 0012).
// An org admin appoints from the pool, and pool users typically have not signed
// in yet — keying on the auth id would have made "appoint, then they accept the
// invite" impossible, which is the whole invite-first flow.
//
// No `org_id`, unlike its siblings: solution ids are globally unique, so the org
// is derivable through `solutions`. Storing it here would be denormalisation
// with no query asking for it.
export const solAdmins = pgTable('sol_admins', {
  email: text('email').notNull(),
  solutionId: text('solution_id').notNull(),
  appointedAt: timestamp('appointed_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.email, t.solutionId] }),
  index('sol_admins_solution').on(t.solutionId),
]);

// `sdm_configs` was dropped 2026-08-09 (migration 0020). It survived the split
// for one day as a derived snapshot of the six tables below, on the assumption
// that assembling the model cost six round trips. It costs one — `jsonb_agg`
// subqueries in a single SELECT — so the snapshot was a second copy of the truth
// buying nothing, and the copy hosts actually read: any drift would have run
// every host on a model the tables disagreed with, silently. Its other job, the
// per-solution write lock, moved to the `solutions` row (`getSolutionModel` /
// `editModel` in host.ts). `sdm_config_versions` is unaffected — published
// versions are immutable history, not a copy of live truth.

// ── The model, one table per collection (split from the blob 2026-08-08) ──────
// The consistency unit is the whole graph (a workflow references attributes, so
// validation is always global) while the change unit is ONE entity. A blob made
// the *write* unit the whole graph too, so `model.put` was last-write-wins
// across the entire model: two sol admins editing two different record types
// had no logical conflict, yet one silently lost their work.
//
// Every row is keyed by solution and holds the entity exactly as the config
// spells it. `def` is the entity **verbatim, including its own key/id** —
// assembly is `rows.map(r => r.def)` with no reconstruction step, and the
// duplicated identifier is the price of an assembler that cannot be wrong
// (`def` is the established name: `pages.def`, `page_versions.def`).
//
// `created_by`/`updated_by` hold **email**, the users-model key, and are
// **nullable**: null means the row predates per-entity authorship (the
// backfill), never a fake author.

export const sdmAttributes = pgTable('sdm_attributes', {
  solutionId: text('solution_id').notNull().references(() => solutions.id),
  // `key`, not `id` — the config's own spelling for an attribute's identity.
  key: text('key').notNull(),
  def: jsonb('def').$type<AttributeDef>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: text('created_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: text('updated_by'),
}, (t) => [
  primaryKey({ columns: [t.solutionId, t.key] }),
]);

// **Reversed 2026-10-04** (APPS_AND_INSTANCES Part 1): activities used to ride
// INSIDE their workflow def (ruled 2026-08-08), the change unit being the
// workflow. They now live once per solution in `sdm_activities`, the activity
// pool, because one activity is shared by several workflows; a workflow's def
// holds an ordered list of `{ activity_ref }`. The ruling's "a migration with
// no API change" did not hold — `putActivity` / `deleteActivity` are new.
// Migration 0022 moved them.
export const sdmActivities = pgTable('sdm_activities', {
  solutionId: text('solution_id').notNull().references(() => solutions.id),
  id: text('id').notNull(),
  def: jsonb('def').$type<ActivityRawDef>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: text('created_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: text('updated_by'),
}, (t) => [
  primaryKey({ columns: [t.solutionId, t.id] }),
]);

export const sdmWorkflows = pgTable('sdm_workflows', {
  solutionId: text('solution_id').notNull().references(() => solutions.id),
  id: text('id').notNull(),
  def: jsonb('def').$type<WorkflowRawDef>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: text('created_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: text('updated_by'),
}, (t) => [
  primaryKey({ columns: [t.solutionId, t.id] }),
]);

export const sdmRecordTypes = pgTable('sdm_record_types', {
  solutionId: text('solution_id').notNull().references(() => solutions.id),
  id: text('id').notNull(),
  // The one reference the split can hand to Postgres. Named `workflow_ref` to
  // match the config field, not `workflow_id`, because it IS that field lifted
  // out — the def still carries it, like every other identifier here.
  workflowRef: text('workflow_ref').notNull(),
  def: jsonb('def').$type<RecordTypeDef>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: text('created_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: text('updated_by'),
}, (t) => [
  primaryKey({ columns: [t.solutionId, t.id] }),
  foreignKey({
    columns: [t.solutionId, t.workflowRef],
    foreignColumns: [sdmWorkflows.solutionId, sdmWorkflows.id],
    name: 'sdm_record_types_workflow_fk',
  }),
]);

export const sdmFunctions = pgTable('sdm_functions', {
  solutionId: text('solution_id').notNull().references(() => solutions.id),
  id: text('id').notNull(),
  def: jsonb('def').$type<FunctionDef>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: text('created_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: text('updated_by'),
}, (t) => [
  primaryKey({ columns: [t.solutionId, t.id] }),
]);

export const sdmRoles = pgTable('sdm_roles', {
  solutionId: text('solution_id').notNull().references(() => solutions.id),
  id: text('id').notNull(),
  def: jsonb('def').$type<RoleDef>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: text('created_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: text('updated_by'),
}, (t) => [
  primaryKey({ columns: [t.solutionId, t.id] }),
]);

// Document templates (PDF_SERVICE §1) — the seventh model table, shaped like
// `sdm_functions`. Left out of the model loaded for a request
// (`getSolutionModel`); `services.pdf.render` reads the one it names.
export const sdmTemplates = pgTable('sdm_templates', {
  solutionId: text('solution_id').notNull().references(() => solutions.id),
  id: text('id').notNull(),
  def: jsonb('def').$type<TemplateDef>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: text('created_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: text('updated_by'),
}, (t) => [
  primaryKey({ columns: [t.solutionId, t.id] }),
]);

// `sdm_menus` — the solution's default menu — was dropped by 0023 (apps Part 2
// step 3): each operation sets up its own apps and app menu.

// Published SDM config versions — the model's change history, closing the gap
// pages have had since M3 (ruled 2026-07-26). Same posture as page_versions:
// append-only and immutable, publish snapshots the current assembled draft at
// `max(version)+1` with release notes, rollback republishes an older
// config as a NEW version. This is what replaces git as the model's history:
// the repo's config files install nothing (no seed path since 2026-08-05) —
// they are test fixture and future sample-solution material only.
/** A model as published before the activity pool: each workflow carries its
 *  activities, each with a `sort_order`, and there is no `activities`
 *  collection. */
export type StoredModelBeforePool = Omit<SolutionModel, 'activities' | 'workflows'> & {
  workflows: (Omit<WorkflowRawDef, 'activities'> & { activities: (ActivityRawDef & { sort_order?: number })[] })[];
};

export const sdmModelVersions = pgTable('sdm_model_versions', {
  solutionId: text('solution_id').notNull(),
  version: integer('version').notNull(),
  // Immutable, so a version published before the activity pool (migration
  // 0022) keeps its activities nested inside its workflows. Read it through
  // `toActivityPool` — rollback does.
  model: jsonb('model').$type<SolutionModel | StoredModelBeforePool>().notNull(),
  readme: text('readme').notNull(),
  publishedBy: text('published_by').notNull(),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.solutionId, t.version] }),
]);

// Page definitions ride the config pipeline (ruled 2026-07-16): the server is
// runtime truth and pages are authored in the Console — no repo file installs
// one (the demo page went with the seed script, 2026-08-05). One row per page so the page builder
// saves a single page without touching the SDM config blob. `def` is opaque
// jsonb here: PageDef and validatePage live in the page builder (a host);
// the server never depends on a peer host.
export const pages = pgTable('pages', {
  solutionId: text('solution_id').notNull(),
  path: text('path').notNull(),
  def: jsonb('def').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.solutionId, t.path] }),
]);

// Published page versions (CONSOLE_RUNTIME_SPEC §2/§3): an append-only,
// immutable history — publishing snapshots the current draft `pages.def` at
// `max(version)+1`; rollback is republishing an older def as a NEW version,
// never a delete/edit (activity-history posture). Runtime renders the latest
// version per path; Console edits the drafts in `pages`.
export const pageVersions = pgTable('page_versions', {
  solutionId: text('solution_id').notNull(),
  path: text('path').notNull(),
  version: integer('version').notNull(),
  def: jsonb('def').notNull(),
  readme: text('readme').notNull(),
  publishedBy: text('published_by').notNull(),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.solutionId, t.path, t.version] }),
]);

export const records = pgTable('records', {
  operationId: text('operation_id').notNull(),
  id: text('id').notNull(),
  typeRef: text('type_ref').notNull(),
  customFields: jsonb('custom_fields').$type<Record<string, unknown>>().notNull(),
  activityHistory: jsonb('activity_history').$type<ActivityHistoryEntry[]>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.operationId, t.id] }),
  index('records_operation_type').on(t.operationId, t.typeRef),
  // An app found by its id alone (PUBLIC_ACCESS §6.4) — migration 0032.
  index('records_apps_id').on(t.id).where(sql`${t.typeRef} = 'rt_sys_apps'`),
]);

export const rptActivities = pgTable('rpt_activities', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  operationId: text('operation_id').notNull(),
  recordId: text('record_id').notNull(),
  recordType: text('record_type').notNull(),
  activityId: text('activity_id').notNull(),
  activityName: text('activity_name').notNull(),
  // context.user is the demo stub until auth exists — projected as-is.
  author: text('author').notNull(),
  ts: timestamp('ts', { withTimezone: true }).notNull(),
}, (t) => [
  index('rpt_activities_operation_record').on(t.operationId, t.recordId),
  index('rpt_activities_operation_activity').on(t.operationId, t.activityId),
]);

// Attachments (ATTRIBUTE_TYPES_FILES_SCALARS §8): one row per stored file,
// inserted `pending` at presign and flipped `committed` when an activity
// history entry holding its id is saved. Every file's details live here: a
// stored file is `{ id }`, and the details are added from this row on the way
// out (FILES_AND_AUTOMATION_ENTRIES Part 3, src/files.ts — until 2026-12-21
// values were by-value and nothing referenced these rows). It also answers
// the quota fuse (local SUM(size), no Cloudflare usage API),
// duplicate/integrity queries (same hash re-uploaded; EXIF geo/time miles or
// years off), and deferred GC (stale `pending` rows).
//
// FILES_AND_AUTOMATION_ENTRIES Part 2 (2026-12-21): `id` is a uuid — the id an
// attribute holding the file will hold (Part 3) — and the row carries the
// file's name, a photo's thumbnail key, who added it (a user id, "automation"
// or "unknown") and its operation. name/added_by/operation_id are required
// since migration 0028, after Part 3's conversion filled existing rows.
export const attachments = pgTable('attachments', {
  id: uuid('id').primaryKey().defaultRandom(),
  storageKey: text('storage_key').notNull(),
  name: text('name').notNull(),
  thumbKey: text('thumb_key'),
  addedBy: text('added_by').notNull(),
  operationId: text('operation_id').notNull(),
  size: bigint('size', { mode: 'number' }).notNull(),
  mime: text('mime').notNull(),
  hash: text('hash'),
  // Photo metadata — nullable (files carry none; a photo may lack EXIF geo/time).
  width: integer('width'),
  height: integer('height'),
  lat: doublePrecision('lat'),
  lng: doublePrecision('lng'),
  takenAt: timestamp('taken_at', { withTimezone: true }),
  // pending → committed.
  status: text('status').notNull().default('pending'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('attachments_status').on(t.status),
  index('attachments_hash').on(t.hash),
  index('attachments_storage_key').on(t.storageKey),
]);

// Messages (docs/EMAIL_SERVICE.md 1.2; SMS_SERVICE Part 1): one row per
// message a script sent — email today, text messages later; `channel` says
// which, and a later kind is a new value, never a new table. Its id is held
// by the activity history entry under `system_messages`. pending → ready when
// that entry is saved → sent | failed → delivered | bounced | complained. No
// foreign key to records: a message outlives its record.
export const messages = pgTable('messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  channel: text('channel').notNull().default('email'),
  /** Empty for a sign-in email about no operation (SIGN_IN_EMAILS §4). */
  operationId: text('operation_id'),
  /** Empty for a platform email about no record (PUBLIC_ACCESS §8.2). */
  recordId: text('record_id'),
  /** Empty for a platform email — no activity, no history entry. */
  entryId: uuid('entry_id'),
  toAddress: text('to_address').notNull(),
  replyTo: text('reply_to'),
  /** An email's subject; a text message has none. */
  subject: text('subject'),
  body: text('body').notNull(),
  attachmentIds: jsonb('attachment_ids').$type<string[]>().notNull().default([]),
  status: text('status').notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  error: text('error'),
  /** The provider's id once accepted (SES's for an email). */
  providerMessageId: text('provider_message_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  outcomeAt: timestamp('outcome_at', { withTimezone: true }),
}, (t) => [
  index('messages_operation_created').on(t.operationId, t.createdAt),
  index('messages_record').on(t.recordId),
  index('messages_provider_message').on(t.providerMessageId),
]);

// Public access (docs/PUBLIC_ACCESS.md §5): one row per visitor access, from
// the moment a code is asked for — the code, then the 2-hour session, then
// (once the visitor's create saves) the record and its magic link key. Only
// hashes are stored. Migration 0033.
export const publicAccess = pgTable('public_access', {
  id: uuid('id').primaryKey().defaultRandom(),
  operationId: text('operation_id').notNull(),
  appId: text('app_id').notNull(),
  /** The visitor's email, lower-cased. */
  email: text('email').notNull(),
  codeHash: text('code_hash'),
  codeExpiresAt: timestamp('code_expires_at', { withTimezone: true }),
  codeTries: integer('code_tries').notNull().default(0),
  recordId: text('record_id'),
  keyHash: text('key_hash'),
  keyExpiresAt: timestamp('key_expires_at', { withTimezone: true }),
  sessionHash: text('session_hash'),
  sessionExpiresAt: timestamp('session_expires_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  foreignKey({
    columns: [t.operationId, t.recordId],
    foreignColumns: [records.operationId, records.id],
    name: 'public_access_record_fk',
  }).onDelete('cascade'),
  uniqueIndex('public_access_key_hash').on(t.keyHash),
  uniqueIndex('public_access_session_hash').on(t.sessionHash),
]);

// Performance logging (docs/PERFORMANCE_LOGGING.md) — entirely disconnected
// from working data: never in a record's history, never audit, never
// projected to reporting. One row per timed span; deleted after 30 days
// (§7), so nothing here is depended on surviving.
export const perfSpans = pgTable('perf_spans', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  traceId: text('trace_id').notNull(),
  spanId: text('span_id').notNull(),
  parentId: text('parent_id'),
  side: text('side').$type<'server' | 'browser'>().notNull(),
  kind: text('kind').notNull(),
  name: text('name').notNull(),
  orgId: text('org_id'),
  operationId: text('operation_id'),
  userEmail: text('user_email'),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
  durationMs: integer('duration_ms').notNull(),
  outcome: text('outcome').$type<'ok' | 'refused' | 'error'>().notNull(),
  message: text('message'),
  // Only the counts that apply per kind (§4) — never queried by key alone.
  counts: jsonb('counts').$type<Record<string, number>>(),
}, (t) => [
  index('perf_spans_started').on(t.startedAt),
  index('perf_spans_kind_name_started').on(t.kind, t.name, t.startedAt),
  index('perf_spans_trace').on(t.traceId),
]);

/** One row per scope — 'platform' or an operation id (§6). Each switch is
 *  independently on/off; an operation row's may additionally be 'follow',
 *  meaning defer to the platform row. The platform row's own switches are
 *  read as on/off only — 'follow' on it would have nothing above it to defer
 *  to, so `setSettings` never writes one there. */
export const perfSettings = pgTable('perf_settings', {
  scope: text('scope').primaryKey(),
  enabled: text('enabled').$type<'on' | 'off' | 'follow'>().notNull().default('on'),
  server: text('server').$type<'on' | 'off' | 'follow'>().notNull().default('on'),
  browser: text('browser').$type<'on' | 'off' | 'follow'>().notNull().default('on'),
  dbCounts: text('db_counts').$type<'on' | 'off' | 'follow'>().notNull().default('on'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const rptAttributes = pgTable('rpt_attributes', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  activityRowId: bigint('activity_row_id', { mode: 'number' }).notNull().references(() => rptActivities.id),
  key: text('key').notNull(),
  // Single text column — queries stay uniform; typed queries cast on query.
  value: text('value'),
  waiveDesc: text('waive_desc'),
}, (t) => [
  index('rpt_attributes_activity').on(t.activityRowId),
  index('rpt_attributes_key_value').on(t.key, t.value),
]);
