# @fluxus/server — Living Spec

The backend host (DSL Phase 4, built 2026-07-12): the third front door on
the one activity pipeline — and since backend stage 2 (same day) the *only*
door to persistence: the workbench and the page builder run their reads off
the records they fetched (`@fluxus/client`; never a whole operation since
2026-11-09) and their mutations through `activities.run`. Headless invocation over HTTP, records in Postgres, the
reporting projection. Root ARCHITECTURE.md owns the cross-package data
architecture; this SPEC covers what the server package owns.

## The request model: a database store, read on demand (**BUILT 2026-09-25**)

[SERVER_DATA_LOADING](../../../docs/archive/SERVER_DATA_LOADING.md) step 2. Per request
the server:

1. resolves the operation to its solution and loads that solution's model —
   **no record** (`loadOperationHost`; the `host_load` span counts nothing,
   ruling 23);
2. builds one engine over a **`DatabaseStore`** (`src/databaseStore.ts`) — one
   per request, never shared — which reads from Postgres only what a script
   asks for, and writes each change the moment it is made;
3. runs the same pipeline every browser host runs, through the engine's
   waiting functions (`validateSubmission` → `runActivity`: availability gate →
   before hook → record_map → after hook → history append).

**Reads** always select `id, type_ref, custom_fields`, never
`activity_history`, scoped by `operation_id`:

| Asked for | SQL |
|---|---|
| a record by id — the anchor, a reference followed | `WHERE id = $1` |
| a record query — `records.x.where(…)…`, a reverse reference (step 3) | one statement: `WHERE type_ref = $1 AND …`, see below |
| a type's records (the engine's own paths; no script reaches it) | `WHERE type_ref = $1 ORDER BY id` |
| records by field value — `geo`, reference checks | `WHERE type_ref = $1 AND custom_fields->>$2 = $3` |
| "does another record already have this unique value?" | `SELECT 1 … AND id <> $4 LIMIT 1` |

Values, field keys and type ids go in as parameters.

**Record queries as SQL (step 3, BUILT 2026-09-25).** `DatabaseStore.queryRecords`
takes the evaluator's `RecordQuery` and runs it as one statement
(`src/recordQuery.ts`): `SELECT r.id, r.type_ref, r.custom_fields FROM records r`
with one `LEFT JOIN records` per reference a filter follows, the filters ANDed
in `WHERE`, `ORDER BY` the sort keys `NULLS LAST` then `r.id`, and `LIMIT`
`min(top, maxRows + 1)` — or `SELECT count(*)` for `.count`. Written to DSL
GRAMMAR §4.5: each field read by its declared type (a guarded cast, so a blank
or unfit value is null — `pg_input_is_valid` checks dates), text compared and
sorted `lower()`, `ILIKE … ESCAPE ''`, each comparison wrapped
(`COALESCE(…, false)`, `IS DISTINCT FROM`), except an id (below), dates and date arithmetic
`AT TIME ZONE` the operation's zone (`query.timeZone`, as a parameter),
`%` as `mod(numeric, numeric)`. Inside a run's transaction a statement that
divides runs under its own savepoint, so a division by zero is the DSL's
"Division by zero" error, not a fault that fails the run; any other database
error is a fault as before. Rows already held come back as the held objects.
No field indexes (ruling 6): `records_operation_type` narrows every query to one
type. Neon and PGlite both use C collation, so text orders by code point, as it
does in memory.

**A record found by its `id` uses the primary key (2027-01-02).** `where(id = …)` and
`where(id in […])` compare the id as it is: inside `lower()` or `COALESCE`, as other
comparisons are, the index cannot be used and every record of the type is read. At
200,000 records of a type, one record by its id went from 173 ms to 0.5 ms (PGlite). It
holds for an id alone or joined to other conditions with `and`, not inside an `or` or a
`not`. So an id matches only the very same id, capitals included (GRAMMAR §4.5).

**Held for the request.** Every record read is kept by id; the same object is
handed back for the same id and changed in place by every write — the router's
anchor and the `invoke` closure `runActivity` builds rely on it. A savepoint
that rolls back restores the held records it touched (fields, entries, records
it created or deleted). Discarded with the store — not caching (ruling 2).

**Writes, as they happen.** Create: `INSERT` (the primary key refuses a
clashing id; ids are UUIDv7). Update: `custom_fields = custom_fields ||
$changed` — only the fields given. Delete: `DELETE`. A history entry:
**one statement** — the append, its `rpt_activities` and `rpt_attributes` rows
and the `attachments` flip, as data-modifying CTEs that land only if the record is
still there. `updated_at` on every write. Unique and immutable checks run
before the write, against the database.

**The transaction.** `activities.run` opens it (`store.begin()`) before its
first read — the anchor — and every read and write of the run goes through it,
so the run sees its own writes. A hook's writes run inside a **savepoint**
(`store.savepoint()`, opened at the hook's first write); a failing hook rolls
back to it. `queue`d calls and the activity's emails are held
(`store.afterCommit`) and dispatched after the commit, never on a rollback.
**Each dispatch is guarded** (EMAIL_SERVICE 1.4, 2026-12-24): a throw or a
rejected promise is logged, never passed on, and the next still runs — the
writes are saved, so nothing after that point may change the person's answer.
What commits (§4.2):

- gate or before hook refuses, or the run needs confirmation (a DELETE awaiting
  its confirmation included): **rolled back**;
- the after hook fails (`AfterHookFailedError`) — itself or a run it started
  with `addActivity`: **rolled back**, whole — an activity run is all or nothing
  (FILES_AND_AUTOMATION_ENTRIES 4.1, 2026-12-21; until then the record map
  change and the entry committed);
- anything else fails — a record deleted meanwhile (`RecordDeletedMeanwhileError`
  → `CONFLICT`, ruling 17), a database error: **rolled back**. The store keeps
  the first such failure as `store.fault`, even after a hook's savepoint rolled
  it back, and `commit()` refuses while one is set.

**Two people at the same moment** (BOOKING §8.4, 2026-12-31). Nothing for an
author to do:

- **Two activities on one record take turns.** `activities.run` reads the record
  with `store.lockRecord` (`SELECT … FOR UPDATE`), an app's own activity its
  app's record, and the engine does the same for one a hook starts. The second
  waits until the first is saved, then works from what it saved: its condition is
  asked of the new values. Whatever the request had read before its transaction
  opened, of any record, is forgotten then; the held object itself is refilled in
  place.
- **A filtered update or delete** (`RecordQuery.lock`) adds `FOR UPDATE OF r`.
  Postgres waits for a row someone is changing, tries the filter on it again, and
  leaves it out if it no longer fits.
- **If two activities each wait for the other**, the database stops one (`40P01`):
  "Someone else was changing this at the same moment. Please try again."
  (`db/errors.ts`), `CONFLICT`, nothing of it saved.
- A record is held for as long as the activity takes, its services included, and
  each one waiting keeps a database connection (ten a process).
- `scripts/try-same-moment.ts` tries six cases, up to 40 rounds each, on an empty real
  Postgres (`DATABASE_URL`); the tests' PGlite has one connection, so there nothing
  ever waits. With `--without` the holding is off, and the cases go wrong.

`activities.query` (a GET) and `scripts.query` open **no** transaction: they
read, and a GET's light entry is the one-statement append at the end, written
whichever way `returns` went. PGlite serialises transactions (a query waits for
an open one), so in dev a run holds other requests until it ends; on Postgres a
run holds only the rows it wrote (SERVER_DATA_LOADING §11 on lock waits and
deadlocks).

*Reversed 2026-09-25: partition snapshot, not async rewrite* (ruled at Phase 4
kickoff). The engine's Store and the evaluator were synchronous, so per request
the server loaded the operation's record partition into a `MemoryAdapter`, ran
the sync engine, and wrote back what differed from a load-time baseline in one
transaction (step 1 of the same spec had already stopped reading history and
turned write-back into patches and appends). Dropped because the cost grew with
the operation, not the request: every run and every GET read every record.
`writeBack` and the baseline went with it.

## What the package owns

```
src/db/schema.ts       — Drizzle schema: orgs + solutions + operations (the tier,
                         CONSOLE_RUNTIME_SPEC §2), user_roles +
                         sol_admins (governance store, §2a),
                         sdm_attributes/_workflows/_record_types/_functions/
                         _roles/_menus (the model, one table per collection —
                         the ONLY copy since 0020 dropped the derived
                         sdm_configs snapshot), pages (solution-keyed),
                         page_versions (append-only published snapshots, §3),
                         records (transactional, operation-keyed),
                         rpt_activities + rpt_attributes (reporting,
                         operation-keyed), attachments (stored files),
                         perf_spans + perf_settings (the performance log —
                         disconnected from working data, see below)
src/db/client.ts       — driver selection (DATABASE_URL → node-postgres/Neon;
                         else PGlite) + boot-time idempotent DDL
src/auth.ts            — bearer-JWT verification against Neon Auth's JWKS
                         (jose), env-driven posture, the two-lookup
                         roles-resolver seam (stubbed)
src/users/account.ts   — the sign-in provider's account for a person who was added
                         (`neon_auth."user"`; the only place we write there)
src/runtimeUrl.ts      — the Runtime's address, checked; the code sign-in address
src/databaseStore.ts   — DatabaseStore: reads on demand, writes through, the
                         run's transaction + hook savepoints, the one-statement
                         entry append (+ reporting rows, attachments flip), record
                         queries (`queryRecords`)
src/recordQuery.ts     — a record query as one SQL statement (step 3)
src/host.ts            — loadOperationHost (resolve operation → solution, load
                         the model, build the store + engine) / putModel +
                         the per-entity model writes (modelCollections,
                         putModelEntity/deleteModelEntity);
                         orgs + solutions + operations helpers (ensure/list/
                         create/getOrg/putOrgProfile/getOperation/
                         putOperationMenu)
scripts/               — bootstrap, migrate, the three check-* scripts (rerun
                         as needed), apps-step3 and apps-step6 (tests import
                         them). The 40 one-off data scripts were deleted
                         2026-11-03, before the config → model rename; a doc
                         that names one finds it in git history
scripts/retire-id-field.ts (deleted 2026-11-03)
                       — one-off, 2026-09-18: drops `id_field` from every stored
                         record type (every record now gets an issued UUIDv7).
                         Idempotent, `--dry`. Ran against `projects` (3 types)
                         on 2026-09-18 and `demo/sdm` (10) on 2026-09-21; every
                         stored solution is now off natural keys. The delay was
                         instructive: a config write validates the WHOLE graph,
                         so two dead items in `demo/sdm`'s default menu — labels
                         with no page and no children, unrelated to identity —
                         refused every write to that solution until they were
                         removed in the Console
src/projection.ts      — the client projection: computeReadable (the record-type
                         read filter, shared by the data and model cuts) and
                         projectModel (the stored model → the browser's copy).
                         The ONE place that decides what leaves the server.
                         Its per-field whitelists are locked to the model types
                         by three tests (2026-09-18) — a field added to a usage
                         wrapper, a type config or a pool attribute and not
                         named here fails the build rather than going missing in
                         the browser, which is how `source` and `field` were
                         both lost for three days
src/router.ts          — the tRPC router: orgs.get/putProfile,
                         solutions.list/create/update/delete,
                         operations.list/get/create/putModel,
                         model.get/getForOperation/put
                         + the per-entity model writes (putAttribute…
                         deleteRole), apps.*, pages.*, page.activities,
                         page.activityHistory,
                         records.*, activities.run, files.*, perf.*
                         (routers/perf.ts), assistant.* (routers/assistant.ts);
                         DEFAULT_ORG/DEFAULT_SOLUTION/DEFAULT_OPERATION
src/assistant/         — the AI assistant (below): claude.ts (the one call to
                         Claude, behind the `AssistantModel` seam),
                         instructions.ts (what it is told, and its tools),
                         guide.ts (its guide to workflows and FluxScript),
                         spending.ts (its prices and daily limit)
src/services/blob.ts   — the blob-store seam (R2): the ONLY module touching the
                         S3 client; presign helpers, exists/read/write, key
                         generation, cost constants. Unconfigured when
                         FLUXUS_R2_* is unset
src/services/photoSizes.ts — photo sizes made on request (below):
                         `photoSizeLinks`, the one function that makes them
                         (sharp). No caller yet — `services.pdf.render` will be
src/perf/              — performance logging (below): context.ts (the
                         AsyncLocalStorage trace + `withSpan`), settings.ts
                         (the switches, 30s cache), store.ts (insert +
                         30-day sweep), report.ts (the dashboard's queries),
                         dbWrap.ts (node-postgres query/connect timing),
                         outcome.ts (ok / refused / error)
src/routers/perf.ts    — perf.record / settings / setSettings / report
src/app.ts             — Hono app; tRPC mounted via the fetch adapter
src/index.ts           — local entry (Node, @hono/node-server, PGlite at .data/)
src/lambda.ts          — raw-AWS entry (hono/aws-lambda) — the kept-warm exit
                         path per docs/DEPLOYMENT.md, not the deploy target
src/vercel.ts          — prod entry (hono/vercel; requires DATABASE_URL);
                         `npm run build:vercel` bundles it (esbuild, one ESM
                         file) to api/index.mjs (generated, gitignored) —
                         with vercel.json the only Vercel-specifics by ruling
src/services/notify.ts — where `notify.user` messages go (UserMessageSink,
                         console default); the module itself is the engine's
src/services/email.ts  — the SES sender (EMAIL_SERVICE 1.4) and SES's
                         reports onto the row (Part 2, `applySesEvent`)
src/services/sns.ts    — receiving from SNS, any topic: signature (AWS's
                         `sns-validator`), topic, subscription confirmation
src/services/sms.ts    — the AWS SMS sender (SMS_SERVICE 2.4)
src/services/messages.ts — the send (by channel) and the server's notify sink,
                         for emails and text messages alike
scripts/bootstrap.ts   — the only script that writes: promotes the first org
                         admin into an existing org (lockout recovery)
scripts/migrate.ts     — applies drizzle-kit migrations against DATABASE_URL
```

## The API surface

tRPC procedures — functions by name, no GET/POST design (agreed stack,
ARCHITECTURE.md "Hosting options"). Two partition keys after the operations
tier (CONSOLE_RUNTIME_SPEC §1–2): design artifacts take `solutionId?`, data
takes `operationId?` (both default `demo/sdm`):

- **Who may list** (2026-12-30): `orgs.get` and `solutions.list` answer only
  someone who may open that organisation's Console (`requireListableOrg`,
  FORBIDDEN otherwise), and `operations.list` returns only the operations of such
  organisations; a platform admin gets all of them. Until then signing in was
  enough, and customers now sign in too. Whose Console a person may open is one
  answer, `consoleOrgsOf` (`users/console-orgs.ts`): the organisations they own,
  administer, build a solution of, or administer an operation of, suspended
  people excepted. `hasConsoleAccess` uses it too; it used to count building or
  administering anything in **any** organisation.
- **`orgs.get`** `{ orgId? }` → the org profile (unknown id ⇒ a synthetic row,
  so an un-onboarded workspace renders rather than errors) / **`orgs.putProfile`**
  `{ orgId?, name }` — **the name only**, **org admin of that org** (ungated
  until 2026-12-27: any signed-in user could rename any org). `owner_email` is deliberately not
  writable here: changing it is ownership transfer, and this is org-admin work,
  so an org admin who could write it would promote themselves to the root that
  appoints org admins. There is
  deliberately **no `orgs.create`** (signup needs user → org resolution) and
  `plan`/`status` are not writable: they are ours to set, not the org's.
- **`solutions.list`** → `{ id, name, origin }[]` / **`solutions.create`**
  `{ orgId?, name }` → `{ id }` (**org admin** of that org). **The server makes the id**, a random UUID
  (the user, 2027-01-02). Until then the Console sent one made from the name, which clashed
  with another organisation's solution of the same name and kept the old words after a
  rename; ids from before then stay as they are. **One solution of a name in an
  organisation**, capitals and spaces around it aside: a second is refused on create and on
  rename (`NameTakenError` → `CONFLICT`). Checked before saving, not by a database
  constraint, so two at the very same moment could both get in /
  **`solutions.update`** `{ solutionId, name }` (**org admin** since 2026-08-02) —
  **name only**: the id is permanent, since config, pages, versions, sol users
  and every operation are keyed on it. Called `update`, not `rename`,
  because the profile will grow. / **`solutions.delete`** `{ solutionId }`
  (**org admin** since 2026-08-02) — **wired but not implemented**: it validates the
  solution exists and then throws `NotImplementedError` → `NOT_IMPLEMENTED`,
  destroying nothing. The ruling it waits on is a **cascade** (2026-07-31:
  deleting a solution deletes the operations running it, records included), and
  `host.deleteSolution` carries the TODO listing every table that has to go and
  the two open questions (R2 blobs, whether a deletion is recorded).
- **`operations.list`** →
  `OperationRow[]` / **`operations.get`** `{ operationId? }` →
  `{ id, orgId, solutionId, name, solutionName, orgName }` — both
  **without the menu** since 2026-10-18 (and with no `config` since
  2026-11-03, when the menu became its own column): the
  Runtime gets the caller's menu from `apps.user`, the Console from
  `apps.list` (the display
  names ride along for the Runtime header's identity line — solution M10, org
  M13; both fall back to their id so a missing row can't break boot)
  / **`operations.create`**
  `{ solutionId, name, timeZone }` → `{ id }`, the id made here and the name refused when
  taken, as for a solution; an operation's name is taken whichever solution it runs (**org admin**; `timeZone` since
  2026-12-31, required, a name both the runtime and Postgres know, refused
  otherwise; `list` and `get` answer it) / **`operations.putMenu`**
  `{ operationId?, config }` (**op admin** since 2026-08-02) — the operation's
  **app menu** since 2026-10-18 (APPS_AND_INSTANCES §2.5): leaves
  `{ id, appId }` and groups `{ id, label, items }` of leaves, one level deep,
  no roles and no page on either; **validated at save**: every leaf points at
  an app of this operation, an app appears at most once, item ids are unique.
  (Until then it was the override of the solution's `default_menu`, with pages
  and roles on its items — CONSOLE_RUNTIME_SPEC §5, reversed.)
  Plain auth-tier CRUD — no SDM, no activities. `operations.get` is the
  Runtime's resolution door: `@fluxus/client.connect(operationId)` calls it
  first, then loads config + pages by the returned `solutionId`.
