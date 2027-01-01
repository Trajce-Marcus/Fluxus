# Record read conditions — spec

**Status:** spec, not built. Agreed 2026-10-11 from the inspections solution,
where inspectors must see only their own jobs. It is the per-record read access
that RBAC_DESIGN §9 deferred "when a real modelling need appears" (RBAC_COMPACT,
*MVP exclusions*). Three of the choices below are Claude's proposals awaiting
the user's confirmation (*Decisions to confirm*, at the end).

## What this changes, in one paragraph

Today a role reads every record of a type or none: the record type's read list.
A **read condition** narrows one role's read of one record type to the records
for which an expression is true. The server checks it on every record it hands
out directly: a page opening its record, a list fetch, and the
record an action runs on. A record that fails answers "Record access denied"
(not found when this was written; reversed 2026-10-12, BLUEPRINT *Access*).
**Since 2026-12-27 GETs are covered too** (§4a): every query a GET runs reads
only the records the caller may read, unless the GET is marked to read all.
Hooks are unchanged: they read every record.

## Rulings this spec rests on (user, 2026-10-11)

- **A condition on the record type, not on the page.** A condition on opening a
  page (the user's idea, for ad hoc page rules) is parked for apps Part 2, when
  the server learns which page a call comes from. *Dropped 2026-11-08 (the
  user): not needed.*
- **Hidden reads as not found**, exactly like a record that does not exist —
  what `records.get` already answers for an unreadable type. *Reversed
  2026-10-12:* a record not let through answers "Record access denied", as an
  unreadable type now does.
- **GETs stay outside access control.** A GET that returns protected records
  filters them itself. *Reversed 2026-12-27 (the user, from the public access
  discussion): an author who forgets the filter leaks every record, and a
  public page's dropdowns would leak to anyone. GETs are now filtered at the
  source (§4a).*
- **Built together with its first user**: the inspections Inspectors record type
  and the assigned-inspector checks, specced in the inspections SPEC.

## 1. The rule

- A record type's read list names the roles that may read it. Unchanged.
- A role in that list may also have a **read condition**: an expression that
  must be true of a record for that role to read it.
- A user reads a record if **any** role they hold reads its type either without
  a condition or with a condition that is true for that record. Roles add up,
  as grants always have (RBAC_COMPACT: union, no deny rules).
- Unchanged: a role not in the read list reads nothing of that type; a solution
  with no roles reads nothing; with sign-in not configured everything is open
  and no condition is evaluated.

Example — inspections, once a job names an inspector record:

| Record type | Role | Read condition |
| --- | --- | --- |
| Jobs | Admin | — |
| Jobs | Inspector | `context.record.inspector.email = context.user.email` |
| Findings | Admin | — |
| Findings | Inspector | `context.record.job.inspector.email = context.user.email` |

Someone holding both roles reads every job, through Admin.

**Why per role and not one condition per record type** (proposal): one
condition per type would have to name roles inside the expression
(`'role_admin' in context.user.roles or …`), and every new role meant to read
everything would mean editing it. Per role, Admin simply has none, and the
Console already edits the read list role by role.

## 2. Where it is stored

On the record type, beside the read list. The key name is a proposal:

```jsonc
"access": {
  "read": ["role_admin", "role_inspector"],
  "read_conditions": {
    "role_inspector": "context.record.inspector.email = context.user.email"
  }
}
```

- `read` keeps its shape, so nothing that reads it today changes.
- Record type definitions are stored as JSON (`sdm_record_types.def`): no
  migration.
- `access` never reaches the browser — it is not part of the client's record
  type (`ClientRecordTypeDef`, CLIENT_TRUST_BOUNDARY) — so conditions do not
  either.

## 3. What a condition can say

- **`context.record`** — the record being read. Its references can be followed
  (`context.record.job.inspector.email`), as availability conditions do today
  (`context.record.job.status`). A reference followed here is read whatever the
  user may read: the platform is checking, not the user reading.
- **`context.user`** — `id`, `name`, `email`, `roles`.
- **Refused when the model is saved:** `attributes` (no activity is running),
  `services` and `invoke(...)`.
- **Lookups allowed** (the user, 2026-12-27; until then refused): a condition
  may search other records with `records.<type>`, e.g. "a row in the
  subcontractor-users table links this job's subcontractor to this user". Who
  the user is can take many forms — a mapping table among them — so this is a
  general need, not a later extra. A lookup becomes a sub-query inside the
  SQL filter (§4a), never a query run per record; at scale it relies on field
  indexes (ROADMAP).
- **Only what a query filter can say** (2026-12-27, for §4a): fields of the
  record and of records reached through its references, compared with values
  known before the query runs (`context.user.*`, literals), joined by `and`,
  `or`, `not` and `in`, and lookups (above) built from the same parts. That is
  what a record query already turns into SQL (`server/src/recordQuery.ts`),
  plus sub-queries for lookups — new compiler work — so the same condition can
  filter a query.
- **Strictly true.** Only `true` lets the record through. False, blank or an
  error hides it. An error is logged as a warning naming the record type and
  role, as a failing availability condition is today: it fails closed.

## 4. Where the server applies it

Every place the server hands records to a caller directly:

| Where | Today | With read conditions |
| --- | --- | --- |
| `records.get` — **the workbench only** since 2026-12-28 (refused through an app, PAGE_RECORD_DATA): one record and the records it points at (`references`, two levels) | operation admins with no app read every type | unchanged — no app, no read rule |
| `activities.activityValues` — what an activity needs to start on a record, on a page (PAGE_RECORD_DATA §4, 2026-12-28) | access denied if the type is unreadable; reference labels sent whatever the caller may read (PUBLIC_ACCESS Part 5, built 2026-12-28 — until then none for an unreadable type) | also access denied if no held role lets the record through; reference labels unchanged |
| `records.list` — one type's records | empty if the type is unreadable | only the records let through |
| `activities.run` with a record | access denied if unreadable, checked before the availability gate | also access denied if the record is not let through |
| `activities.query` (a GET) with a record | the same | the same |
| `page.activities` with a record (added 2026-10-11, [ACTIONS_OFFERED_BY_SERVER](archive/ACTIONS_OFFERED_BY_SERVER.md)) | an empty list if the type is unreadable | also an empty list if the record is not let through |
| `page.activityHistory` (added 2027-01-01, [ACTIVITY_HISTORY](ACTIVITY_HISTORY.md)) | access denied if the type is unreadable | also access denied if the record is not let through; the `records` queries in the page's expression are filtered as a GET's are (§4a) |

One function answers for all seven, beside `computeReadable`
(`server/src/projection.ts`): for the caller's roles and each record type,
**every record**, **none**, or **these conditions, any one of which lets a
record through**. The seven places ask it instead of the readable-types set.

`records.*` today reads the database directly, without the engine. When a
condition applies, they build the same per-request engine the activities use
(`loadOperationHost`) to evaluate it; when none applies, nothing changes.

*Decided (the user, 2026-12-27):* use §4a's compiled filter here too — the one record
checked by the same SQL condition (`… AND id = $1`) — so one mechanism serves
every place and no record is evaluated in memory.

## 4a. GETs — filtered at the source (agreed 2026-12-27)

- **Every record query a GET runs** (`records.<type>` in its `returns`, any
  number of them) has the caller's read rule for that type added as one more
  filter: none for a role reading every record; the conditions, any one
  letting a record through, otherwise; nothing returned for a type the caller
  cannot read.
- **In the database, not after.** The condition becomes part of the query's
  SQL (`recordQuerySql`), with a join per reference it follows, as a query's
  own filters already do. So limits, sorting and counts come out right: "the
  first 20 jobs" is the caller's first 20, and a count counts only theirs.
- **Reads all records** — a GET the author marks this way is not filtered.
  For a GET that must see everyone's records to answer, e.g. which booking
  slots are free, returning only the times. The Console shows it as **Reads
  all records**; stored on the GET as `reads_all_records: true` (the user,
  2026-12-27). **Such a GET returns only the fields its answer needs** — its
  `returns` decides the shape (the user, 2026-12-27).
- A GET's light activity history entry and its app check are unchanged.
- **Who may call a GET is unchanged and separate** (confirmed with the user,
  2026-12-27). A GET, like every activity, has no role list. It is called
  through an app: it must be on the app's list or called by a listed
  activity's form, and the caller must hold one of the app's roles. Roles can
  also be tested in a condition: the activity's own (applies wherever it is
  used) and its item's in the app's list (that app only); both must pass.
  Read conditions do not decide whether a GET runs — only which records its
  queries see. On a public app (PUBLIC_ACCESS) the app's role is Public user;
  its GETs then see only what Public user may read, unless marked to read all.