- **`me`** `{ operationId? }` → `{ id, name, email, roles, authConfigured }` —
  the caller's identity + roles resolved for the operation. (The Runtime used it
  for cosmetic menu filtering until 2026-10-18; the server builds each caller's
  menu now, `apps.user`.)
- **Governance (RBAC stage 1)** — over the `user_roles` / `sol_admins` store.
  **`userRoles.roles`** `{ operationId? }` → the linked solution's declared role
  defs (the picker; open, exposes no user data); **`userRoles.list`**
  `{ operationId? }` / **`userRoles.put`** `{ operationId?, email, roleIds }`
  (empty roleIds clears the row) — both **op-admin** gated, and an org admin is
  refused deliberately.
- **Users, admins and roles (rewritten 2026-08-04)** — one router per list, each
  governed by one tier. The whole surface is `src/routers/users.ts`; the store is
  `src/users/`; the checks are `src/gates.ts`.

  | Router | Procedures | Tier |
  |---|---|---|
  | `users` | `list` `{orgId?}`, `invite` `{email,name?,operationId?,orgId?}`, `setStatus` `{email,status,orgId?}`, `expire` `{email,orgId?}`, `unexpire` | org admin; `invite` also owner or op admin of the named operation |
  | `orgAdmins` | `list`, `owner`, `appoint` `{email}`, `remove` `{email}` | list = org admin **or owner**; **appoint/remove = owner only** |
  | `solAdmins` | `list` `{solutionId}`, `listByOrg` `{orgId?}`, `appoint` `{solutionId,email}`, `remove` | org admin, including the read |
  | `opAdmins` | `list` `{operationId}`, `listBySolution` `{solutionId}`, `appoint`, `remove` | appoint/remove = org admin; `list` = op **or** org admin |
  | `opUsers` | `list` `{operationId}`, `add` `{operationId,email}`, `remove` | `list`/`add` = op **or** org admin; `remove` = op admin |

  **Invite grants nothing anywhere** — it adds a row to `users` and stops. Every
  appointment is a separate call on the list it belongs to. Appointment refuses
  an email that is not in the pool: invite, then appoint, enforced in the store
  rather than assumed by the UI.

  `opUsers.remove` clears that person's roles in the operation; `users.expire`
  drops every grant at every tier, so nothing outlives the relationship that
  justified it — but **keeps the person row**, always (see *Lifecycle* below).
- **The tiers (rewritten 2026-08-04)** — five checks in `src/gates.ts`, one per
  tier, deliberately **not nested**: `requireOrgOwner` (`orgs.owner_email`),
  `requireOrgAdmin` (`org_admins`), `requireOpAdmin` (`op_admins`, per
  operation), `requireSolAdmin` (`sol_admins`, per solution) and `requireOpUser`
  (entry — `op_users` OR `op_admins`, since an admin row implies entry — in the
  operation's own organisation, read from its row; until 2026-12-30 always
  `default`, so nobody entered an operation of any other).
  Authority has one root — the **owner** — and flows **downward only**; no tier
  appoints its own tier. The governing split is **identity vs authorization**:

  | Procedure | Tier |
  |---|---|
  | `users.*` (lifecycle), `solutions.create`, `operations.create`, `orgs.putProfile` | org admin |
  | `orgAdmins.appoint` / `remove` | **owner only** |
  | `solAdmins.*`, `opAdmins.appoint` / `remove` | org admin |
  | `opUsers.add` | op admin **or** org admin |
  | `opUsers.remove`, `userRoles.*`, `operations.putMenu`, `apps.list` / `get` / `put` | op admin |
  | The per-entity model writes, `pages.*` (draft `pages.list` included), `publish`, `model.versions` / `pages.versions` / `pages.getVersion` (gated 2026-11-03) | sol admin |
  | `model.get`, `pages.publishedPaths` | sol admin **or** op admin of one of the solution's operations (2026-10-18) |

  **Sol admins have no user-facing grant at all** — including `solAdmins.list`,
  which carries real emails. A person building the model has no business over
  real identities.

  An **org admin is not implicitly an op admin**: they may not manage roles or
  the menu override until they appoint themselves one. A speed bump, not a wall
  — the point is that the grant becomes explicit and auditable rather than
  ambient. **Ownership itself is not an org-admin grant** for the same reason:
  the owner passes `requireOrgAdmin` through their `org_admins` row, which
  registration writes (2026-12-27) and the owner may remove.

  The one read that crosses (2026-08-09): **`orgAdmins.list` answers the owner as
  well as an org admin**. The owner is that list's sole editor and deliberately
  not an admin, so gating the read on `org_admins` alone locked them out of the
  only list they govern — and a list a caller may not read renders as an empty
  one, which is a lie about who administers the organisation. It stays a read:
  `users.list` and the rest of the org tier remain the admin's. Same shape as
  `opAdmins.list`/`opUsers.list` answering either tier, and like those it is a
  local helper in the router, not a sixth gate.

  **Suspension bites every tier**: each `is*Admin` re-reads the pool row, so a
  suspended person is no admin anywhere while their grants survive intact for
  reinstatement. **Entry too** (fixed 2026-12-29 — until then a suspended
  ordinary user still got in): `requireOpUser` refuses them, "Your access is
  suspended". `isOpUser` still answers yes for one, so a public app tells them
  to sign in rather than taking them for a visitor.

  **Lifecycle, and why there is no delete** (migration 0017) — `suspended` is a
  reversible pause that keeps every grant; **`expired`** is terminal and drops
  them all, stamping `expired_at`. Neither deletes the row, and nothing else
  does either. Deleting a person deleted nothing they had *done* — record
  history, `rpt_activities` and the publish trails are append-only and carry no
  foreign keys — but it deleted the only row that could say who they *were*:
  `author` is an auth id, and `users.auth_user_id` is the only bridge from that
  id to a name (`authorNames`, `users/names.ts`).
  **`bindAuthUser` writes a first sign-in on the person's row in every organisation that
  has the email** (2027-01-01; only `default` before), turning *invited* into *active* there. Expiry **replaced** removal rather than joining it. `bindAuthUser`
  will not resurrect an expired row, a first sign-in makes only an `invited` person
  active (someone suspended before it stays suspended), and `setUserStatus` refuses `expired` —
  dropping grants is not something a status write may do silently. Expiry drops
  `sol_admins` rows for that organisation's solutions only (2026-12-31).

  `hasConsoleAccess` derives "may open the Console" — owner, org admin, sol
  admin of anything, or (2026-10-18) op admin of anything: operation admins use
  the Console for their operations (APPS_AND_INSTANCES §2.6). Never a stored flag. The owner's derivation is what makes
  the first appointment reachable on a fresh org, where nobody holds a grant.
- **Bootstrap** — `bootstrapOrgAdmin(db, { email })`, exposed as
  `npm run bootstrap`. No signup plus a strict entry gate means the
  chain cannot start itself: after migration 0010, an operation admits nobody,
  including the Console, which reaches an operation through the same gate as the
  Runtime — so nobody can open the screen that would invite the first person.
  Something outside the request path has to write the first row. **Deliberately
  a script and not a migration**: it needs an env var (plain SQL cannot read
  one), and it must be **re-runnable**, because it is also the lockout recovery
  tool and a lockout you can only fix by writing another migration is not a fix.
  Three rules make re-runs safe — the pool row and the `org_admins` appointment
  are upserted (promotion is the point); ownership is claimed **only** if the org
  has none (transfer is a deliberate act, never a side effect); and `op_admins` /
  `sol_admins` rows are written **only** where nobody administers that operation
  or solution yet. It is safe against production because that is all it writes:
  since 2026-08-05 it is the **only** script that writes anything, and it
  installs no content. It also **requires the org to exist** — recovery promotes
  someone inside a tenancy, it never invents one, so on an empty database
  `platform.registerOrg` comes first.

  **Superseded for every org but the first (2026-08-03)**: `platform.registerOrg`
  now writes an org and its owner in one act inside the request path, so the
  script's job shrinks to what it should always have been — lockout recovery,
  and the very first admin on a fresh deployment. See "The platform tier" below.
- **The platform tier** — above every org (ruled 2026-08-03), and the only
  caller that may read across orgs or create one. `requirePlatformAdmin` guards
  `platform.listOrgs` and `platform.registerOrg`; membership is
  `isPlatformAdmin(email)` in `auth.ts`, an **env allowlist**
  (`FLUXUS_PLATFORM_ADMINS`) rather than a table — a `platform_users` table
  recreates one tier up exactly the chicken-and-egg the bootstrap script exists
  to escape, and the env is already outside the request path, which is the only
  property the first row of any tier needs.

  **This gate alone does not fall open when auth is unconfigured.** Every other
  check here is open in demo posture, on the reasoning that with no identity
  there is nothing to gate on — but those guard one org's data from that org's
  own people. This one guards every org from everyone, and an unconfigured dev
  machine must not be one where anyone who can reach the port registers orgs.

  `registerOrg` writes four things **in one act**: the `orgs` row, its
  `owner_email` (the root of authority), the owner's `users` row — the
  organisation's **first user** — and the owner's `org_admins` row. Nobody
  invites the owner, because there is nobody there to do it, so the act that
  creates the org creates the person (2026-08-04). **The owner is an org admin
  from registration** (2026-12-27, reversing 2026-08-04's "not an admin,
  appoints themselves one"): only the owner appoints org admins, so withholding
  the row bought nothing but a step. It is an ordinary row — listed, and
  removable by the owner. Migration 0031 gave every existing owner the same
  row. Console access is still derived from ownership, so an owner who removed
  it can re-appoint themselves.
  Duplicate id ⇒ `CONFLICT`; ids are `^[a-z0-9][a-z0-9-]*$` because the id **is**
  the URL (`/o/<orgId>/…`). Nothing is emailed — an invite is a database row
  until a mail sender exists.
- **`org_id` as a boundary** (2026-08-03) — registering a second org made the
  org key load-bearing and exposed two things that had been invisible while
  `'default'` was the only org. `createOperation` never set `org_id`, so every
  operation landed in `'default'` whatever its solution belonged to; an operation
  now **inherits its solution's org** (the link is binding and permanent, so a
  mismatch could never be corrected). And six `requireOrgAdmin(ctx)` call sites
  defaulted to `'default'`, so an admin of the default org could create, rename,
  delete and staff solutions in anyone's workspace while the real owner was
  refused; each now names the org being written to, resolved via
  `getSolutionOrg` where the input does not carry it.
- **The entry gate** — `resolveUser` is the one choke point every
  operation-scoped call passes through, so the op-user check lives there.
  **Strict, not dormant** (ruled 2026-08-02): an operation with no `op_users`
  admits nobody — `FORBIDDEN`. Deliberately unlike the record-type/page/
  sol-user surfaces, which are dormant-until-declared: those ask *what may
  you see*, where an unconfigured model staying visible is a reasonable adoption
  default; this asks *may you enter*, and an operation with no users listed has
  literally no users. An empty list is an answer, not an absence of one. The
  demo posture (auth unconfigured) is still open — with no identity to check
  there is nothing to gate on. Entry and roles stay independent — an op
  user with no roles enters and sees nothing (valid), and roles without an
  `op_users` row never grant entry. There is **no design-plane bypass**: the
  sol-user resolver is dormant-open today, so a bypass would make the gate a
  no-op — someone who builds the solution adds themselves like anyone else.
- **`activities.run`** `{ operationId?, activityId, recordId?, attributes, waived?,
  acknowledgedWarnings? }` → `RunActivityResult`. There is no free-form side
  channel: the `callbackData: z.unknown()` input was **removed 2026-08-09**
  (DATA_THROUGH_ACTIVITIES §4) — every value a run carries arrives as a
  declared attribute and goes through `validateSubmission`. The headless
  contract (DSL_SPEC §5): the activity's attribute list is its parameter
  signature; `validateSubmission` (engine) enforces the trio — show
  conditions (hidden ⇒ exempt from required, but supplying a hidden value is
  an error), required, validation rules — plus datasource membership and
  reference existence, which the form guarantees by construction. Attribute
  values transit as arbitrary JSON — scalars are strings as the form submits,
  file/photo descriptors are objects, multi values are arrays;
  `validateSubmission` does the authoritative per-type shape check. `recordId`
  anchors non-CREATE activities and is rejected on CREATE. Warn soft-stop
  returns `needs-confirmation` with nothing persisted; re-run with
  `acknowledgedWarnings`. A GET is refused here — it has its own door.
  **`appId`** (2026-10-18): a call from the Runtime names its app, and checks 1
  and 2 run first (see "An operation's apps"). **The run's reference fields are
  not read-checked, for anyone** (2026-12-28, PUBLIC_ACCESS Part 5): a
  reference — top-level, or a composite cell — may name any existing record of
  its type; only an app's record is refused (`canRead`). *Until then check 5
  covered them: a reference to a record the caller may not read was refused
  ("<label>: Record access denied").*
  **`opening: true`** (2026-12-31, BOOKING §8.6): the app's page is being opened
  and names this as what it starts (`openingActivityId`). It must be one of the
  app's own. Its conditions are asked before the app's record is held, so
  people opening a page do not take turns, and again once it is held, as someone
  may have done the work a moment before; when they do not hold, the answer is
  `{ status: 'not-started' }`, with nothing run or recorded. A condition that
  cannot be worked out is an error. A visitor without a session starts nothing.
- **`activities.query`** `{ operationId?, appId?, activityId, recordId?, attributes }`
  → `QueryActivityResult` — the read path (DSL_SPEC §5a, built 2026-08-09). A
  tRPC **query, not a mutation**: no record data changes and there is no
  confirmation round-trip. It does write one thing — the light entry the engine
  records on the anchor (step 3, 2026-08-11) — appended in one statement
  (no transaction), including on the way out of a failure, because the read
  happened either way. The app names a GET activity
  and the model answers; the query itself never reaches the browser (`returns`
  lives on the server grade of the model and `projectModel` cannot copy it).
  The parameters are the activity's attributes and go through the same
  `validateSubmission`. `recordId` is optional and, when given, is read-gated
  like any anchor (unreadable ⇒ "Record access denied"). Authorisation is the activity's own
  `show_condition`, with no second filter over the answer — see the engine SPEC
  for why. **Logged light** on the anchor when one is given: parameters,
  caller, outcome, duration, never the answer; anchorless reads leave no trace.
  `appId` runs checks 1 and 2 first, and since step 4 checks 3, 4 and 6 for
  the GET (see "An operation's apps"); a GET's parameters are not read-checked
  (a GET decides what it returns).
- **`activities.activityValues`** `{ operationId?, appId?, activityId, recordId }`
  → `ActivityValues` (`{ id, typeRef, values, labels }`) — what an activity
  needs to start on a record (built 2026-12-28,
  [PAGE_RECORD_DATA](../../../docs/PAGE_RECORD_DATA.md) §4), so a page never
  holds the whole record. `values` holds the record's fields whose keys match
  the activity's top-level attributes (composites none — the form starts them
  empty), file and photo values with their details (`fillStoredFiles`);
  `labels` (the `ReferenceLabel` shape) one per record its reference fields
  point to, single or multi-valued, by the display field the form looks it up
  with — the attribute's declared field's `fk_display_field`, else the record
  type's field of the same key — whatever the caller may read (2026-12-28,
  PUBLIC_ACCESS Part 5; until then none for an unreadable type), never for an
  app's record. Nothing else: no other field, no activity history, no references.
  **The same checks as running the activity** (the user, 2026-12-28): checks
  1–3 through an app, read access to the record ("Record access denied"), the
  record's type's workflow listing the activity, and both conditions through
  `offeredActivities` ("'<name>' is not available on this record"). A CREATE,
  a GET or an app's own activity is refused — none starts on a record. With
  no app, an operation admin (the Console's page preview). A query: nothing
  is logged.
- **`page.activityHistory`** `{ operationId?, appId?, recordId, slotId?, expression?, off?, search?, before? }`
  → `{ entries, more, activities }` (2027-01-01, [ACTIVITY_HISTORY](../../../docs/ACTIVITY_HISTORY.md); `src/activityHistory.ts`) — a part of a
  record's activity history for an `ActivityHistory` component: the newest 20, or the 20 after the entry `before`.
  **Which activities show is the component's own expression**, read from `slotId` of the app's latest published
  page and worked out here, for this caller and the stored record; a slot holding anything else is CONFLICT, "This
  page has changed. Please reload it." An expression sent with an app is refused; with no app (operation admins, the
  Console's preview) it comes with the call. One that fails, or answers anything but a list of texts, is an error:
  through an app without the reason, which can quote the expression and goes to the log. Entries are cut down before
  they are searched: no `system_*` keys or accepted warnings, people and referenced records by name only, files with
  their details. **Any object with an `id` a hook left in an attribute is taken for a record**, so its fields are never
  sent. A record the caller may not read, and an app's own, are "Record access denied". A query: it leaves no entry.
  Tests: `test/activityHistory.test.ts`.
- **`page.activities`** `{ operationId?, appId?, items: ({ recordId } | { typeId } | {})[] }`
  → `ActivityOption[][]` (`{ id, name }`, one list per item, in the order
  asked) — which actions each item offers the caller (built 2026-10-11,
  [ACTIONS_OFFERED_BY_SERVER](../../../docs/archive/ACTIONS_OFFERED_BY_SERVER.md)).
  `page` is the group for what the server prepares for a page, apart from
  `pages`, which holds page definitions; the Console workbench asks it too.
  The caller's user is resolved as for every operation call (entry gate,
  roles), and the rule is the engine's `offeredActivities`: a **record**
  offers every non-GET action whose `show_condition` is strictly `true` with
  that record as `context.record` (a CREATE's included); a **record type**
  offers its CREATEs, evaluated with no record, as their run gate sees them;
  an **empty `{}`** (step 5) offers the app's own activities on its list,
  with the app's record as `context.record` (none with no app).
  A record the caller may not read, a missing one and an unknown type all
  answer an empty list — the read check of the `activities.run` anchor
  (`DatabaseStore.findRecord`, which answers null instead of throwing). A
  record type has no read check, as a CREATE's run has none. The browser no
  longer receives the conditions (*What the client is given*). With an `appId`
  that fails check 1 or 2, every item answers empty (2026-10-18). Tests:
  `test/pageActivities.test.ts`.
- **`files.presignUpload`** `{ solutionId?, operationId?, appId?, attributeKey, name, mime, size, hash?,
  photo metadata? }` → `{ id, storageKey, uploadUrl, thumbKey?, thumbUploadUrl? }`
  (`id` — the attachment's uuid, since 2026-12-21; the row records the name,
  a photo's thumbnail key, the caller's user id as `added_by` and the
  operation — FILES_AND_AUTOMATION_ENTRIES Part 2)
  / **`files.presignGet`** `{ solutionId?, operationId?, appId?, key }` → `{ url }` — the blob upload/read
  door (ATTRIBUTE_TYPES_FILES_SCALARS §6). Since 2026-10-18 both name the
  operation — whose entry gate they pass, and which must run the solution
  named — and, from the Runtime, the app, which gets checks 1 and 2; before,
  they checked nothing but the blob store. Uploads never pass through the
  server: the browser PUTs straight to R2 with the returned URL. `presignUpload` is the
  cost chokepoint (§7), enforced BEFORE any bytes move: the attribute must be
  an **upload** type (`isUploadType` — photo/file; it was "has a descriptor"
  until `geopoint` became a descriptor bag that is not a file, 2026-09-22), the
  platform per-file
  ceiling (20 MB), the attribute's `max_size_mb`, the `file` `accept` filter
  (photos are **JPEG, PNG or WebP** only — HEIC and every other type refused
  with "'<label>' takes JPEG, PNG or WebP photos only", so every stored photo
  is one the resizer can read; any `image/*` until 2026-12-14, PDF_SERVICE
  §4.1), and the environment storage fuse (`attachments` SUM(size) vs
  8 GB). It inserts the `pending` attachment and, for photos, a second
  presigned PUT for the thumbnail. `max_count` is enforced at submit
  (`validateSubmission`). Both procedures answer a clean error when
  FLUXUS_R2_* is unset. **`presignGet` signs only a key of this operation**
  (since 2026-12-21, FILES_AND_AUTOMATION_ENTRIES 3.6): the `storage_key` or
  `thumb_key` of an `attachments` row whose `operation_id` is the one named;
  any other key is NOT_FOUND "File not found".
- **Files held by id** (FILES_AND_AUTOMATION_ENTRIES Part 3, 2026-12-21;
  `src/files.ts`). Stored form `{ id }`; handed-out form = the row's details
  plus `id` (today's descriptor). *Coming in:* `activities.run` and
  `activities.query` replace every object carrying an `id` inside a declared
  photo/file attribute (composite cells nested or flat included) with the
  row's details, looked up in the run's operation in one query, before
  `validateSubmission` and before any script ("File not found" otherwise).
  **An attribute that takes no file refuses one** (`refuseMisplacedFiles`,
  2026-12-29): a file of the operation sent anywhere else in the payload —
  whatever its form or depth — is "'<key>' does not take a file", for everyone.
  Every file written is committed wherever it sits, so one there would skip a
  file attribute's checks. A hook's own values are not checked: they are the
  author's.
  *Written:* `DatabaseStore` record create/update and `appendHistoryEntry`
  write every file — handed out (`id` + `storage_key`) or already `{ id }`
  alone, as a hook may write it — as `{ id }`, its id required to name a row of
  the operation ("File not found", however many are missing; a refusal that
  fails the write, not a database fault of the store); only the database write is reduced
  — the store's held copy keeps the details. *Going out:* every `{ id }` (an
  object holding nothing else) naming a row of the operation gets its details
  — in the store's reads (`holdAll`: `findRecord`, `getRecordTypeData`,
  `getRecordsByField`, `queryRecords`), `records.list` rows, and `records.get`
  (record, its history, each reference's fields and history), one `attachments` query
  per read; an `{ id }` naming nothing goes out as it is. Those are the only
  paths record data leaves by (app records, `apps.get`'s history, hold no
  files). Existing data is converted once by `scripts/files-by-id.ts`.
  *A run a hook started* (`addActivity`, Part 4): the values the hook passes go
  through the same lookup — `DatabaseStore.fillSubmittedFiles`, which the engine
  calls (it has no `attachments`).
- **`records.list`** `{ operationId?, typeId, fieldKey?, value? }` /
  **`records.get`** `{ operationId?, appId?, recordId }` — **refused when it
  names an app** (2026-12-28, [PAGE_RECORD_DATA](../../../docs/PAGE_RECORD_DATA.md)
  §2: "A whole record is not sent through an app — a page reads what a GET
  returns"), so it is the workbench's read only, by an operation admin under
  the no-app rule — the platform data channel (RecordInstance
  shape). records.* is infrastructure, not the app API: app-level reads are
  GET activities. *`records.partition` — the whole operation in one round
  trip, what the Console loaded at connect and after every activity run — was
  removed 2026-11-09 (CONSOLE_RECORD_FETCHING): nothing fetches a whole
  operation.*
  **`records.list`** (CONSOLE_RECORD_FETCHING §2) is the Console workbench's:
  one type's rows **without their history** (`activityHistory: []` — the record
  view fetches by id for that), answered as **`{ rows, labels }`**. Each label
  (`{ id, typeRef, field, label }`) is what a row's reference column shows:
  for each `fk_ref` field naming a target type and a `fk_display_field`, the
  referenced record's display value, from one query over every referenced id
  — none for a missing target, one of another type than the field names, or an
  operation's app. `fieldKey` + `value` narrow to the rows whose custom field
  `fieldKey` equals `value` as text (the related records panel); `fieldKey`
  must be an `fk_ref` field of the type, else BAD_REQUEST. Tests:
  `test/recordsList.test.ts`.
  **`records.get` also sends `references`** (2026-10-12): the records the one
  asked for points at, following its reference fields two levels deep
  (`REFERENCE_DEPTH`), readable ones only, a reference to a missing record
  skipped — so the workbench's record view can follow a reference and name
  what it holds. Pages used them too until 2026-12-28 (PAGE_RECORD_DATA: a
  page now reads what a GET returns). A referenced record the caller may not
  read is named in **`withheld`** (and not followed further), so the browser
  can say "Record access denied" where it would have shown it — under the
  no-app rule only an operation's app is withheld, as admins read every type.
  Tests:
  `test/recordReferences.test.ts`.
  **And `people`** (2027-01-01): a name for each author id in its activity history, a visitor by their email.
  **RBAC stage 1**: all three apply the record-type read filter (below) — a
  deny answers "Record access denied" on `get` (FORBIDDEN, since 2026-10-12;
  not-found before, reversed by the user — BLUEPRINT *Access*), a missing record
  not-found. *Since 2026-10-18 the read filter applies to a call through an
  app; a call with no app — `list` is always one — is an operation admin's,
  who reads every type (the no-app rule, below).* **An
  operation's apps never appear** (2026-10-18), whatever the read filter says
  (with sign-in off it lets everything through): `get` of an app's id answers
  "Record access denied", and `list` leaves them out — see "An
  operation's apps" below.
- **`model.get`** `{ solutionId? }` — the **design
  plane's** door: the whole model, hooks and access rules included, because
  authoring them is the job. Since 2026-08-09 it requires **sol admin** like
  the model writes — reading a model and writing it are the same privilege in a one-grade
  world (see "What the client is given" below). *Widened 2026-10-18:* an admin
  of one of the solution's operations may `get` it too — operation admins use
  the Console's workbench on their records, which runs on this model
  (APPS_AND_INSTANCES §2.6); `put` stays sol admin. The Phase 4 shift:
  the SDM config is a stored artifact and "config-save-time validation" is
  literal. `put` rejects on structural danglers (MemoryAdapter resolution),
  any error-severity `validateModel` finding, or (2026-07-26) a record-type
  id that stored records still reference — the config must survive the data it
  already governs: mutation is activity-only, so orphaned `typeRef`s would be
  unreachable forever. Config is solution-plane and owns no records, and since
  2026-08-05 nothing else puts records in an operation either (see "Nothing is
  prepopulated" below). Since M10 the artifact may
  carry a top-level **`default_menu`** (*gone 2026-10-18: apps Part 2 step 3
  dropped its table, and an imported model's `default_menu` is now dropped
  rather than validated and stored; the rest of this paragraph is how it
  stood*) (§5 amended — the solution's default
  runtime navigation, inherited by operations unless overridden): the engine
  stays menu-blind, so `put` validates it here — §5 shape, published-page +
  declared-role references (roles read from the **incoming** config via
  `validateOperationMenu`'s `rolesFrom` param), one nesting level — and, since
  2026-08-20, **every item must open a page or be a group**. A label with
  neither is a dead entry: it renders, clicking it does nothing, and its mere
  presence hides the Pages list the Runtime app falls back to when an operation
  has no menu — which is how three such items in the demo operation made its
  published pages unreachable. A group is any item carrying an `items` key,
  **empty included**: the Console makes a group first and fills it by dragging
  items in, and an empty one never renders (`visibleMenu` drops a group with no
  visible child). The Console's two save paths used to prune empty `items[]`
  into a bare label, which this rule then refused — they stopped.
  Since 2026-08-08 `put` is the **import** path, not the editing path: the
  Console saves one entity at a time through the eleven per-entity mutations
  (`model.putAttribute` … `model.deleteRole`), which run this same
  validation under a per-solution lock. See "Model storage: the SDM config as
  tables".
- **`model.getForOperation`** `{ operationId? }` → `ClientSolutionModel` — the
  **runtime plane's** door (BUILT 2026-08-09): the model trimmed to what this
  caller may see. Keyed on the operation, not the solution, because what
  survives is decided by the caller's roles *in that operation*; entry
  (`requireOpUser`) is checked before anything is trimmed.
  `FluxusClient.connect` uses this; `connectSolution` (Console) uses
  `model.get`. See "What the client is given" below. Since step 5 it also
  carries the **app's own activities** of the apps the caller may run: each
  such app's list, holding only those (`projectModel`'s `appLists`).
- **`pages.list` / `pages.put` / `pages.delete`** `{ solutionId?, path, def }`
  (backend stage 3, 2026-07-16) — page definitions on the config pipeline.
  Defs are **opaque jsonb**: `PageDef` and `validatePage` live in the page
  builder, and the server never depends on a peer host, so unlike the model writes
  there is no save-time validation here. `put` is an unconditional upsert, and
  the only caller is the Console: pages are authored artifacts, and no repo file
  installs one (the "deploying pages = deploying files" posture and the demo
  page file both went on 2026-08-05). `list` `{ solutionId? }` returns the
  drafts (the `pages` rows) and is **sol admin only** (2026-10-18): it is the
  design plane, and the Console reads a refusal as "this caller cannot design
  here" and hides the design tools. **Its published mode went 2026-11-01**
  (M3 added it for the Runtime): nothing called it once the Runtime took its
  pages from `apps.user`, and its operation check never tied the operation to
  the solution named — any operation's admin could read any solution's
  published pages.
- **`pages.publish`** `{ solutionId?, path, readme }` → `{ version }` /
  **`pages.versions`** `{ solutionId?, path }` / **`pages.getVersion`**
  `{ solutionId?, path, version }` → `{ def }` / **`pages.rollback`**
  `{ solutionId?, path, version }` → `{ version }` (M3, sol-user `write`).
  **All four are sol admin** — `pages.versions` and `pages.getVersion` were
  open until 2026-11-03 (the Part 3 cold test found any caller could read a
  version's example definition and default roles), and `model.versions` with
  them.
  Publish snapshots the current draft at `max(version)+1` with required
  release notes; `page_versions` is **append-only, immutable** — rollback
  republishes an older version's def as a new version (draft untouched),
  never a delete/edit. Diffing is a non-goal. **`pages.publishedPaths`**
  `{ solutionId? }` lists every published path unfiltered — what an app in an
  operation's apps list can be made from, so sol admins **and the admins of
  the solution's operations** may call it (2026-10-18).
  **`pages.appDefaults`** `{ solutionId?, path }` → `{ definition, roleIds }`
  (2026-11-03, APPS_AND_INSTANCES §3.1, §3.3), gated the same: a new app's
  starting values from the page's latest published version — its example
  definition (`PageDef.exampleDefinition`, or `null`) and its default roles
  the solution still declares (or `[]`); a path never published is not found.
  **Publish refuses an example that is not JSON** (`PageExampleError`); blank
  is none. Rollback carries neither forward — only the list.
  **`withoutAuthoring`** (`apps.ts`) is what a published page goes through on its way to a browser: it takes out the
  example definition, the default roles and, since 2027-01-01, every slot's `serverProps`, whose expressions name roles
  and conditions.
  **Page access (M4) — reversed 2026-10-18**: published `pages.list` used to
  filter to versions the caller could open (`def.access.open`, `pageOpenable`).
  Who may run an app is now set on it in the operation's apps list (§2.2), and
  the Runtime receives only its apps' pages through `apps.user`.

**Partition keys** (CONSOLE_RUNTIME_SPEC §1–2): the opaque `scope` split into
a **solution** (design artifact: SDM config + pages + role defs) and an
**operation** (runtime unit: record partition + users + runtime config, linked
to exactly one solution via `solution_id NOT NULL`). Config/pages key on
`solution_id`; records/`rpt_*` key on `operation_id`. A runtime call resolves
operation → solution to read the config while its data stays operation-
partitioned. The demo bundle keeps one id (`demo/sdm`) as **both** its solution
and its operation, so the rekey (migration `0003_operations_tier`) is a
data-preserving column rename plus a backfill of the single implicit
solution/operation. Single implicit org for MVP (column present, no org UI).

## An operation's apps (APPS_AND_INSTANCES Part 2 — step 2 building, 2026-10-18)

An operation uses the solution's apps through its **apps list**. Each app in it
is made from one published page, with its own name, who may run it, and its
**definition** (what it needs set for this operation, as JSON). One page may be
added more than once — a water scheduler and a sewer scheduler.

- **Rows in `records`**, of the platform's type `rt_sys_apps` (`@fluxus/engine`
  `APPS_RECORD_TYPE`), id issued by the platform (UUIDv7, `newRecordId`).
  Record fields, snake_case like every record field: `page_id` (the page's
  path, which is its id), `label`, `role_ids` (text holding a list) and
  `definition` (text holding JSON). No solution defines the type; the
  engine's definition of it (`page_id`, `label`, `definition`) is added only to
  the model checked at save (step 5), and it is never sent to the browser.
- **Kept out of every general read, by type id** — `records.list` leaves
  them out (and labels none) and `records.get` refuses one; a run, a GET or
  `scripts.query` whose record is an app is refused ("Record access denied");
  `page.activities` answers an app with nothing; `records.get`'s references
  withhold one; the stray-record-type check at model save
  (`validateModelGraph`) ignores them. Scripts cannot name the type: it is in no
  model. The ids `rt_sys_apps`, `wf_sys_apps`, `sys_console_edit` and
  `sys_migration` are reserved — `validateModel` refuses a record type,
  workflow or activity using one.
- **`apps.list`** `{ operationId }` → `{ apps: { id, pageId, label, roleIds,
  definition, status }[] }`, in the order added, without history. **`apps.get`**
  `{ operationId, appId }` → one app with its `activityHistory`, for the
  Console's dialog (history grows with every change, so the list does not carry
  it). **`apps.put`** `{ operationId, id?, pageId, label, roleIds, definition }`
  → `{ id }`: no `id` adds an app; an expired app is refused. **`apps.expire`**
  `{ operationId, appId }` → `{ ok }` (2026-11-03, §3.2). All four are **op
  admin** (sign-in off: open); an app of another operation is not found.
- **Checked at save** (`putApp`): the page is a published page of the
  solution; every role exists in it or is the built-in **Public user**
  (`sys_role_public`, PUBLIC_ACCESS §6); the name is not blank; the
  definition is JSON (blank is `{}`).
- **A public app** (2026-12-28, PUBLIC_ACCESS Part 1): an app carrying Public
  user carries no other role, and every CREATE activity on its page's list
  captures the attribute `access_email`. Publishing (or rolling back) a page
  checks the same for every active public app made from it, in every
  operation of the solution (`publicAccess.ts`). Public user is never granted
  to a person (`putUserRoles` refuses it), is never declared by a solution and
  is never on a record type's `access.read` (both refused at model save);
  `userRoles.roles` does not list it. `pages.appDefaults` keeps it among a
  page's default roles. A signed-in user never holds it, so `menuFor` already
  leaves public apps out of menus. Visitors: *Visitors* under *Auth*, below.
- **Written directly, never through activities** — setting up an app is not
  working data (BLUEPRINT rule 1's one exception) — **and every change leaves a
  history entry** on the app: `sys_console_edit` / "Changed in the Console", the
  caller's id as `author`, the changed fields' new values in
  `capturedAttributes`. A change that changes nothing writes nothing. The entry
  goes through `appendHistoryEntry` (`databaseStore.ts`), the same one-statement
  append an activity run uses, so it lands in `activity_history` and
  `rpt_activities` / `rpt_attributes` like any other.
- **Nothing is removed: an app is expired** (2026-11-03, APPS_AND_INSTANCES
  §3.2). `expireApp` writes `status: 'expired'` on the app's record (absent is
  active; nothing was migrated) and the Console's history entry with
  `status: expired` captured. Final: expiring again, and `apps.put` on it, are
  refused. The record and its history stay; `apps.list` keeps it. In the
  Runtime it is not set up: `apps.user` leaves it out (and so its menu items),
  check 1 refuses a call naming it with "This app has expired"
  (`AppExpiredError`, a not-found), `page.activities` answers empty for it,
  `model.getForOperation` sends no list of its, and saving a menu that
  points at it is refused, naming it. Scripts never see `status`.
- **`apps.list` also answers the operation's app menu** (`menu`), for the
  Console's menu editor; the menu is saved with `operations.putMenu`.

**The app menu** (§2.5) lives on the operation, in its `menu` column (its own
since migration 0024, 2026-11-03; it was `operations.config.menu`): leaves
`{ id, appId }`, groups `{ id, label, items }` of leaves, one level deep, no
roles. A menu written in the old shape (labels, pages, roles) reads as empty
(`readMenu`) until the step 2 script rebuilds it.

**`apps.user`** `{ operationId }` → `{ apps, pages, menu }` —
what the Runtime receives at sign-in (§2.7), open to the operation's users:
`apps`, those the caller may run (checks 1–2), each `{ id, label, pageId,
definition }`; `pages`, their pages' latest published definitions, without the example
definition and default roles (§3.1, §3.3 — authoring only); `menu`, the
leaves whose app they may run and the groups that keep one, in the stored order
(`menuFor`). Until step 6 it also answered `appIdByPageId` — each page's only
app in the operation, for the old way of opening a page by its path; removed
with that way (2026-10-18).

**Checks on a call that names its app** (§2.3), `checkCallApp` in the router:

1. the app is in the call's operation's apps list, not expired, and its page
   has a published version — otherwise "This app is not set up for this
   operation", or "This app has expired" (not found);
2. the caller holds one of the app's roles (with sign-in off, open) — otherwise
   "You may not run '<name>'" (forbidden);
5. the caller may read every record the call sends — its record, as before, and
   (runs) the records its reference fields send back.

They apply to `activities.run`, `activities.query`, `page.activities` (failing
1 or 2 answers every item empty), `records.get`, and `files.*`.

**An app's list, and checks 3, 4 and 6** (step 3, built 2026-10-18). An app
offers and runs only what its page's list holds: the workflow its latest
published version names (`PageDef.workflowId`), read by `appListOf`. A page
with no list, one naming no workflow, or one a record type points to, offers
nothing. Each item may carry a condition.

3. **The activity is on the app's list** — otherwise "'<id>' is not on the list
   of '<name>'". `page.activities` offers only listed activities.
4. **The call matches the model.** A run names the record type it is about,
   `typeId` (required through an app; checked when given otherwise): a type
   whose workflow lists the activity — otherwise "'<id>' is not in <type>'s
   workflow" — and, for a run on a record, the record's **stored** type
   ("The record is a <stored>, not a <named>"). An activity in no record type's
   workflow is the **app's own** (step 5, below).
6. **Both conditions pass**: the activity's own and the item's, evaluated by the
   engine's gate with the real user (`runActivity`'s `condition`,
   `offeredActivities`' `conditions`). **With no app** (an operation admin, the
   workbench) the item's is the one in the record type's workflow (2026-12-29,
   `typeConditions` in `router.ts`): the record's type, or for a CREATE the type
   it makes. A GET takes the record's type's when that type lists it, else the
   one type that does; listed by several and sent no such record, its own
   condition decides alone. Through an app only the list's condition applies,
   never the record type's workflow's too. `activities.activityValues` follows
   the same rule.