- **Reads all records is an override**, not a condition: off, the caller's
  read rules filter the GET's queries; on, they don't, and the GET's own query
  in `returns` decides what it returns. A condition on the GET instead (e.g.
  `1=1`) was considered and not chosen — it would repeat the query's own
  filter. GETs marked to read all on a public app are the ones to review.
- **A reference followed inside a GET** (`context.record.area.name`,
  `job.customer.name`) to a record the caller may not read reads as **null**,
  unless the GET is marked Reads all records — the same rule as its queries
  (the user, 2026-12-27, from PAGE_RECORD_DATA's cold review). Built with
  this section.
- **Open:** a GET called by a hook (`invoke` in a hook) — filtered as the
  user whose activity it is, or reading all like the hook. (A visitor on a
  public app reads only GETs marked Reads all records or anchored on their
  magic link's record — PUBLIC_ACCESS §4 A; their `context.user` is their
  confirmed email.)
- **Several logins for one record** (a subcontractor firm with several staff)
  is covered by lookups (§3), e.g. through a subcontractor-users mapping table.

## 5. What it does not cover

- **Hooks** read every record, as today. (GETs were listed here until
  2026-12-27; they are now covered by §4a, except one marked to read all.)
- **Records named in an action's answers.** An action checks only that a
  referenced record exists (`validateSubmission`), not that the user may read
  it — nor its *type* since PUBLIC_ACCESS Part 5 (built 2026-12-28, the user);
  an app's record is still refused. Add Finding naming another inspector's job is stopped by the inspections
  hook, not by this.
- **`scripts.query`** — the Console's DSL editor. Designers only; reads
  everything, by design.
- **`files.presignGet`** — gives a link for any file key with no record check.
  An existing gap, unchanged here; the keys cannot be guessed.
- **Changing records.** Activities stay the only way; who may run one is its
  availability condition.

## 6. The Console

The Record Types editor's *Readable by roles* (`RecordTypesEditor.tsx`):

- Under each ticked role, a text box: **Only records where (FluxScript)**. Blank
  means the role reads every record of the type.
- Unticking a role removes its condition.
- Today the editor writes `access` whole (`edit({ access: { read } })`), which
  would drop the conditions. It must keep them.
- The hint under the list says a condition narrows that role to the matching
  records.

No other screen changes.

## 7. Checked when the model is saved

`validateConfig`, for each read condition:

- the expression is checked with `context.record` typed as that record type,
  refusing `attributes`, `services` and `invoke` (`records` allowed for
  lookups since 2026-12-27);
- a condition for a role the read list does not name is refused (it could never
  apply);
- a condition for a role the solution does not declare is refused;
- a condition a query filter cannot express (§3) is refused (2026-12-27).

The validator already refuses roots by name (`bannedRoots`). Refusing `invoke`
needs a small addition.

## 8. Cost

- A role that reads a type without a condition costs nothing new: no expression
  runs.
- **GETs (§4a):** no per-record evaluation — the condition is part of the
  query's SQL; it costs a join per reference it follows. Not measured.
  At scale it depends on field indexes, which do not exist yet: `records` is
  indexed by operation and type only, so a filter on a field reads every record
  of the type — as every query filter does today. Fields marked `indexed`
  getting a real index is on the ROADMAP (2026-12-27).
- Otherwise the condition runs once per record handed out: once for `get`, once
  per record for `list` (and per label `list` sends, since 2026-11-09). A referenced record is read once per
  request and then held (`DatabaseStore`), so fifty jobs shared by three
  inspectors read three inspector records.
- No host fetches a whole operation (`records.partition` was removed
  2026-11-09), and the Runtime's lists come from GETs, which run no condition.
  The per-record cost falls mainly on the Console workbench's lists and on
  direct fetches. Since `records.list` is for operation admins only, who read
  every record, it may run none at all — to settle when this is built.

## 9. Build list

1. **Engine types:** `access.read_conditions` on `RecordTypeDef`, documented.
   Correct the comment beside it that still says a solution with no roles reads
   open (strict since 2026-10-11).
2. **Validator:** the three save checks in §7, and refusing `invoke`.
3. **Server:** the one read check of §4, used by all seven places. Refusals keep
   their present shape and wording ("Record access denied" since 2026-10-12).
4. **Console:** the condition box, and keeping `access` whole when the read list
   is edited; the "reads all records" mark on a GET.
4a. **GETs (§4a):** compile a read condition into the record query's filters
   (`@fluxus/dsl` query parts, `server/src/recordQuery.ts`), add it to every
   query a GET runs for the caller, and skip it for a GET marked to read all.
5. **Tests:** §10.
6. **Docs:** server SPEC (*Record-type read enforcement*), RBAC_COMPACT (the
   surfaces table, the config example, *MVP exclusions*), BLUEPRINT *Access*
   (from direction to built), GLOSSARY (*Read condition*).

## 10. Tests

- A role without a condition reads every record; with one, only the matching
  records — for `get` and `list`.
- Two held roles, one with a condition and one without: every record.
- A record not let through: `get`, `activities.run` and `activities.query`
  with it answer "Record access denied", before the availability gate; a
  missing id still answers not found.
- A condition following references (finding → job → inspector).
- A condition that errors hides the record and logs a warning; one that
  answers anything but `true` hides it.
- A lookup condition (a mapping table: subcontractor-users) lets through only
  the linked records, in `get`, `list` and a GET, as one SQL statement.
- Saving refuses: `attributes`, `services`, `invoke`; a role not in
  the read list; an undeclared role; an unknown field name.
- Sign-in not configured: conditions are not evaluated.
- A GET returns only the records the caller may read; its count and its
  limit apply after the filter (20 of mine, not my share of 20).
- A GET marked to read all returns every record.
- A GET reading a type the caller cannot read returns nothing of it.
- Console: ticking and unticking roles keeps the other roles' conditions.

## Decisions to confirm

All decided by the user, 2026-12-27 (Claude's proposals unless noted):

- **A condition per role** — each role ticked on a record type's read list
  gets its own condition box, not one condition for the type (§1).
- **Stored beside the read list, `read` unchanged** — `read_conditions` keyed
  by role (§2). A list of `{ role, condition }` was considered and not chosen:
  every reader of `read` and every saved model would change.
- **Lookups allowed** (§3) — reversing the proposal that conditions cannot
  query; the user's point that limiting records by who the user is takes many
  forms, a mapping table among them.
- **One compiled filter everywhere** — `get`, `list`, actions and GETs (§4).
- **"Reads all records"**, `reads_all_records: true`, returning only the
  fields needed (§4a).