**GETs, checks 3, 4 and 6** (step 4, built 2026-10-18). Through an app,
`activities.query` answers a GET only when:

3. **it is on the app's list, or a listed activity's form calls it** — a
   datasource of one of its attributes (composite cells included), or a named
   function such a datasource reaches, by the literal ids in `invoke('…')`
   (`AppList.formGets`, from the engine's `formGetIds`; a computed id there is
   refused at model save). Otherwise "'<id>' is not on the list of '<name>'".
   The GET behind a dropdown counts this way without being added;
4. **it is in some record type's workflow.** It names no type: the record it
   sends is only where its entry lands, so a GET shared by several types, sent
   with no record, passes. One in none is the app's own (below);
6. **both conditions pass**: its own and the item's, by the engine's gate
   (`runQuery`'s `condition`). The item's applies whenever the GET is on the
   list — the server cannot tell a form's call from the page's.

A call with no app is untouched: an operation admin runs any GET but the
app's own.

**The app's own activities** (step 5, built 2026-10-18, §2.2–§2.4). An
activity on an app's list that no record type's workflow lists — a log-only
activity or a GET, as model save allows — **runs only through its app,
naming no `typeId` and no `recordId`**; otherwise "'<id>' is an activity of
'<name>' itself — it names no record type and no record, and runs on the
app", and with no app "… runs only through its app". **The server runs it on
the app's record**: a run's history entry lands there (two apps from one page
keep separate histories), and its hook changes other records; an app's own
**GET leaves no entry** (`runQuery`'s `log: false`). `page.activities` offers
them for an empty `{}`. **Every script of a call through an app sees it as
`context.app`** — `pageId`, `label` and `definition` parsed from its JSON
(`appScope`; `host.useApp`, once checks 1–2 pass) — in conditions, hooks and
GETs, whatever the activity. **No run changes an app**: an app's record is
never a call's record (above), an app's own activity cannot be a CREATE,
UPDATE or DELETE, and a script may not update or delete one (refused at save
and at run time, engine SPEC).

**At model save** (`validateModelGraph`), the workflows pages name — on their
drafts and latest published versions, `pageLists` — are passed to
`validateModel` as `appLists`, whose rules apply to those only (engine SPEC).
**A page's list is protected**: a save that removes a workflow a page names —
`model.deleteWorkflow`, or an import or rollback without it — is refused,
naming the page (`editModel` reads the workflows before the write). **At
publish** (`publishPage`), a page naming a list must name a workflow that
exists and that no record type points to (`PageListError`); a page naming a
**record GET** (`record.recordGetActivityId`, PAGE_RECORD_DATA §3, 2026-12-28)
must name a GET on that list — a page with no list may name none — and in the page's record type's workflow — else it
is an app's own GET, refused a record — taking no required parameters (`checkRecordGet`,
same error); and a page that **starts an activity as it opens**
(`openingActivityId`, BOOKING §8.6) must name one on that list, in no record
type's workflow, not a GET, with no attributes (`checkOpeningActivity`). **A page rollback**
to a version from before lists carries the current list forward.

**The no-app rule** (§2.3, ruled 2026-10-17): a call that names no app is
refused unless the caller is an **admin of that operation** ("This call names
no app, so it is for admins of operation '<id>' only"), who then reads every
record in it, whatever their roles — and nothing in operations they are not
admins of. A closed list: `activities.run`, `activities.query`,
`activities.activityValues`, `page.activities`, `records.get`, `records.list`,
`scripts.query`, `files.*` and `messages.forRecord` — the Console's
workbench, DSL Editor and page preview. They follow the record type's workflow
and the activity's own condition only. A solution admin who wants to work on an
operation's records must also be its admin. Open to the operation's users,
app or none: `operations.get`, `model.getForOperation`, `me`, `apps.user` and
`perf.*`; draft `pages.list` is solution admins only. With sign-in off, open.
`callAccess` / `requireNoAppCaller` in the router.

**The step 2 script** (`scripts/apps-step2.ts`, one-off, §2.8) gives every
operation an app for each published page of its solution — named from its old
effective menu, roles from the page's old `access.open`, definition `{}`, first
history entry `sys_migration` — and rebuilds its menu to point at them. It
prints first; `--apply` writes, one transaction per operation (`putApp` takes
the entry's activity and the caller's transaction); an operation that has apps
is skipped. Run by the user after the deploy. Tested in `test/appsStep2.test.ts`.

**The step 6 script** (`scripts/apps-step6.ts`, one-off, §2.8) rewrites every
literal link between pages to open an app by its id, read from the linking
app's definition. Each page something links to gets one key, its name in
camelCase plus `LinkId` (`pages/shift-report` → `shiftReportLinkId`). An
`OpenPage` button or action column becomes `OpenApp`, its `target` the key, and
`services.page.open('<page>', record)` in a callback becomes
`services.app.open(context.app.definition.<key>, { recordId: record })` — found
with the DSL's lexer, so a string or comment that spells the call is left
alone, and rewritten in place. In each operation, every app made from a page
that links gets, under each key its page uses, the id of the operation's only
app made from the page linked to; none or several, a computed link, or a key
already set to something else is listed for a person to settle. It prints
first; `--apply` writes the definitions (`putApp`, a `sys_migration` entry
each), then a new published version of each page made from the latest
published one, and the rewritten draft. A second run finds nothing to rewrite.
Run by the user between the deploy that has `OpenApp` and the one that removes
the old way — **run on dev 2026-10-18**, after a dry run: 18 links in 11 pages,
11 definitions, nothing unresolved; a second run finds nothing. The step 6
cold test found it left `OpenPage` in pages' component lists
(`componentDependencies`, the page editor's palette — read by nothing else), so
the script now swaps it for `OpenApp` there too; a page whose only change is
its list changes in its draft alone, since only the page editor reads it and
it reads the draft. Tested in `test/appsStep6.test.ts`.

Tests: `test/apps.test.ts`, `test/menu.test.ts`, `test/rbac.test.ts` ("calls
with no app"); tests about what a role may read or do go through an app
(`test/appFor.ts`).

## Auth (RBAC phase 1, built 2026-07-19 — roles stubbed)

Design authority: root docs/archive/RBAC_COMPACT.md (compressed from RBAC_DESIGN.md
rev 6 §0). What the server implements:

- **Transport**: `Authorization: Bearer <JWT>` on every tRPC call — never
  cookies; headless callers identical. Tokens are Neon Auth (Managed Better
  Auth) session JWTs: EdDSA, ~15-min expiry, verified against the cached JWKS
  at `${NEON_AUTH_URL}/.well-known/jwks.json` with issuer = the URL's origin
  (`jose` `createRemoteJWKSet` owns caching/rotation).
- **Placement**: per-request in `createApp`'s tRPC `createContext`
  (`src/app.ts`): parse header → verify → `context.user`
  `{ id, name, email, roles }`. One code path under Node/Lambda/Vercel (all
  pass headers through untouched). `/health` stays open.
- **Env-driven posture**: `NEON_AUTH_URL` (or `NEON_AUTH_BASE_URL`) unset ⇒
  `context.user` is the engine's demo stub and everything is open — dev/tests
  unchanged. Set ⇒ a valid session is **required**: an invalid token is
  UNAUTHORIZED for the whole call. **A missing token** (2026-12-28,
  PUBLIC_ACCESS Part 2) passes `createContext` with no user and
  `anonymous: true`; a middleware on every procedure (`visitorGate`,
  `trpc.ts`) refuses it with UNAUTHORIZED before any work unless the
  procedure is in **`VISITOR_CALLS`** — the one list of visitor-callable
  procedures: `publicAccess.open` / `.sendCode` / `.openPage`, `signIn.sendCode`,
  `activities.run`, `activities.query`, `activities.activityValues`,
  `page.activities`, `page.activityHistory`, `files.presignGet`, `files.presignUpload`. Such a
  call never becomes the demo user (`resolveUser` refuses it).
- **An account whose email is not proven is refused** (2026-12-29,
  docs/CODE_SIGN_IN.md §4): `authenticate` reads the token's `emailVerified`;
  anything but `true`, or no claim, is UNAUTHORIZED, "Set your password first,
  to confirm your email address". Every grant is keyed on the email, so holding
  an account must mean holding its address. `createAuth(env, keys)` takes the
  keys for tests.
- **The server makes the accounts** (`users/account.ts`). Open sign-up is
  turned off at the provider, so nobody makes their own. `signIn.sendCode`
  (below), called by the sign-in screens, first inserts the account — their name, no password, unproven — when the email
  is in `users` (invited or active, any org) or is a platform admin's and has
  none. It answers `{ ok: true }` for every email. Made on asking rather than on
  adding, so every way of adding someone, and everyone added before, is
  covered in one place. Sign-in off → nothing; the provider's table missing →
  it fails.
- **The server emails the sign-in codes** (2026-12-30, docs/SIGN_IN_EMAILS.md;
  `users/signInCode.ts`). `signIn.sendCode` `{ email, type: 'sign-in' |
  'password', operationId? }` answers, then for someone with an account writes
  a code into the provider's own table (`neon_auth.verification`), asks the
  provider whether it accepts it, and sends our email, kept in `messages` with
  the code blanked. The provider still checks the code and signs the person in.
  When it does not accept ours, or our email is not taken, ours is removed and
  the provider sends its own. An unused code under 30 seconds old stands. The
  operation is named, and is on the row, only for its own users; otherwise the
  email is from "Fluxus" and `messages.operation_id` is empty (migration 0035).
- **Server failures are never quoted** (2026-12-29, `src/db/errors.ts`). A
  failed statement's text is the whole statement with its parameters, and an
  error's text travels — into a hook's failure, an entry, the answer. So
  `safeFailure` replaces it where it enters: the store (`DatabaseStore.run`,
  `queryRecords`), the hook services (`withSafeFailures`), `rethrow` for a
  router's own queries, tRPC's `errorFormatter` for what no procedure
  translated, and the performance log. The caller gets "The server could not
  complete this — try again" (INTERNAL_SERVER_ERROR), or "That already exists"
  for a duplicate (CONFLICT); the server's log gets the cause and the
  statement, without its parameters. Covered: Drizzle's and drivers' errors,
  Node's own (`code`), and bugs (TypeError and the like). A message written
  for the caller passes unchanged. Tests: `test/serverFailures.test.ts`.
- **Visitors** (PUBLIC_ACCESS §7, `visitors.ts`): a visitor-callable call
  naming a **public app** is a visitor's, signed in or not — `resolveVisitor`
  answers the app, the operation, the tab's session row and `context.user`
  (`visitor` / no email before the code; the confirmed email as id and email
  after; roles Public user only). It skips `resolveUser` and `callAccess`;
  their own roles are never used. Naming no app, or an app that is not
  public, a call with no token is refused. The session token rides in
  **`x-fluxus-access`** and is checked against `public_access.session_hash`
  (SHA-256) for that operation and app, unexpired. What a visitor reaches:
  `activities.query` — a GET marked `reads_all_records` with no session, any
  other GET only anchored on the session's record **and in that record's
  type's workflow**; `activityValues` — the
  session's record; `page.activities` — empty with no record, the session's
  record's actions (its list's, no CREATE), a record item with no session is
  "Your session has ended — confirm your email again" (UNAUTHORIZED);
  `page.activityHistory` — the session's record;
  `files.presignGet` — any file of the operation by key, no session.
  **`activities.run`** (Part 3) needs the session: a CREATE only while the
  session has no record yet, with `access_email` on the form;
  saved, the session gains the record **in the run's transaction**
  (conditional, so two creates cannot both win — a second is "This session
  has made its record already"); anything else only on the session's record.
  **`access_email`, whatever the activity and wherever it is sent** (a
  composite's cell included), is the session's email or blank — "The email
  must be the one the code was sent to" (2026-12-29; until then a create's
  only, and a hook may make its holder a user). **What is saved, and what
  hooks see, is the session's email**, not the text typed
  (`withConfirmedEmail`, 2026-12-29): a space or a capital in it made the same
  person look like another.
  Its files (`checkVisitorFiles`): only the visitor's own uploads (`added_by`)
  or files already on the session's record — read in either form, `{ id }` or
  with details — else "File not found"; each own
  upload's **real size** read from storage (`BlobStore.sizeOf`) — missing,
  over 20 MB or the field's `max_size_mb`, or not the declared size → refused,
  a pending one's object (`BlobStore.remove`) and row deleted.
  **`files.presignUpload`** (Part 3) needs the session; `added_by` = the email.
- **`publicAccess.sendCode`** (Part 3) — a form `{ appId, activityId,
  attributes, waived?, captchaToken }` or a magic link `{ key, captchaToken }`. The
  CAPTCHA first (`ctx.captcha`, else Turnstile from
  `FLUXUS_TURNSTILE_SECRET_KEY`; none → refused). A form: the activity is a
  CREATE on the app's list with `access_email`; its attributes are validated
  except file fields (composite cells included), waived ones by their
  reason; the email lower-cased. An operation user (`isOpUser`,
  op admins included) gets the "not available" email and no row; anyone
  else a new row (code hash = SHA-256 of `<row id>:<code>`, 6 digits, 10
  minutes) and the code email; rows with no record whose code — or, once
  used, session — expired over a day ago are deleted first. A key: the row by key hash — none
  (its record deleted) → NOT_FOUND "This is no longer available"; expired, or
  its app not openable → no email; an operation user gets "not available", anyone else a fresh code in the row.
  Always `{ publicAccessId }` — made up when nothing was found or made.
- **`publicAccess.openPage`** (Part 3) `{ publicAccessId, code, key? }`: the
  try is counted **before** the code is compared (2026-12-29), in one UPDATE
  that finds the row only while the code is unexpired and under 5 tries — so a
  code is compared 5 times at most, however many arrive at once; the fifth
  wrong one clears it. A right one is used by a second UPDATE, conditional on
  the code still being there (two sends: one wins), which starts the session
  (32 random bytes, base64url; its hash stored; 2 hours). Anything else is
  "That code is not right, or it has expired". A right code whose email is now
  an operation user → FORBIDDEN "You are now a user of …", no session. With a
  key, the row must be the key's and its app openable (checked before the code
  is used); the key is renewed for 30 days and the answer adds `opened`
  (what `publicAccess.open` answers). Answers `{ accessToken, recordId }`.
- **The magic link** (2026-12-29, PUBLIC_ACCESS Part 4): a visitor's create
  that saves puts on its `public_access` row, in the run's transaction, the
  record id, a key's hash (32 random bytes, base64url) and its expiry, 30
  days (`newMagicLinkKey`). After the commit `sendMagicLinkEmail` sends
  `<FLUXUS_RUNTIME_URL>/?access=<key>` to the session's email; a failure there
  is logged, never answered. `FLUXUS_RUNTIME_URL` (`ctx.runtimeUrl`) unset or
  not starting http(s):// → `sendCode`, and a visitor's create, are refused
  first (`requireRuntimeUrl`), for every email alike: the "Please sign in
  instead" email holds the operation's code sign-in address.
- **`becameUser`** (CODE_SIGN_IN §5): `activities.run` adds the visitor's email
  to its answer when the activity made them a user — read in its transaction
  from their own `public_access` row, whose session `services.users.add` has
  ended.
- **Platform emails** (`sendPlatformEmail`, `services/messages.ts`): code
  and "not available" are `messages` rows written `ready`, `entry_id` empty,
  `record_id` empty (a magic link's code too), the stored body with the code
  blanked (`••••••`); the real body is passed to `sendReadyMessage`. The
  magic link email the same, its link blanked, `record_id` the record. With
  no email sender set up, the server's log shows the stored body, blanked.
- **One address check** (2026-12-29): `emailAddress` (`users/types.ts`, zod's
  `.email()`), for every address taken — the user calls, a visitor's
  `access_email`, `services.users.add`. `x<ann@example.com>` is not one.
  `messages.record_id` / `entry_id` nullable since migration 0034;
  `MessageRow.entryId` and `OperationMessageRow.recordId` may be null.
- **`publicAccess.open`** `{ appId }` (`routers/publicAccess.ts`): a public
  app found by its id alone (`records_apps_id`), with its operation, org /
  solution / operation names, the app, its published page (authoring parts
  dropped) and the **trimmed model** (`projectPublicAppModel`, §4 B: its
  list's activities and the GETs its forms call; their record types'
  workflows trimmed to those; its list for the app's own; those record types
  and the page record's type with only the fields used; reachable
  functions). One answer, NOT_FOUND "This app is not available", for an app
  not public, missing, expired or with no published page.
- **Roles-resolver seam** (`RolesResolver`, two lookups, both **live**):
  `runtimeRoles(user, operation) → roleIds` (`createDbRolesResolver` reads
  `user_roles`) → `context.user.roles`, resolved per call before the
  engine exists (gates read it). `isSolAdmin(email, solution)` (M5) reads
  `sol_admins` — **strict**: you build a solution only if you are appointed to
  it, and only while active in the solution's own organisation (2026-12-31), so
  suspension there ends it at once. One grade, so one boolean (2026-08-04); the `read`/`write` split bought
  nothing once appointment moved onto the admin tiers. Keyed on **email**, so a
  caller with no email can never match. Checked by
  the per-entity model writes, `pages.*` and `publish` via `requireSolAdmin`;
  `solutions.update|delete`, operations, users and roles left this check when the
  admin tiers landed. `requireSolAdmin` is a **no-op when auth is unconfigured**
  (env stub open, §7).
- **Record-type read enforcement** (RBAC stage 1, RBAC_COMPACT): active
  whenever auth is **configured** (`ctx.authConfigured`); only the env stub
  reads open. **A solution that declares no `access.roles` reads nothing**
  (`computeReadable` returns the empty set — strict, 2026-10-11, reversing the
  adoption posture; `pageOpenable` likewise opens no page). It is **default deny** — a type is readable only if its
  `access.read` lists a role the caller holds. Applied by `records.*`, by
  the `activities.run` anchor check (unreadable anchor ⇒ "Record access denied", *before*
  the run gate), by `page.activities` (an unreadable record offers nothing,
  2026-10-11), and since 2026-08-09 by `projectModel` — one answer
  (`computeReadable`, `src/projection.ts`) governing both halves of a snapshot,
  the data and the model. Activity `run` itself is the engine's existing
  availability gate reading `context.user.roles`.
- **Author**: `runActivity` stamps the verified user id on each new history
  entry (`entry.author`, engine-side); the projection copies it to
  `rpt_activities.author` (`'demo'` for pre-auth entries and the stub).

## Data layers (v1: one Postgres, both hats)

- `orgs` — `(id)` PK: the tenant (M13 `name`, M14 profile). `operations.org_id`
  / `user_roles.org_id` have carried an org key since M1 with nowhere to
  read a row from; this is that row. `owner_email` (the root of authority, and the org's contact address — a
  separate `contact_email` was dropped by migration 0018, having been born
  identical to it and read by nothing), `plan` (subscribed tier, default
  `'free'`), `status` (default `'active'`), `created_at` = the registration
  date. Migrations `0008_orgs` / `0009_org_profile` / `0018_org_owner_email`; one implicit
  `'default'` row, and **no signup path** — creating an org needs the auth tier
  to resolve user → org, which it does not do.
- `solutions` — `(id)` PK: the design artifact — `name`, plus provenance (M12):
  `origin` (`'authored'` default | `'installed'`, the packaging seam) and
  `origin_ref` (opaque catalogue lineage, null for authored). `operations`
  — `(id)` PK, `solution_id` FK NOT NULL, `org_id` (default `default`), `config`
  jsonb (the runtime menu **override**, §5 amended M10). The tier the rest key
  off (CONSOLE_RUNTIME_SPEC §2).
- `solutions.org_id` (2026-08-02, migration 0014) — which org's workspace a
  solution lives in; the last table to carry the org key. **Scoping, not
  identity**: two orgs installing the same solution have different `org_id` and
  the same package. The PK stays `id` alone — solution ids are **globally
  unique**, which is the right posture for a distributable package and means no
  foreign or composite key had to change.
- `user_roles` — `(org_id, operation_id, email)` PK, `role_ids` jsonb:
  the runtime-plane governance store (§2a). Renamed from `role_assignments` and
  rekeyed `user_id` → `email` 2026-08-02 (migration 0015) — the last table on
  the auth provider's id. Not a membership layer: an attribute of being an op
  user. The rekey fixed two things: roles could not be granted before first
  sign-in, and `removeOpUser` (which clears by email) was clearing nothing.
- **The user tables (rewritten 2026-08-04, migration 0016)** — one population,
  then grants, with **no `level` column anywhere**. Every grant table is keyed
  `(target, person)`: the row *is* the appointment.

  | Table | PK | Question |
  |---|---|---|
  | `users` | `(org_id, email)` | Who is this person? Plus `name`, `auth_user_id`, `status` (`invited`/`active`/`suspended`/`expired`), `invited_at`, `expired_at`. |
  | `org_admins` | `(org_id, email)` | Who administers the organisation? |
  | `sol_admins` | `(email, solution_id)` | Who builds this solution? One grade. |
  | `op_users` | `(org_id, operation_id, email)` | Who may enter this operation? |
  | `op_admins` | `(org_id, operation_id, email)` | Who administers it? |

  `orgs.owner_email` holds the root of authority. `sol_admins` carries no
  `org_id`, unlike its siblings: solution ids are globally unique, so the org is
  derivable through `solutions`.

  Migration 0016 preserved data by **promotion**: `org_users.level='admin'` →
  an `org_admins` row, `op_users.level='admin'` → an `op_admins` row (the
  `op_users` row dropped, since an admin row implies entry), `sol_users`
  `write` → `sol_admins`, `read` **dropped**. Orphan grants — rows naming
  somebody not in the pool — are deleted, so the invite-then-appoint order is
  enforced rather than assumed.

  Lifecycle lives on the `users` row alone, so suspension bites every tier at
  once rather than being re-implemented in each.

  **Email is the key, not the auth id** — an**Email is the key, not the auth id** — an
  invited user has no auth id until first sign-in, so both tables key on email
  and `createContext` binds `auth_user_id` (and flips `invited` → `active`) on
  the first authenticated request. The bind statement carries
  `auth_user_id IS NULL`, so it is self-disarming: an indexed no-op after the
  first request, and an email that was never invited matches nothing — showing
  up authenticated does not make you an org user. There is **no signup**, at the
  sign-in provider either since 2026-12-29 (*Auth*); entry is
  invite-only — by an administrator, or by a hook calling `services.users.add`
  (PUBLIC_ACCESS Part 6), which may bring in someone from a public form —
  pending a company user-directory integration long term.
- `public_access` (migration 0033, PUBLIC_ACCESS §5) — one row per visitor
  access: `operation_id`, `app_id`, `email`, code hash / expiry / tries,
  `record_id` (FK `(operation_id, record_id)` → `records`, on delete cascade),
  `key_hash` and `session_hash` (unique), their expiries, `created_at`. Only
  hashes are stored. Part 2 reads sessions; Part 3 writes rows; Part 4 the key.
- `records` — `(operation_id, id)` PK, `custom_fields` + `activity_history` JSONB
  (partial index `records_apps_id` on `id` where `type_ref = 'rt_sys_apps'`,
  migration 0032 — a public app found by its id alone, PUBLIC_ACCESS §6.4):
  the RecordInstance shape verbatim. SDM edits never touch physical schema.
  Every activity history entry carries an `id` (since 2026-12-21; migration
  0026 gave stored entries one — FILES_AND_AUTOMATION_ENTRIES Part 1).
- `pages` — `(solution_id, path)` PK, opaque `def` JSONB (backend stage 3): page
  definitions on the config pipeline, one row per page so the page builder
  saves a single page without touching the SDM config blob (the draft).
- `page_versions` — `(solution_id, path, version)` PK, `def` + `readme` +
  `published_by`/`published_at`: append-only published snapshots (M3). Runtime
  renders the latest per path; never edited or deleted.
- `rpt_activities` / `rpt_attributes` — the normalized projection (agreed
  2026-07-12): one activities row per run (author = the entry's user id;
  `demo` for pre-auth entries and the unconfigured stub); one attributes row
  per attribute, single text `value`; a waived
  attribute is the same row with `value` null + `waive_desc`; acknowledged
  gate warnings project as a `system_warnings` row; `system_log` arrives as
  an ordinary captured attribute. Plain-object entry values (composite
  attributes, nested attr → item → column) flatten to one row per leaf cell
  keyed by the dotted path (`prelim_activities.access_permission.ok`) — `'.'`
  is reserved in keys for this, so cell queries stay uniform on the single
  text `value` column (waived cells are dotted-key waive rows like any
  other). File/photo **descriptors** flatten the same way (one row per leaf:
  `before_photo.hash`); **multi** values (arrays) flatten with positional
  segments (`site_photos.0.hash`, `tags.0`) — the one projection extension in
  this build (ATTRIBUTE_TYPES_FILES_SCALARS §9), which also closed the same
  latent gap for multi-select lists. Rejected gates and un-acknowledged
  soft-stops leave no rows (no entry committed). Projection is synchronous,
  in the same statement as the entry append (`DatabaseStore.appendActivity`);
  the outbox/async upgrade replaces that body, not its callers. Rebuild-by-re-projection is possible by construction (the
  entries live on the records) but no rebuild tool exists yet.
- `attachments` — every stored file (ATTRIBUTE_TYPES_FILES_SCALARS §8): one row
  per uploaded object (`id` uuid, `storage_key`, `name`, `thumb_key`,
  `added_by`, `operation_id`, `size`, `mime`, `hash`, photo metadata,
  `status: pending → committed`, `created_at`; the uuid id and the four named
  columns since 2026-12-21, migration 0027; `name`, `added_by` and
  `operation_id` required since 0028, after FILES_AND_AUTOMATION_ENTRIES
  Part 3's conversion filled existing rows). Inserted `pending` at presign;
  the entry append flips the rows the entry's files name to `committed` in the
  same statement — by id, compared as text, limited to the operation (by
  `storage_key` until 2026-12-21). **Since 2026-12-21 it is where every file's
  details live** (FILES_AND_AUTOMATION_ENTRIES Part 3, `src/files.ts`): a stored
  file is `{ id }`; it is handed out with the row's details; it also serves the
  quota fuse (`SUM(size)`), duplicate/integrity queries (same `hash`, EXIF
  geo/time off), and deferred GC (stale `pending` rows). *Until then it was not
  the source of truth and nothing referenced its rows — pipeline values were
  by-value.*
- `messages` — every message a script sent, whatever its kind (EMAIL_SERVICE
  1.2, migrations 0029 `emails` + 0030 rename, 2026-12-24; one table for all kinds, SMS_SERVICE Part
  1): `id` uuid (what the entry's `system_messages` holds), `channel`
  (`email`; later `sms`), `operation_id` (empty for a sign-in email about no
  operation), `record_id` (the record the activity was on — an app's own
  activity: the app's record), `entry_id`, `to_address`, `reply_to`,
  `subject` (null only for a kind without one), `body`, `attachment_ids` (jsonb, in order), `status`, `attempts`,
  `error`, `provider_message_id`, `created_at`, `sent_at`, `outcome_at`; indexed by
  `(operation_id, created_at)`, `record_id`, `provider_message_id`. The id is
  a UUIDv7 made by the server and `created_at` the clock at the insert
  (`clock_timestamp()`, not the transaction's `now()`); both routes sort by
  `created_at`, then id, so one activity's messages keep the order sent. No foreign key
  to records: an email outlives its record. Written **inside the activity's
  transaction** — nothing has left the platform yet — `pending`, or `failed`
  ("No address to send to") for a blank address. The entry append turns the
  ids in the entry's `system_messages` from `pending` to `ready` in the same
  statement as the attachments' flip (`messages_flip`). Only `ready` rows are
  sent; then `sent` or `failed`. `delivered`, `bounced`, `complained` arrive
  with SES reports (`POST /ses/events`, Part 2, below). Kept until the
  retention tool exists.

**Solution history** (M9, ruled 2026-07-26): the database is the source of
truth for a solution, so its change record lives beside it — `page_versions`
for pages (M3) and `sdm_model_versions` for the model. Both append-only with
required release notes; rollback republishes rather than deleting. One
difference: `rollbackModel` also restores the older config **as the draft**,
because the config draft is what every host evaluates against, whereas a page
draft is the builder's working copy. Nothing installs a config or a page: a
migrated database is empty and stays empty until someone authors into it.

DDL is drizzle-kit migrations (`migrations/`). `npm run db:generate` can write
one from `schema.ts`, but in practice every migration since 0006 is
**hand-written** — the prose header explaining why a change is being made is
worth more than the generator's output, and the snapshots under `migrations/meta`
(which only the generator reads) stopped at 0005 accordingly. A hand-written
migration needs its `.sql` file and an entry in `meta/_journal.json`; the
runtime migrator reads only those two. `createDb()` applies outstanding migrations
idempotently at connect on both drivers (unless `applyMigrations: false` —
the Vercel entry, where the bundle ships without migrations/ on disk), and
`npm run db:migrate` runs the same step explicitly against `DATABASE_URL` —
the required pre-deploy step for schema changes. **0024 (2026-11-03, the
"config" → "model" rename, APPS_AND_INSTANCES §3.4)** renames
`sdm_config_versions` to `sdm_model_versions` (its `config` column to `model`)
and moves the operation's menu to `operations.menu`: once it has applied, an
older server, Console or Runtime breaks, so migrate and deploy them together.
Driver selection
is the connection string: `DATABASE_URL` set → node-postgres (Neon/RDS/local),
unset → PGlite (dev/tests, no Postgres install needed); `packages/server/.env`
supplies it for local dev (loaded by the dev server and scripts, never by the
deployed entries — `api/index.ts` and `lambda.ts` read the real environment).
The node-postgres pool handles idle-client `'error'` events (logged, client
discarded and replaced on next query) — Neon reaps idle connections
server-side, and an unhandled error event would crash the process.

## What the client is given (**BUILT 2026-08-09**)

Design authority: root [docs/archive/CLIENT_TRUST_BOUNDARY.md](../../../docs/archive/CLIENT_TRUST_BOUNDARY.md) §2,
step 1 of its sequencing. The finding it closes: **the data was filtered, the
model was not.** `model.get` returned the entire `SolutionModel` to anyone —
so a runtime user who could read one record type still received every other
type's definition, every activity, **every hook body**, and the `access.read`
rules that excluded them.

The fix is not one endpoint filtering harder — a sol admin authoring in the
Console genuinely needs the whole model — it is **two separate procedures for
two audiences**:

| | Audience | Gate | Returns |
|---|---|---|---|
| `model.get` `{ solutionId }` | design plane (Console) | **sol admin**, or op admin of one of its operations (2026-10-18) | `SolutionModel`, whole |
| `model.getForOperation` `{ operationId }` | runtime plane | op user, then the role trim | `ClientSolutionModel` |

**One pure function.** `projectModel(config, { roles, enforced, appLists })` in
`src/projection.ts` is the only thing that turns one into the other — one place
to audit, one place to test (`test/projection.test.ts`).

It trims **in memory**, over the model `getSolutionModel` already assembled,
rather than pushing the cuts down as `WHERE` clauses. That is a deliberate first
cut: assembly is one round trip either way, and a pure function is testable
without a database. Pushing the row cuts into SQL is a later optimisation, not a
redesign.

**It builds its output by naming each field that goes in.** Removing fields
instead (`delete config.hooks`) leaks every field added to the model later,
until somebody remembers; naming what goes in makes new fields invisible until
somebody deliberately exposes them. This is the rule the whole module rests on.

| | Ships | Stripped |
|---|---|---|
| attributes | `key`, `label`, `description`, `type`, display config, `max_count`, `validation` + `validation_message`, `show_condition`, `required`, `can_waive` | the presign gate (`max_size_mb`); attributes no surviving form reaches, and pool orphans |
| record types | `id`, `name`, `description`, `workflow_ref`, custom field key + label + type + FK wiring | `access.read`; storage constraints (`required`/`unique`/`immutable`/`indexed`/`default`); **unreadable types entirely** |
| activities (the pool) | `id`, `name`, `description`, `record_map`, form definition (its questions' `show_condition` included) | **`before_hook` and `after_hook` entirely**; the activity's own `show_condition` (2026-10-11 — `page.activities` answers which actions are offered, so the browser has no use for it; a function only those conditions call stops shipping); any activity no surviving workflow lists (one listed by two is sent once) |
| workflows | `id`, `name`, `description`, and their ordered `{ activity_ref }` list; the list of each app the caller may run (`appLists`, step 5), holding only that app's own activities — what no record type's workflow lists | workflows serving no surviving record type, nor a list of an app the caller may run; a list with none of its app's own |
| functions | those reachable from a shipped expression, transitively | the rest — including every hook-only helper |
| roles | — | **the whole `access` block**; the client gets its own roles from `me` |
| `default_menu` | — | **not sent** since 2026-10-18: the Runtime's menu comes from `apps.user` |

**Hooks are the prize**: business logic and every effect never leave the server.
**Validation expressions are deliberately kept** — the client needs them for
inline validation, they are not secret (the user discovers the rule by hitting
it anyway), and the server revalidates regardless.

`default_menu` used to ship because the runtime could not render its
navigation without it; since 2026-10-18 the Runtime's menu is the operation's
app menu, built for each caller by `apps.user`, and it stays on the server.

**The type system enforces it.** `ClientSolutionModel` is declared first in
`@fluxus/engine` and `SolutionModel` **extends** it, so client-side code typed
against the narrow grade cannot compile a reference to `before_hook`: the trim
is structurally unreachable, not merely filtered at runtime. `FluxusClient` is
generic in its grade — see the client SPEC.

**Consequences to know about**, both from the `model.get` tightening:

- An org admin who is not a sol admin of a solution can no longer open its model
  in the Console. `connectSolution` surfaces the refusal rather than opening a
  blank editor. (Since 2026-10-18 an op admin of one of its operations can.)
- The operation-menu screen's "inherited default" read (`getSolutionModel`)
  goes through `model.get`, so an op admin who does not build the solution sees
  an empty inherited menu. Its call already catches and degrades.

**Still to come** (§2, blocked on §7): the second cut, **by page** — the larger
payload win — lands as another option on this same function.

## Model storage: the SDM config as tables (**BUILT 2026-08-08**, steps 1–2; the derived snapshot dropped 2026-08-09)

Until 2026-08-08 one jsonb blob per solution (`sdm_configs.config`) held
attributes, record types, workflows, functions and `access.roles`. The mismatch
that forced the change: the **consistency unit is the whole graph** (a workflow
references attributes, so validation is always global) while the **change unit
is one entity** (an author edits one attribute) — and a blob makes the *write*
unit the whole graph too. `model.put` is therefore last-write-wins across the
entire model: two sol admins editing two different record types have no logical
conflict, yet one silently loses their work. There is also no per-entity
authorship and no "what uses attribute X", the prerequisite for any safe
rename or delete.

**The rule that governs the change**: the one-pipeline invariant governs
*solutions* — records, activities, hooks, history — not the Console. The
Console is a conceded custom app that already owns tables (`users`,
`*_admins`, `pages`, …), so design-plane authoring storage is not a second
pipeline and the invariant does not block this.

**Direction: the tables are truth; the assembled config is derived.**
Considered and rejected: keeping the blob and adding an etag/version to
`model.put`. That protects against loss but still forces every author to
serialise on the whole model.

### The six tables

One per collection, `sdm_` prefixed like the two model tables that already
exist. Every row is keyed by solution and carries the entity exactly as the
config spells it.

| Table | PK | Holds |
|---|---|---|
| `sdm_attributes` | `(solution_id, key)` | the attribute pool |
| `sdm_activities` | `(solution_id, id)` | `activities[]` — the activity pool (since 2026-10-10, migration 0022) |
| `sdm_record_types` | `(solution_id, id)` | `recordTypes[]` |
| `sdm_workflows` | `(solution_id, id)` | `workflows[]` — each an ordered list of `{ activity_ref }` |
| `sdm_functions` | `(solution_id, id)` | `functions[]` |
| `sdm_roles` | `(solution_id, id)` | `access.roles[]` |
| `sdm_templates` | `(solution_id, id)` | `templates[]` — document templates (**since 2026-12-16**, migration 0025; see *Document templates* below) |
| ~~`sdm_menus`~~ | `(solution_id)` | `default_menu` — **dropped 2026-10-18** (0023) |

**`sdm_menus` was the odd one, until migration 0023 dropped it** with the
solution's default menu (APPS_AND_INSTANCES Part 2 step 3: each operation sets
up its own apps and app menu, and the step 2 script had built them from it).
An imported or rolled-back model that carries a `default_menu` has it dropped
(`poolShaped`); published versions keep theirs as history. What follows is the
design as it stood: keyed by solution alone, because the
solution's default runtime menu (§5, M10) is the config's only non-collection
field. It is a table rather than a column on `sdm_configs` so that **nothing in
`sdm_configs` is truth**: the snapshot row stays purely derived, and therefore
droppable and rebuildable at any time. Its `def` holds the menu array whole —
menu items are not independently authored entities, and one person edits a menu
at a time.

Common columns: `solution_id` text NOT NULL (FK → `solutions.id`), the PK's
second column where there is one (`key` for attributes — the config's own
spelling for that entity's identity — `id` for record types, workflows,
functions and roles; `sdm_menus` has none), `def` jsonb NOT NULL, and
`created_at`/`created_by`, `updated_at`/`updated_by`. The `*_by` columns hold
**email**, the users-model key, and are **nullable**: null means the row
predates per-entity authorship (the backfill), never a fake author.

`def` is the entity verbatim, *including* its own key/id — assembly is then
`rows.map(r => r.def)` with no reconstruction step, and the duplicated
identifier is the price of an assembler that cannot be wrong. `def` is the
established name for exactly this (`pages.def`, `page_versions.def`).

One promoted column: **`sdm_record_types.workflow_ref`** text NOT NULL, FK
`(solution_id, workflow_ref)` → `sdm_workflows(solution_id, id)`. It is the
one reference the split can hand to Postgres. Named `workflow_ref` to match
the config field, not `workflow_id`, because it *is* that field lifted out.

~~**Activities stay inside their workflow** (ruled 2026-08-08).~~ **Reversed
2026-10-04, built 2026-10-10** (docs/archive/APPS_AND_INSTANCES.md Part 1). The ruling
took the workflow as the change unit and kept activities nested in its def. It
was reversed because **one activity is now shared by several workflows**, so it
cannot live inside any one of them: activities are stored once per solution in
`sdm_activities` (the *activity pool*), and a workflow's def holds an ordered
list of `{ "activity_ref": "<id>" }` — an object rather than a bare id, so
settings per workflow can be added later without a reshape. The ruling's "a
migration with no API change" did not hold: `model.putActivity` /
`deleteActivity` are new.

**Migration 0022** moved them: for each workflow, its nested activities ordered
by `sort_order` then position (missing `sort_order` last), each into the pool
without `sort_order`, the workflow left with references in that order. The same
id in two workflows becomes one pool activity when the definitions match
(ignoring `sort_order`) and **fails the migration, naming the id**, when they do
not. Applied to the dev database 2026-10-10 (111 activities, two solutions, no
conflicts). Code and migration must ship together: old code cannot read the
new shape, and new code cannot read the old.

**Published versions keep the old shape** — `sdm_model_versions` is immutable.
`toActivityPool` (engine) states the migration's rules again in TypeScript, and
every path that accepts a whole model runs it: `rollbackModel` (and, later,
installing a solution package). A rollback stores the **converted** model as its new version,
so the newest version always matches the live tables; an old snapshot that
defines one activity id two ways cannot be converted, and the rollback is
refused naming the id. One test fixture runs through both the SQL and the
converter (`test/activityPool.test.ts`).

### Document templates (PDF_SERVICE §1, built 2026-12-16)

The seventh table, `sdm_templates`, shaped like `sdm_functions`; `def` is a
`TemplateDef` — `id` (`tpl_…`), `name`, optional `description`, `body` (HTML
and CSS with Handlebars placeholders). It differs from the other collections
in one way: **`getSolutionModel` leaves templates out** unless asked
(`{ templates: true }`) — the model is loaded for every request and only
`services.pdf.render` needs a template, which it reads alone (`getTemplate`).
So `model.get` does not carry them; the Console reads them with
`model.listTemplates` (sol admin) and writes them with `model.putTemplate` /
`deleteTemplate`.

Every model write re-reads the graph **with** templates, and
`validateModelGraph` checks each (`services/templates.ts` `checkTemplate`):
the id's prefix, a name, a body that parses and compiles with
`knownHelpersOnly` (helpers `format` and `photo` only), no partials or
decorators, and every `photo` call given a width written as a number from the
fixed list. Handlebars is a server dependency only — the engine goes to every
browser.

Publish and rollback carry templates: a version holds them, a rollback replaces
them, and **rolling back to a version saved before templates existed deletes
every template** (PDF_SERVICE §1.1, accepted).

### What does not change

- **`sdm_model_versions`** — untouched. Publish still assembles the graph into
  one immutable jsonb snapshot; that is already the right artifact for
  install / share / version.
- ~~**`sdm_configs`**~~ — **DROPPED 2026-08-09, migration 0020.** It survived
  the split for one day as a derived snapshot, on the premise that assembling
  the model cost six round trips and `model.get` should stay one. It costs
  **one**: `jsonb_agg` subqueries in a single SELECT, which `getSolutionModel`
  now issues `FROM solutions` so the same statement also answers "does this
  solution exist". With the premise gone the snapshot was a second copy of the
  truth buying nothing — and the copy every host actually read, so any drift
  would have run hosts on a model the tables disagreed with, invisibly. The
  lock moved to the `solutions` row (below). Reversibility was never at stake:
  a derived table is rebuildable by definition.
- **`model.get`** — unchanged by the split (it assembles the tables). Since
  2026-08-09 it is sol-admin gated and no longer the runtime plane's door — see
  "What the client is given" above.
- **`model.put`** (whole config) — **removed 2026-12-16**: nothing called it, and a
  model read without its templates and saved back through it deleted them all
  (PDF_SERVICE cold test). The host function `putModel` stays: it explodes a
  whole config into rows, replacing every collection, templates included (rows
  absent from the incoming config are deleted). `rollbackModel` depends on it,
  and installing a solution package will too. A model in the shape before the
  activity pool is converted first (`toActivityPool`).

### Ordering

Rows carry no authored array order, so assembly is deterministic by key:
attributes by `key`, the other five by `id`. **The one authored order is a
workflow's list of activity references**, which lives inside its def; an
activity carries no `sort_order` since the pool (a shared activity has no single
position). Callers that sorted by `sort_order` take the list as given.

### The write path (BUILT 2026-08-08)

Thirteen per-entity mutations write the model: `model.putAttribute` /
`deleteAttribute`, `model.putActivity` / `deleteActivity` (the pool, since
2026-10-10), `model.putRecordType` / `deleteRecordType`,
`model.putWorkflow` / `deleteWorkflow`, `model.putFunction` /
`deleteFunction` and `model.putRole` / `deleteRole` (`model.putDefaultMenu`
went 2026-10-18, with the default menu's editor) — sol admin. Each runs one transaction:

1. `SELECT … FROM solutions WHERE id = $1 FOR UPDATE` — this **serialises
   validation per solution** while leaving writes per entity. Two admins editing
   different record types both keep their work; they queue for the length of one
   validation, they do not overwrite. A lock needs one row both writers reach
   for, not a row of its own: this was the `sdm_configs` row until 2026-08-09,
   and locking the solution to change its model says what was always meant.
   Writers of *different* solutions take different rows and never wait. It
   settles existence in the same statement, too — every entity row is FK'd to
   `solutions`, so a model without its solution is an orphan either way.
2. write the entity row (`created_by` on insert, `updated_by` on update).
3. re-read the graph (`getSolutionModel`, one round trip).
4. run the **existing** validation unchanged — MemoryAdapter resolution,
   error-severity `validateModel` findings, the stored-`typeRef` orphan check,
   and `default_menu` shape/reference validation. Global validation is not
   relaxed by the split; only the storage shape moves.
5. any error → rollback, so the entity write disappears with it.
6. success → commit. There is no snapshot to refresh.

A delete that would dangle (an attribute an activity still uses, a workflow a
record type still points at, a pool activity a workflow still lists) fails at
step 4 like any other invalid graph — the FK catches the record-type case
earlier and more cheaply. For a pool activity the refusal names **every**
workflow still listing it, checked before the adapter (which would stop at the
first).

**The activity pool's save rules** (engine `validateModel`, APPS_AND_INSTANCES
§1.4) run here too: pool ids unique; every `activity_ref` resolves and none is
listed twice in one workflow; **a CREATE reached through two record types is
refused** (the engine takes the type a CREATE makes from the one type whose
workflow lists it); a shared activity's scripts are checked once per record
type that reaches it, a problem every type has reported once and the rest
naming the type they fail on; `invoke` of an activity no workflow lists is
refused. **Save order matters** for the per-entity writes, since each validates
the whole graph: new pool activities before the workflows that list them,
workflows that drop one before its deletion, and when a CREATE moves between
workflows the one losing it before the one gaining it — the Console orders its
saves that way.

**Finding an activity to run** (`findActivity`, `activities.run` /
`activities.query`) looks only at activities some workflow lists; one in the
pool alone is "Activity not found". **The record-type check (built 2026-10-18,
APPS_AND_INSTANCES §1.5 / Part 2 step 1):** `activities.run` refuses an UPDATE,
DELETE or log-only run whose activity is not in its record's type's workflow —
"'act_x' is not in rt_y's workflow, so it cannot run on this record" — after the
read check and before anything is validated or written. A shared activity runs
on any type that lists it. CREATE (no record) and GET (a question, not an act on
its record) are not checked. The Console's DSL Editor runs through the same call,
so it is held to the same rule. Measured on the dev database before building:
no past run of an existing activity, and no page action, would have been
refused.

Details settled in the build:

- **A put addresses the entity by the identity its own `def` carries** — the
  wire input is `{ solutionId, def }`, and `def` is opaque. A def with no `key`/`id` is rejected before
  anything is locked: assembly never reconstructs an identity, so a def without
  one has nowhere to live. A delete names it explicitly, in the collection's own
  spelling: `deleteAttribute({ key })`, the other four `({ id })`.
- **A put replaces or appends**; a **delete is idempotent** — an id already gone
  is a delete that already happened, matching `deletePage`.
- **Authoring into a solution with no model works from the first entity**, with
  no whole-config save first: there is no row to create, and an unwritten model
  simply assembles to the empty one.
- **`default_menu` validation moved into the host** (`validateDefaultMenu`) so
  both doors run one implementation, and it runs on **every** entity write, not
  just menu writes — that is what makes deleting a role a menu item still names
  fail.
- A **rename is not one call**: it is `put` of the new identity plus `delete` of
  the old, and the delete fails while anything still references the old one.
  That is the same answer the whole-config door gave (a renamed attribute its
  activities still name is a dangling ref either way), arrived at one step
  earlier.

### Migration (BUILT: `0019_model_entity_tables`)

One migration creates the six tables and backfills by exploding each existing
`sdm_configs.config` with `jsonb_array_elements`, leaving `config` in place as
the snapshot (dropped a day later by 0020). `*_by` columns land null for backfilled rows — null means the row
predates per-entity authorship, never a fake author. Like the backfills in 0003
and 0016 it only SELECTs from rows that already exist, so on a fresh database it
inserts nothing.

Two things the backfill settles by doing: **authored array order is lost**
(accepted above — nothing reads it), and **workflows are inserted before record
types**, because `workflow_ref` is a real FK. Verified against a database
migrated to 0018 and seeded with a blob config; the suite itself cannot cover it,
since a test database is migrated from empty and has nothing to backfill.

One behaviour the FKs add beyond the storage move: **a model cannot exist
without its solution.** Every entity row references `solutions.id`, so
every model write on an unknown solution is refused —
asked explicitly up front, so it reads as "no such solution" rather than as a
constraint violation. Two older tests stored configs for solutions they never
created and were fixed to create them.

### Build order (ruled 2026-08-08): the API moves before the storage

**Step 1 — the per-entity procedures, over today's blob. BUILT 2026-08-08.**
The concurrency fix does not need the tables. Each procedure runs the
transaction described above with one substitution at steps 2–3: instead of
writing a row and assembling, it splices the single entity into the parsed
`sdm_configs.config` under the same `FOR UPDATE` lock. Validation, the lock, the
signatures and the Console's call sites are all final. Two admins editing
different record types both keep their work from this step onwards — which is
the point of the whole exercise.

What landed, and where the seam is: `modelCollections` in `src/host.ts` names
the five collections, each with the identity field its entities carry and a
`read`/`write` pair over a config. `putModelEntity` / `deleteModelEntity`
share one `editModel` transaction (lock → splice → validate →
write back); the procedures are thin gate-plus-call. **The `write` half of each
collection and the splice inside `editModel` are the only throwaway parts** —
step 2 replaces them with a table write plus assembly, and touches nothing else.
Step 1 keeps authored array order (a put replaces in place); step 2 drops it, as
*Ordering* above says.

**Step 3 — drop the snapshot. BUILT 2026-08-09** (migration
`0020_drop_sdm_configs`). Prompted by the user asking why a second copy of the
model was being kept at all. It was: the read-cost premise behind it was wrong,
assembly is one round trip. `getSolutionModel` became a single `jsonb_agg`
SELECT, the write lock moved to the `solutions` row, `publishModel` snapshots
the assembled model, and `ModelCollection.write` died with the JS assembler
that used it. "Nothing to publish" now means an **empty model** rather than a
missing row — the same condition stated against the truth. A solution with
nothing authored yet reads as the empty model instead of throwing, which removed
a special case the client had been carrying.

**Step 2 — the tables underneath. BUILT 2026-08-08** (migration
`0019_model_entity_tables`). Each procedure's body swapped blob-splicing for
row-write-plus-assemble. No API change, no app change — the Console was not
touched, which is the whole return on doing the API first. What the swap
actually moved: each collection gained `list`/`put`/`remove`/`removeExcept` over
its table, `editModel` became lock → write rows → `assembleConfig` → validate →
refresh snapshot, and `putModel` became the exploder described above.

Rejected: storage first, under an unchanged Console. It delivers nothing until
step 2, and it leaves the editor to change its storage *and* its API in one
later step. This order touches the Console once, early, and pays out
immediately.

**Per-entity authorship** arrived with the tables, as planned: `created_by` on
insert, `updated_by` on update, both the caller's email, both null for backfilled
rows. Covered by `test/modelentities.test.ts`, whose first case is the lost
update itself — two writers, two different entities, both saved.

### Deliberately deferred

- **Per-entity history** ("who changed this attribute in March") — the split
  gives last-writer columns only; real history needs a second append-only
  table. Not built: it has never existed, and `sdm_model_versions` still
  records every publish.
- **A usage edge table** — activity → attribute edges live inside `def`, so
  "what uses attribute X" is a jsonb containment query, not a join, and
  Postgres cannot enforce those refs. Accepted; a derived `sdm_attribute_usages`
  table can be added later as pure derivation.

## Services

The server registers the engine's shared `notify` (one definition since
2026-12-24 — script portability across hosts is the Phase 3 doctrine), `geo`,
`time`, `math`, and its own `pdf` and `files`. `notify.user` goes to a
`UserMessageSink` (`ctx.sink`, the process log by default); in-app
notifications are unchanged.

### `notify.email` — real email (EMAIL_SERVICE Part 1, built 2026-12-24)

`services.notify.email({ to, subject, body, replyTo?, attachments? })` in an
after hook, without `queue` (refused, with its own reason). The engine checks
the shape (engine SPEC); the server's sink (`serverNotifySink`,
`services/messages.ts`, built per request in `loadOperationHost`) then:

- **refuses**, failing the hook, a call with no activity in progress, an
  attachment that is not a row of this operation (ids compared as text), or
  attachments over **25 MB** together;
- **writes the `messages` row** (`channel` `email`) on the store's connection (the activity's
  transaction), calls the handle's `addMessage(id)` — so the id lands on the
  entry under `system_messages` — and, unless the address was blank, registers
  the send with `store.afterCommit`.

**The send** (`sendReadyMessage`), after the commit, one message after another
in the order sent (emails and text messages of one activity in one chain), the
promise handed to `ctx.waitUntil` when there is one (and tracked;
`settleMessageSends()` waits for them — tests): a row not `ready` is left
alone; **the row's `channel` picks the sender** (`email` → SES, `sms` → AWS
SMS, anything else → `failed`). For an email: no sender → `failed`, "Email is not configured", and the email to
the server log; each attachment read from storage (`BlobStore.read`, 25 MB
cap) — missing, not `committed` ("<name> was not saved"), or storage not
configured fails the email; the org's name from `orgs`; then the sender.
Accepted → `sent`, `sent_at`, `provider_message_id`, `attempts`; not → `failed`,
`error`, `attempts`. Nothing reaches the person who did the activity; a
failure the row cannot take goes to the server log.

**The sender** (`sesSender()`, the only code naming SES): SES v2 `SendEmail`,
`@aws-sdk/client-sesv2`, region and credentials from `FLUXUS_SES_*`, from
`"<org name>" <FLUXUS_EMAIL_FROM>` (`formatFrom`: quoted, RFC 2047-encoded
when not ASCII), the configuration set when `FLUXUS_SES_CONFIGURATION_SET` is
set. **Simple content** — it carries attachments, so no MIME library.
`maxAttempts: 3`, standard retry mode (throttling, network and server errors
retried; refusals not). `attempts` from `$metadata.attempts`, which the SDK
sets on every request error, network failures included; an error raised
before any request carries none and counts as 0. Not configured (key id,
secret, region or from address unset) → null.

**`messages.forRecord(operationId, recordId)`** (EMAIL_SERVICE Part 3, built
2026-12-24) — the record's messages, newest first, for the workbench's
Messages list: operation admins only (the no-app rule). Each row as
`MessageRow` (exported): `id`, `channel`, `entryId`, `to`, `replyTo`,
`subject`, `body`, `attachments` (with their details, as a file field's value
goes out — `fillStoredFiles`), `status`, `attempts`, `error`, `createdAt`,
`sentAt`, `outcomeAt`. Answers by `record_id`, so a deleted record's messages
still come back; an app's own activity's are on its app's record, which the
workbench does not open.

**`messages.list(operationId)`** (EMAIL_SERVICE Part 4, built 2026-12-24) —
every message of the operation, for the Console's Messages tab: operation
admins only (`requireNoAppCaller`, like `apps.*`). **Problems first** —
`failed`, `bounced`, `complained`, or `ready` for more than 15 minutes — then
newest, `LIMIT 200` (so every problem is among them). One statement: the
messages, left-joined to their records — `recordType` (null: deleted),
`appName` (the app record's `label`, for an app's own activity), `sentBy`
(the `activityName` of the entry in that record's history whose id the
message holds), `problem`. Each row an `OperationMessageRow` (exported),
attachments with their details.

**Wiring**: `loadOperationHost(…, extras)` takes `emailSender` (absent: SES
from the environment; null: none) and `waitUntil`; the router passes
`ctx.emailSender` and `ctx.waitUntil`. `ctx.waitUntil` is copied per request
from Hono's execution context in `createApp` (the getter throws when there is
none — then absent); `src/vercel.ts` passes `@vercel/functions`' `waitUntil`,
which reads Vercel's per-request context (set by its Node runtime too; a
no-op elsewhere). Model save and the check scripts register the module with a
sink whose `email` and `sms` throw — nothing runs at save.

**`POST /ses/events` — SES's reports** (EMAIL_SERVICE Part 2, built
2026-12-25). An `app.post` in `createApp`, outside tRPC: SNS posts plain HTTP
(Vercel routes every path to the function). In order:

- **`receiveSnsMessage(body, topicArn)`** (`services/sns.ts`, one function for
  any SNS topic — SMS reports will reuse it): the **signature** first, by
  AWS's `sns-validator` (certificate from an SNS host, signature version 1 or
  2); then the **topic** — only `FLUXUS_SES_TOPIC_ARN`; either failing →
  **403**. A `SubscriptionConfirmation` for that topic is confirmed by
  fetching its `SubscribeURL`; an `UnsubscribeConfirmation` acknowledged;
  both answer 200 with nothing more (a confirmation that cannot be fetched
  answers 500, so SNS retries it). A `Notification` answers its `Message`,
  parsed — or nothing (200, logged) when it is not JSON.
- **`applySesEvent(db, event)`** (`services/email.ts`): the email row
  (`channel` `email`) by `provider_message_id` = the event's `mail.messageId`;
  `eventType` (or `notificationType`) **Delivery** → `delivered`, **Bounce** →
  `bounced` with `error` `<type>/<subtype>: <diagnostic code>`, **Complaint**
  → `complained` with `error` `Complaint: <feedback type>`; `outcome_at`
  `now()`. **Forwards only**: `sent` → any; `delivered` → `bounced` or
  `complained`; those two final; a `failed` row never moves. A report that
  would go backwards, or any other event type (email known or not), changes
  nothing (200). **A Delivery, Bounce or Complaint with no row for its id →
  500**, so SNS retries — a report can beat the send's
  `sent` update.
- **No topic configured** → 503.
- **Tests** pass `createApp({ sesEvents: { topicArn, verify, confirm } })` to
  replace the signature check and the confirmation; the real check is tested
  refusing a certificate off an SNS host.

### `notify.sms` — text messages (SMS_SERVICE Part 2, built 2026-12-24)

`services.notify.sms({ to, body })` in an after hook, without `queue`. The
engine checks the shape and the number (engine SPEC); the server's sink
(`serverNotifySink`, `services/messages.ts`) then refuses a call with no
activity in progress, and otherwise **writes the `messages` row** (`channel`
`sms`) on the activity's transaction, exactly as for an email:
`subject`/`reply_to` null, `attachment_ids` empty, **`body` the text as sent —
`<org name>: <body>`** (the org's name read on the activity's connection; a
blank name adds nothing), `to_address` the `+614…` number. **A blank or wrong
number** is written `failed` — "No mobile number to send to", or "Not an
Australian mobile number: <as given>" with `to_address` as given — and never
sent; the activity goes on.

**The send**: no sender → `failed`, "SMS is not configured", and the message
to the server log; otherwise the sender with the row's number and body.
Accepted → `sent`, `sent_at`, `provider_message_id`, `attempts`; not →
`failed`, `error`, `attempts`.

**The sender** (`awsSmsSender()`, `services/sms.ts`, the only code naming AWS
SMS): `SendTextMessage`, `@aws-sdk/client-pinpoint-sms-voice-v2` (the SES
client's version), `MessageType` `TRANSACTIONAL`, `OriginationIdentity`
`FLUXUS_SMS_SENDER`, the configuration set when
`FLUXUS_SMS_CONFIGURATION_SET` is set; `maxAttempts: 3`, standard retry, the
attempts counted as for SES. Not configured (key id, secret, region or sender
unset) → null.

**Wiring**: `loadOperationHost`'s extras take `smsSender` (absent: AWS SMS
from the environment; null: none); the router passes `ctx.smsSender`.

### `pdf` — document templates to PDF (PDF_SERVICE §2, built 2026-12-16)

`services.pdf.render(template, data)`, server hosts only
(`services/pdf.ts`). **`effect`, and `neverQueued`** — called and waited for
in an after hook; `queue` is refused at save and at run. In order: read the
named template (through the store's connection, so inside the run's
transaction); fill it once with a `photo` helper that only notes the photos
and widths asked for; get a link to each size (`photoSizeLinks`); fill it for
real; send the HTML to the converter; return a **PDF value** (`PdfValue`,
DSL_SPEC §7a) that the script can only pass on to be saved.

- **Data**: values the hook selected. A whole record or a reference anywhere
  in it is refused, naming where. A missing photo prints blank; a file that
  is not a photo fails.
- **Helpers**: `format value "pattern" ["currency"]` — the engine's formatter,
  dates in the operation's time zone; `photo descriptor width`.
- **The converter** (`services/docraptor.ts`, the only file that names
  DocRaptor): `FLUXUS_DOCRAPTOR_API_KEY`, test documents unless
  `VERCEL_ENV=production`, `ignore_resource_errors: false` so a photo that
  does not download fails the document, 75 s before giving up (DocRaptor's own
  limit is 60). Its refusal text is passed on.
- **Fails** — so the hook fails, in the engine's words ("<Activity> could not
  be completed: … Nothing was changed."): unknown template; converter or file
  store not configured (the file store only when the template prints photos);
  any photo that cannot be made; DocRaptor refusing or timing out.
- **Wiring**: `loadOperationHost` takes `{ blob, pdfConverter }` — the router
  passes `ctx.blob` and `ctx.pdfConverter` (absent: DocRaptor from the
  environment; tests pass a stub). The save check registers the module for
  its manifest only.

### `users` — a hook adds a person to the operation (PUBLIC_ACCESS Part 6, built 2026-12-29)

`services.users.add({ email, name?, roleIds })`, server hosts only
(`services/users.ts`). **`effect`, `neverQueued`, `takesRun`**, its keys
checked at save. On the activity's transaction: `inviteUser` into the
operation's org (a name already held is kept), `addOpUser`, `putUserRoles` —
the roles named **added to any held here, none taken** (2026-12-30; it replaced
them, so a member of staff who became a customer lost their staff role). The hook fails on: a bad
email; `roleIds` not a list of text; Public user; a role the solution does not
declare; a person suspended or expired in the org. Which roles is the
author's: no guard, a deliberate exception to the admin tiers.

- The entry holds `system_users` — `{ <email>: [role ids] }`
  (`RunHandle.addUser`).
- The person's visitor sessions in the operation end (`session_expires_at` =
  now, the hash kept); a call needing the session then answers FORBIDDEN "You
  are now a user of …" (`Visitor.nowUserOf`, `requireSession`). A create that
  makes its own visitor a user puts no key on the row and sends no magic link.
- **`services.users.signInLink()`** (CODE_SIGN_IN §6): the operation's code
  sign-in address, `<FLUXUS_RUNTIME_URL>/?operation=<id>&sign-in=code`, for the
  email a hook sends. `effect` and `neverQueued` though it changes nothing, so
  that a model save refuses it in a form's conditions, which the browser runs.
  It fails with `FLUXUS_RUNTIME_URL` unset; `loadOperationHost` is given it
  with the request's other parts (`hostExtras`, `trpc.ts`).
- **`services.users.withRole(roleId)`** (BOOKING §8.7, 2026-12-31): the email
  addresses of the people who hold the role in the operation, in order, for a
  hook to write to; an empty list when nobody does. Left out: anyone suspended
  or expired, and a role held without entry, which grants nothing (an operation
  admin has entry). A role the solution does not declare, and Public user, fail
  the hook as in `add`. `effect` and `neverQueued`, for `signInLink`'s reason.
- The role row is written without the org, as `userRoles.put` writes it, so a
  person has one row (ROADMAP *Known defects*).

### `travel` — which addresses are near by car (BOOKING §8.3, built 2026-12-31)

`services.travel.within(address, addresses, minutes)`, server hosts only
(`services/travel.ts`): those of the addresses within so many minutes' drive of
the first, without traffic, as they were written. **`read`**, so a GET may use
it. A form's own expression may not, though a model save accepts it there: the
browser has no such service, and a form asks through a GET.

- A blank address, or one that cannot be found, is left out. **Null when the
  first cannot be found**, or is blank. When none is found, the first is asked
  about itself, to tell which it is.
- With nothing to compare it asks nothing and answers an empty list. A pair is
  asked about once in a request, and nothing is kept beyond it.
- **It never guesses.** With no key, a refusal, a pair left out of the answer, or
  no answer in 5 seconds, the script fails: "Travel times are not available just
  now. Please try again later." The reason goes to the server log, without
  addresses.
- **The provider** is `services/googleRoutes.ts`, the only file that names
  Google: Compute Route Matrix, `DRIVE`, `TRAFFIC_UNAWARE`, 49 addresses to a
  request beside the one asked from, `regionCode` `au`. Its key is
  `FLUXUS_GOOGLE_ROUTES_API_KEY` (DEPLOYMENT). `AppContext.driveTimes` replaces
  it, as tests do.
- **One wait in a request** (2027-01-02). Once the provider has not answered in 5
  seconds, `within`, `minutes` and `trips` do not ask it again in that request, and
  use what was already answered: a script may ask several times while it holds a
  record. A refusal does not count, as it takes no time.
- **Tried with Google 2026-12-31** (`scripts/try-travel.ts`): nonsense answers code
  5, read as "cannot be found" (3 too). An address it can only partly read is
  placed as near as it can, at worst in the middle of the state, and nothing in
  its answer says so.

**`services.travel.minutes(address, rows)`** (BOOKING §8.12, 2027-01-02): the
minutes' drive from an address to each row's. **`read`**, server only. Each row is
`{ id, address }` and each answer `{ id, minutes }`, to the nearest minute. It shares
`within`'s answers, so a pair already asked about costs nothing more. **It never fails
for want of an answer**: a row whose address is blank, cannot be found or has no road
to it is left out, and all of them are when the first address is blank or cannot be
found, or no answer comes. A row with no id fails.

**`services.travel.trips(visits)`** (docs/CALENDAR.md §5, built 2026-12-31): the
drives between visits, and from and to home, ready to draw. **`read`**, server
only. Each visit is `{ id, route, person, address, start, hours, home }`; those
with the same `route` (an inspector's id and the day, say) are driven in the
order they start, from the first one's `home` and back to it. Each drive is
`{ id, visit, person, start, end, minutes, km, from, to, allowed, fits }`, declared to the
save check as `rowKeys`.

- `id` is `<visit>-drive`, or `<visit>-home` for the drive back. A drive ends as
  its visit starts; the one home starts when they are all over. `allowed` is the minutes
  between the two visits, never below 0, and null on the first and last drive.
- When a drive is longer than that, `fits` is false and its `start` and `end` cover
  the time there is.
- **Never drawn shorter than 15 minutes**, so there is room to read it: a drive of 0 or
  5 minutes covers 15, and `minutes` still says 0 or 5 (the user, 2027-01-01: a job
  at the inspector's own address shows 0 minutes; it was left out before).
- `km` is to the nearest one. `from` and `to` are the drive's two addresses, for
  directions (2027-01-01). **A home is among them**, so the GET that hands them on
  decides who may see it.
- Left out: a drive to or from an address that is blank or cannot be found (a
  missing home among them), one with no road.
- **It does not fail for want of an answer**, unlike `within`: with no key, a
  refusal, or nothing in 5 seconds, that route's drives are left out and the
  reason logged, without addresses. **Null when no route had an answer**, and an
  empty list when there was one and no drive is known (2027-01-02; an empty list for
  both before, and a script deciding by it could not tell them apart). A
  script's own mistake (no id, route or start; hours not above 0) still fails.
- **The provider**: Compute Routes, one request per route, all side by side, 12
  stops to a request. With one address not found Google answers no drives at all
  and says which it was, so the rest are asked again in the runs left. An address
  of which it found only the state counts as not found. `AppContext.routeDrives`
  replaces it.

### `files` — the server saves a file it made (FILES_AND_AUTOMATION_ENTRIES Part 5, built 2026-12-23)

`services.files.save(file, attribute, name)`, server hosts only
(`services/files.ts`). **`effect`, `neverQueued`, `takesPdf`** (its only
holder). `file` is a file the script holds — today the PDF value from
`services.pdf.render`; `attribute` the key of an attribute of type `file`,
as text (a photo attribute is refused until the server makes thumbnails);
`name` the name people see, the type's extension (`.pdf`) added if it lacks
it, ignoring case.

- **Checks**, in order, each failing the hook naming what was wrong: a file
  value; a non-blank name; a `file` attribute; its `accept` list
  (the matcher shared with the presign, `files.ts` `matchesAccept`); the 20 MB
  platform limit and the attribute's `max_size_mb`; the 8 GB storage limit
  ("Storage limit reached"); storage configured.
- **Steps**: `makeStorageKey`; SHA-256; the attachment written `pending`
  (`added_by` `"automation"`, the run's `operation_id`) **on a connection of
  its own**, outside the run's transaction, so a failed run cannot take the row
  and leave a stored file nothing records — on Postgres the run still sees the
  row (read committed); the bytes written to storage; the file returned as
  handed out (`handedOutFile`). Passed to `addActivity`, the started run's
  entry holds it, which commits the row (3.5). On a field only, it stays
  `pending`.
- **PGlite** (one connection — `hasOneConnection(db)`, marked in `createDb`):
  every database call of the save — the storage sum (`usedStorageBytes`, now
  taking a transaction too) and the row — goes through the run's connection
  (`store.connection`), and a failed run takes the row with it. Accepted:
  neither tests nor local dev hold real files.
- **Wiring**: `loadOperationHost` registers it with the operation, the model
  and `extras.blob`; model save registers it for its manifest only, as do the
  check scripts (`check-model.ts`, `check-query-filters.ts`, which also gained
  the missing `pdf`).

## The operation's time zone (BUILT 2026-12-31, [OPERATION_TIME_ZONE](../../../docs/OPERATION_TIME_ZONE.md))

`operations.time_zone` holds an IANA name, `NOT NULL` with no default (migration
`0036`, which set the operations there were to `Australia/Melbourne`). It is set
at creation and nothing changes it yet. `loadOperationHost` reads it with the
operation and gives it to the engine, `services.time` and `services.pdf`; a
record query carries it from the evaluator. `publicAccess.open` sends it to a
visitor's page, as `operations.get` does to everyone else's. The save check has
no operation and runs in UTC.

## Blob storage (R2)

`src/services/blob.ts` is the only module that touches the S3 client — the
provider never leaks past it. One **private** bucket per environment (mirrors
the Neon dev/prod split); all access is short-TTL presigned URLs, no public
URLs. Keys are `<yyyy>/<mm>/<uuid>/<sanitised-name>`, thumbnails
`…/<uuid>/thumb.jpg`. Env vars: `FLUXUS_R2_ACCOUNT_ID`,
`FLUXUS_R2_ACCESS_KEY_ID`, `FLUXUS_R2_SECRET_ACCESS_KEY`, `FLUXUS_R2_BUCKET`
(per environment; see docs/DEPLOYMENT.md). Missing any of them → the store is
`configured: false` and `files.*` answer a clean error, so the platform builds
and runs against the seam before R2 is provisioned. The client (`@aws-sdk/*`)
speaks the genuine S3 API, so the code is byte-portable to AWS S3 / Backblaze
B2. Cost enforcement is ours (R2 has no hard spend cap): the per-file platform
ceiling and per-attribute `max_size_mb`/`accept` at presign, the environment
fuse (`attachments` `SUM(size)`), and a Cloudflare billing notification as backstop.
Read ops (thumb fetches) are unreachable at POC scale against the free tier.

**Uploads never pass through the server; the server may read a photo from
storage to make a size of it** (restated 2026-12-14, PDF_SERVICE §4.3 — the
rule was written about uploads, which a Vercel function cannot take at about
4.5 MB a request). So the store has, besides the two presigns:
`presignGet(key, seconds?)` (5 minutes unless told), `exists(key)` (a HEAD),
`read(key, maxBytes)` — null when nothing is there; the size is read from the
response before the body, and over `maxBytes` — or not given, which counts as
too large — the body is dropped undownloaded and only the size comes back —
and `write(key, bytes, contentType)`. An upload
link is signed for the file's type, not its length, so an object larger than
the 20 MB the presign allowed can exist; `read`'s limit is where that is met.

### Photo sizes (PDF_SERVICE §4, built 2026-12-14)

`photoSizeLinks(blob, [{ photo, width }…])` (`src/services/photoSizes.ts`)
answers a link to each photo at each width — storage key → width → link,
valid `SIZE_LINK_SECONDS` (15 minutes; a converter downloads while it works).
**Width is the long edge**, from a fixed list, `PHOTO_WIDTHS` = 320, 800,
1200, 2000; **320 is the photo's own thumbnail** (`thumb_key`, made at
upload) — linked, never checked or made. For the other widths:

1. **Every existence check runs at once** —
   `sizes/<storage key>/w<width>.jpg`, apart from the photos' own folders so
   one storage rule deletes sizes and nothing else. Storage is asked, not
   `attachments`, because storage deletes sizes itself (six months, an R2
   rule — DEPLOYMENT.md). Sizes are not in `attachments` and not counted toward
   the 8 GB fuse; the rule is what keeps that safe.
2. **The missing ones are made, at most 4 photos at a time.** Each original is
   read **once** for all its widths, refused over 20 MB
   (`PLATFORM_MAX_BYTES`) without downloading it, and refused over
   `MAX_PHOTO_PIXELS` (64 million — every phone's ordinary and 48–50 MP
   shots fit; it bounds memory with 4 at once). With `sharp`: the stored
   rotation applied first (phones keep it as a flag), fitted inside
   width × width and **never enlarged**, transparency on **white**, JPEG at
   quality 80; sharp writes no metadata, so a size carries no GPS. Two
   requests making the same size both write it — harmless.
3. A link to every size asked for.

**It fails, naming the photo**, when a width is not on the list, a value has
no `thumb_key` (a file is not a photo), the original is missing, over 20 MB,
over the pixel cap, or not readable as an image (an original whose size
storage does not give is refused too). After a failure no further photo is
started, but those already being made are waited for, so nothing is still
working when the call returns; then the first failure is thrown. The caller
(`render`) fails with it. **Who may ask** is the caller's business: only `render`, for photos
its own hook read — there is no web address for sizes (PDF_SERVICE, *Not in
this spec*). **Everything about making sizes is behind this one function**,
so Cloudflare's image service could take it over and nothing else would
change. `sharp` loads a compiled binary at run time, so the Vercel bundle
leaves it out (DEPLOYMENT.md). Tests: `test/photoSizes.test.ts`, against an
in-memory store (dimensions, rotation, white background, the refusals, the
cache, one download per original, the 4-at-once limit).

## Nothing is prepopulated (ruled 2026-08-05)

**A migrated database is empty.** No orgs, no solutions, no operations, no
pages, no records. There is no seed script, no bootstrap fixture, and no
migration that installs content. Everything arrives the way a real tenant's
would: an org through `platform.registerOrg`, a solution through
`solutions.create`, a page through the Console, a record through an activity.

What was removed, and why each had to go:

| Removed | What it did | Why |
|---|---|---|
| `scripts/seed.ts` (+ `npm run seed`, `npm run seed:server`) | Installed a demo org/solution/operation, the repo's SDM config, the demo page, and demo records | A database that fills itself is a database whose contents nobody chose |
| `seedOperationRecords` + `SolutionModel.seeds` | Inserted demo records into an operation's partition | A second write path into records, straight past activities — the pipeline invariant allows none |
| `INSERT` in migration `0008_orgs` | Invented `('default', 'Northwind Utilities')` | A migration's job is schema; inventing a tenant row is seeding |
| `packages/console/pages/work-orders-demo.json` | The demo page the seed pushed | Pages are authored, not shipped |

Two things deliberately stayed, because neither installs content:

- **`scripts/bootstrap.ts`** — promotes the first org admin into an org that
  already exists (and now refuses one that doesn't). It is the answer to a
  strict entry gate, not a content installer, and it remains the lockout
  recovery tool.
- **Backfill `INSERT`s in migrations `0003` and `0016`** — they `SELECT` from
  rows that already exist and rewrite them into new tables. On a fresh database
  they insert nothing.

**Sample content later is an explicit action.** A "create a sample solution"
function may well be built. The rule is that it runs because someone asked for
it, once, by name; it never installs itself, and if it creates records it does
so by running activities. It has no material waiting for it: the model under
`packages/runtime/model/` was cut down on 2026-08-11 to what the tests reach,
precisely so that nothing in the repo doubles as a solution — a sample would be
authored, not lifted from there.

### Config distribution (interim)

The cross-package import of the demo config now exists only in
`test/headless.test.ts` — dev tooling, never the server runtime, which depends
on no peer host. Config distribution proper (authoring against a running
server) is the Console, and remains an open thread on the root ROADMAP.

## Known gaps (deliberate)

- ~~`user_roles.user_id` is still keyed on the auth user id~~ — **closed by
  migration 0015** (2026-08-02), which renamed `role_assignments` → `user_roles`
  and rekeyed it to email. All four tables are email-keyed, roles can be granted
  to an invited user before first sign-in, and `removeOpUser` actually clears
  their grants. (This entry stayed stale for two days; noted 2026-08-04.)
- Auth built (2026-07-19) but roles stubbed: `context.user.roles` is `[]` and
  the design plane is open until RBAC stages 1–2 fill the resolver seam;
  record-type read filtering and page `open` checks are not yet enforced.
- GET activities (DSL_SPEC §5a) not implemented — blocked on the unified-log
  design for their logging posture; `records.*` covers data needs meanwhile.
- Lambda entry unexercised by design — it is the raw-AWS exit path, kept
  compiling; the deploy target is Vercel (`api/index.ts`, docs/DEPLOYMENT.md).
- Multi-value (`selection: multi`) datasource membership validates array
  values element-wise but the capture form doesn't produce them yet.

## `scripts.query` — ad-hoc FluxScript, read-only (BUILT 2026-09-21)

Runs arbitrary FluxScript against one operation's records and returns the value.
The Console's DSL Editor is its only caller
(`packages/console/docs/DSL_EDITOR_SPEC.md`).

**Why this is not a hole in the read rule.**
`docs/archive/DATA_THROUGH_ACTIVITIES.md` governs the *application* read path, where a
query belongs in the model as a GET so it can be authorised and logged. This is
workbench-class admin inspection, as the workbench's own lists are
(`records.list`, operation admins with no app); the browser gets only the
query's answer. *Until 2026-11-09 the argument was that it was narrower than
the whole operation the Console then fetched at connect.*

**It is not logged.** A history entry lives on a record and an ad-hoc query has
no anchor. Accepted, and recorded as debt against the unified-log design.

**Read-only is structural, not a validation pass.** `readonlyRecords: true`
removes `records.mutate` from the eval host, so the capability is not on the
object; `engine.evaluateAsync` additionally runs in expression posture. Static
checking would not have done: a model function's body is validated separately,
so a mutating function passes at its call site.

**`engine.evaluateAsync`, not `executeScriptAsync`.** A script run returns the value of
a top-level `return` and null otherwise, so a bare expression or query would
answer null.

**Access: operation admins only** (since 2026-10-18): a call with no app,
under the no-app rule (see "An operation's apps") — its admins read every record
type in the operation, so a script reading every type is theirs. *Reversed: the
entry gate alone* (2026-09-21), which let any user of the operation read every
record type through a script, including those their roles hide. As with every
gate but platform-admin, the check returns early when auth is unconfigured, so
on such a deployment this endpoint is open.

**Quotas** are raised per call (`maxRows: 100_000`, `maxSteps: 2_000_000`,
`timeoutMs: 15_000`) — an interactive tool. The row quota counts a query's
result (step 3), so it bounds what a script may pull back, not the size of a
type. Hooks keep `DEFAULT_QUOTAS`. A filter that cannot become SQL answers as a
script error naming why (ruling 14); `model.*` is answered from the model, never
the database. It runs through
`engine.evaluateAsync` on the database store, with no transaction.

A failed script returns a result carrying `error`, not a TRPCError; the editor
needs the position. A bad anchor record id answers the same way, for the same
reason — it is the caller's typo, not a transport failure.

**Two error kinds, classified server-side.** `engine.evaluate` parses as well as
evaluates, so `FluxSyntaxError` lands in the same catch as `FluxRuntimeError`;
`compile` is the former, `runtime` everything else. Neither DSL error class has
a `position` object — both carry `line`/`col` as own fields. Messages cross with
their `(line n, col n)` suffix stripped, and **an error that is neither DSL
class is internal: its text is not forwarded**, only that the script failed.

**`invoke` is supplied** from `host.engine.invoke` with the anchor, so the
built-in reaches GET activities as it does everywhere else — it is read-only by
construction. A GET records a light history entry, so the run writes back even
though the script cannot mutate.

**The result is walked before it is sent** (`forWire`): `Date` values go back as
wall-clock text and `FkPointer` as its id. A Date would otherwise serialise as a
UTC instant, and since `date('2026-07-01')` is midnight in the operation's time
zone while the record persists the raw wall-clock string, an operation ahead of
UTC would see the previous day. The text is the operation's clock. A tRPC transformer does not fix this — it preserves the Date
and the browser renders it in the browser's zone instead.

**Scripts are capped at 4,000 characters** — a tRPC query's input travels in the
URL and Node's default 16KB header limit counts the request line, so a longer
script died as an opaque transport failure. Raising it means POSTing every
query in the app.

### `scripts.query` supplies the model (2026-09-22)

The call passes `modelTypes: true`, so `model.*` answers from the operation's
solution config alongside `records.*` (`docs/archive/QUERYING_THE_MODEL.md`). Nothing
else passes it — no hook, page binding, datasource or GET — so a model query
outside the editor fails as an unknown collection rather than quietly working.

Hook and `returns` source text is included in the projection. The Console is the
gate (the user's ruling, 2026-09-22, the same one that set this endpoint's
access): operation users have no Console access. The wider-door caveat already
recorded for this endpoint applies to model content too.

## The AI assistant (BUILT 2026-12-31, [docs/AI_ASSISTANT.md](../../../docs/AI_ASSISTANT.md))

It reviews, answers and proposes; it saves nothing itself. Solution admins only,
checked on every call.

- **`assistant.ready({ solutionId })`** → `{ ready }`: whether
  `FLUXUS_ANTHROPIC_API_KEY` is set.
- **`assistant.ask({ solutionId, version?, messages })`** → a stream of
  `AssistantEvent`: `doing` (a title of what it is thinking about), `so_far` (what is
  written, at most twice a second) and last `answer`, an `AssistantAnswer`. The
  Console holds the chat and sends it whole; the server adds the key, the
  instructions and the tools. **Nothing is stored**, and `content` must come back
  unchanged next time, since Claude refuses a chat whose earlier part was altered.
- **`version`** (`INSTRUCTIONS_VERSION`) comes from the instructions and tools
  themselves. A chat begun under other ones is refused (CONFLICT): start a new one.
- **A review and a proposed change come through tools**, `give_review` and
  `propose_change`, whose shape is checked here (`readReview`, `readProposal`: a
  proposal can't delete a record type or a role, and what it puts must hold its lists:
  `custom_fields`, `attributes`, `activities`). A review names its workflow
  (`workflow_id`). One in the wrong shape comes back with `problem`, what was wrong in
  words (null when nothing was), and the `toolResults` that say so. **One bad call
  spoils the answer**: nothing else in it is shown either.
- **An answer that was refused, cut off or timed out is an error with a plain
  message**, never shown as finished (`AssistantUnavailableError` → SERVICE_UNAVAILABLE).
- **The call to Claude goes on to its end if nobody is listening**, so that it is
  counted; its spans are written when it ends (`runApart`), not with the request's.
- **On Vercel the reply goes through `respond.ts`**, which passes a streamed one on as
  it comes.
- **`model.change({ solutionId, changes: [{ collection, before, after }], note })`**
  (`changeModel` in host.ts) saves several items, all or nothing, under the lock and
  check of any model save. It is refused (CONFLICT, naming the items) if one is no
  longer as `before` says. With a `note` it publishes a version, after one for whatever
  was saved but unpublished; with `note: null` it only checks. Undo is the same call
  the other way round.
- **The save check names badly formed items** (`badlyFormed` in host.ts, for every way
  of saving a model): a condition that is not text, a field with no key, a function with
  no name. A record type's save names a missing workflow, and
  deleting a workflow names the record types still using it. These were server failures,
  which told the assistant nothing it could correct.
- **The model and effort are set once**, in `claude.ts`, with the 280-second limit.
- **US$5 a day for everyone** (`spending.ts`, `requireSpendingLeft`): before each call
  the day's `assistant` spans are added up and priced, the day starting at midnight in
  Melbourne. **With performance logging's server part off it refuses to run**, since
  nothing would be counted. A new model needs its prices changed there.
- `AppContext.assistant` replaces Claude in tests. The guide's examples go through the
  real save check in `test/assistant.test.ts`. `scripts/try-assistant.ts` runs the
  real one on the made-up library in `test/assistant-library/`; it costs money.

## Performance logging (BUILT 2026-09-25, [docs/archive/PERFORMANCE_LOGGING.md](../../../docs/archive/PERFORMANCE_LOGGING.md))

Timing about the platform, **entirely disconnected from working data**: never in
a record's history, never audit, never projected to reporting. Migration
`0021_performance_logging` (a pure addition) adds two tables.

- **`perf_spans`** — one row per span: `trace_id`, `span_id`, `parent_id`, `side`
  (`server`|`browser`), `kind`, `name`, `org_id` (filled only on
  requests that call the assistant),
  `operation_id`, `user_email`, `started_at`, `duration_ms`, `outcome`
  (`ok`|`refused`|`error`), `message`, `counts` (jsonb). Indexed on `started_at`,
  `(kind, name, started_at)` and `trace_id`. Spans older than 30 days are deleted
  by `flushSpans`, at most once an hour.
- **`perf_settings`** — one row per scope (`'platform'` or an operation id):
  `enabled`, `server`, `browser`, `db_counts`, each `on`/`off`/`follow` (the
  platform row is on/off only). No row = the default: on. The first write to an
  operation leaves the parts it does not name on `follow`.

**The hook is one middleware on the procedure builder** (`trpc.ts`: `t` is
`{ ...baseT, procedure: baseT.procedure.use(perfMiddleware) }`), so every
procedure in every runtime is covered with nothing at the call sites. `perf.*`
is skipped. It opens the `request` span, runs the handler inside an
`AsyncLocalStorage` context, and in `finally` — **after** the handler, and awaited
before the reply so a serverless function cannot be frozen with it unwritten —
resolves the switches for the operation the handler turned out to be about and
writes the whole request's spans in **one insert**. `flushRequest` is its own
function on purpose: a `return` in the `finally` would replace the procedure's
result. Logging is never allowed to fail a request.

**Spans nested under `request`**, opened with `withSpan(kind, name, fn, countsOf?)`:
`host_load` (in `loadOperationHost`; name = operation id; no counts since
2026-09-25 — it loads the model and no record, ruling 23), `validate`
(name = activity id), `engine` (activity id; `rows` on a GET), `write_back`
(activity id; **the commit** of an activity run since 2026-09-25 — the writes
themselves land inside `engine`; `created`/`changed`/`deleted` as the store
counted them, `store.commit()` returns them). A GET and `scripts.query` have no
`write_back`: they commit nothing. `assistant` (name = the Claude
model; its tokens as `input_tokens`, `output_tokens`, `cache_write_tokens`,
`cache_read_tokens`) is one call to Claude. `db_connect` is pushed by the pool hook. `request`
carries `db_queries`/`db_ms` when the request made any.

**Scope is learned in `resolveUser`** (`setScope`), which every operation-scoped
call passes through. A procedure with no operation is governed by the platform
switches alone. The switches are read with a 30-second cache **keyed on the `Db`
instance**, so a test's fresh database never sees the last one's answer.

**Real Postgres only.** `createDb` calls `timeClientConnects(pg.Client)` (patches
`Client.prototype.connect` once) and wraps each pool client's `query` on the
pool's `connect` event, so transaction queries are counted too. Under PGlite
(tests, no `DATABASE_URL`) `db_queries`, `db_ms` and `db_connect` are absent.

**The trace joins** through the `x-fluxus-trace` header (`traceId:spanId`, read
into `AppContext.traceHeader` by `createApp`); absent or malformed starts a new
trace. CORS needs nothing: hono's `cors()` reflects the requested headers.

**Routes** (`routers/perf.ts`): `perf.record` (the browser's batch — bounded
fields, dropped when the operation's browser switch is off), `perf.settings`
(operation named → `{ effective }`; none named and a platform admin → also the
raw rows), `perf.setSettings` (platform admin; `follow` refused on the platform
row), `perf.report` (platform admin; the panels, or with `traceId` one trace's
spans). Aggregates are raw SQL (`percentile_cont`), which drizzle hands back
undecoded, so `report.ts` coerces every number and timestamp.

Tests: `test/perf.test.ts` (31) — spans and their joins, the header, refused vs
error, every switch combination, browser intake, retention, the dashboard and its
gate.
