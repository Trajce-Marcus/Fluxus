# @fluxus/engine — Living Spec

The shared activity engine: the host-agnostic SDM core extracted from
`@fluxus/sdm` (now `@fluxus/runtime`) at the Extraction milestone (July 2026). Everything here used to
live inside the workbench; the pipeline semantics did not change in the move —
per-step doctrine (gate fail-closed rules, warn soft stop, waivers,
exact-key mapping, staged after-hook commits) is specified in the sdm SPEC's
Hooks section and DSL_SPEC §5–§7, which remain the authority for behaviour.
This SPEC covers what the engine *owns* and the contracts hosts program
against.

## Why a separate package (fork 1, decided 2026-07-11)

- Dependency direction is `dsl` ← `engine` ← hosts (`sdm`, `page-builder`).
  The engine *uses* the language; the language stays ignorant of records,
  workflows, and history — that ignorance is load-bearing (scope-blindness).
- Peer hosts must not depend on each other; the shared pipeline is a literal
  artifact both import, not a pattern they imitate.
- One Pipeline Invariant made structural: there is exactly one `runActivity`.

## What the engine owns

```
src/types.ts       — SDM config + runtime types (SolutionModel, RecordTypeDef,
                     ActivityDef, RecordInstance, ActivityHistoryEntry, …)
                     `SolutionModel` was `ConfigRaw` until 2026-08-07: one of
                     these IS one solution's model (`sdm_configs.config`, keyed
                     by solution id), and the `Raw` suffix paired with nothing
                     — there is no cooked top-level config. The inner
                     `WorkflowRawDef`/`ActivityRawDef` keep theirs, because
                     those do pair with resolved forms. Type-only rename: no
                     stored jsonb changed. Since 2026-08-09 every config type
                     comes in two grades — see "Two grades of model" below.
src/store.ts       — the Store contract (the persistence seam)
src/memoryAdapter.ts — the in-memory Store: all reference behaviour, no storage
                     (extracted from LocalStorageAdapter at DSL Phase 4;
                     LocalStorageAdapter itself was deleted at backend
                     stage 3 — no live host after the hard cutover).
                     replaceRecords() swaps the whole snapshot in place
                     (identity stable, subscribers notified) — how the client
                     rebuilds it from what it holds, after a fetch, a release
                     or an activity run (CONSOLE_RECORD_FETCHING, 2026-11-09);
                     it also takes **labels** — a reference's display value
                     held without its record (`ReferenceLabel`), which
                     resolveDisplayLabel answers from when the record itself
                     is not held, only for the type and display field it was
                     resolved with (test/referenceLabels.test.ts).
                     mergeRecords() adds or replaces some without touching the
                     rest (2026-08-16); no host calls it since the client
                     rebuilds. Both take the
                     ids the server **withheld** (2026-10-12): getRecord on one
                     throws RecordAccessDeniedError ("Record access denied"),
                     and the records host's getById passes it on instead of
                     reading it as null, so following a reference to it says
                     so — a record merely not held still reads as null
                     (test/withheldRecords.test.ts)
src/errors.ts        — RecordAccessDeniedError: a record exists but this
                     caller may not read it
src/attributeTypes.ts — the attribute type registry (files, photos, scalars,
                     geopoint): per-type descriptor field schemas + accepted
                     type_config keys, read by the client uploader,
                     validateSubmission, and validateModel
src/bridge.ts      — SDM ↔ DSL translation (schema, hosts, coercion, four roots)
src/validateModel.ts — config-save-time validation of every FluxScript script
src/workflowReading.ts, conditionReading.ts, hookReading.ts
                   — what a workflow says, without running it
src/modelChanges.ts — changes to a model as whole items
src/formGets.ts    — a form's GETs: the literal `invoke` ids on each
                     datasource's path, and those a set of activities' forms
                     call (an app's list counts them)
src/evaluateWithGets.ts — the waiting loop for a host whose GET answers are a
                     round trip away: evaluate, fetch what the round asked for,
                     evaluate again. Written in the page host, moved here
                     2026-08-16 when form dropdowns needed the same thing.
src/validateSubmission.ts — headless payload validation (DSL Phase 4): the
                     attribute trio + datasource membership as one check
src/services/geo.ts — shared geo module (Store-backed, host-agnostic)
src/services/time.ts — duration arithmetic over 'HH:MM' clock times, a date
                     written in words (`format`) and a clock time on a day (`at`);
                     no store, the operation's time zone given by the host
src/services/notify.ts — the one notify definition (EMAIL_SERVICE 1.5):
                     manifest + email and sms shape checks; hosts supply
                     the sink
src/services/logger.ts — the engine-owned logger manifest (one builder:
                     createEngine binds the live sink; validateModel
                     registers it with a no-op so configs using
                     services.logger validate identically everywhere)
src/engine.ts      — createEngine: the runActivity (write) and runQuery (read)
                     pipelines, `invoke`, and the evaluation entry
```

What it deliberately does **not** own: UI of any kind, React, selection state,
notification surfaces (`NotificationLog` stays in sdm), service module
*implementations* with host-owned sinks (hosts supply them; the engine only
carries them to the evaluator/validator — `pdf`, `files`), and the
SDM config itself (config distribution is an open thread — see root ROADMAP).
`notify` is engine-owned since 2026-12-24: its manifest must be one for scripts to stay portable (EMAIL_SERVICE 1.5); hosts supply only its sink. Three more service modules are engine-owned. Two because their sink or source is
engine state: `logger` (sink = the history entry) and, since DSL Phase 4, `geo`
(source = Store reference data; moved from sdm so all three hosts share one
implementation). The third, `time` (2026-09-23), because it has no sink or
source at all — it is pure arithmetic every host needs and none can vary.

## The Engine object

```ts
const engine = createEngine({ store, config, services? });
```

One engine per host per SDM — a platform singleton created at bootstrap
(fork 2), *not* inside any UI framework's state. **On the server, one engine
per request, never shared** (SERVER_DATA_LOADING §4.2): it holds per-run state —
the system log, the `invoke` in-flight set — that relies on runs not
interleaving.

**Two kinds of function (2026-09-25, SERVER_DATA_LOADING step 2).** The
**immediate** one — `evaluate` — is the browser's, and needs a store that
answers immediately (a `MemoryAdapter`). The **waiting** ones return promises
and take either store: `runActivity`, `runQuery`, `invoke`,
`validateSubmission`, `offeredActivities`, and the waiting forms
`activityAvailabilityAsync`, `isActivityAvailableAsync`, `evaluateAsync`. Only
the server, its scripts and tests call the waiting ones; the gate inside
`runActivity`/`runQuery` uses the waiting form. Availability had immediate
forms too (`activityAvailability`, `isActivityAvailable`) until the server
took over deciding which actions are offered (2026-10-11,
ACTIONS_OFFERED_BY_SERVER): the browser no longer has the conditions, so they
were removed. `createEngine` is generic over
the store (`Engine<S>`), so `engine.store` keeps its type — a browser host's
`MemoryAdapter`, the server's `DatabaseStore`.

- `engine.runActivity(activity, captured, anchorRecord, options?)` — the
  write pipeline: availability gate → before hook (read-only gate; warn = soft
  stop returning `needs-confirmation`) → record_map mapping (CREATE/UPDATE/
  DELETE/append) → after hook → history append. `options`:
  `acknowledgedWarnings`, `waived`. Refuses a GET. A failing after hook throws
  `AfterHookFailedError` ("<Activity name> could not be completed: … Nothing
  was changed." — one wording for every activity since 2026-12-16,
  PDF_SERVICE §6) and **appends no entry**: an activity run is all or nothing
  (FILES_AND_AUTOMATION_ENTRIES 4.1, 2026-12-21), and a caller holding the
  writes in a transaction rolls them all back (the server does). *Reversed:*
  until 2026-12-21 the entry was appended first and the caller committed
  ("recorded, but no changes applied"). On the in-memory store, which has no
  transaction, the record map's change stays. The run's entry, and those of
  the runs its hooks started, are written once the run has finished (below,
  `addActivity`).
- `engine.runQuery(activity, captured, anchorRecord, options?)` — the read
  pipeline; see "GET activities" below. Refuses anything that is not a GET.
  Records the run on the anchor, logged light. `options.condition` is the
  app's own on the GET, gated as a write's is (since 2026-10-18);
  `options.log: false` leaves no entry (an app's own GET, step 5).
- `engine.activityAvailabilityAsync(activity, anchorRecord)` /
  `isActivityAvailableAsync(...)` — the activity-level `show_condition` gate,
  strictly `true`, fail-closed. `runActivity`/`runQuery` check it as the
  enforcement point (headless callers skip the UI).
- `engine.offeredActivities(activities, record)` — which of a workflow's
  activities are offered, in its order: what the server's `page.activities`
  answers (ACTIONS_OFFERED_BY_SERVER, 2026-10-11). **About a record:** every
  activity but a GET, each through the gate above with that record as
  `context.record` — a CREATE's condition included, although the CREATE then
  runs with none, which is what lets `context.record is null` keep a create
  action off a record's own page. **No record** (a create button): CREATEs
  only, with `context.record` null, as their run gate sees. Conditions are
  evaluated one after another so they share the store's record cache. Returns
  `ActivityOption[]` (`{ id, name }`). Tests: `test/offeredActivities.test.ts`.
- `engine.evaluate(source, scriptContext)` — expression evaluation (datasources,
  show conditions) against the live store with the four roots injected.
- `engine.validateModel()` / `engine.reportModelFindings()` — every
  FluxScript surface in the config checked against the schema + service
  registry; report goes to the console.
- `engine.store` — the Store the engine was built with (host convenience).

### RunActivityResult

`{ status: 'done' | 'needs-confirmation', warnings, recordId?, deleted? }`.
`recordId` (added at extraction) is the record acted on — created, updated,
appended to, or deleted; absent when nothing persisted, which now means only a
run awaiting confirmation. Hosts use it to react (the workbench deselects a
deleted record). **`deleted`** (2026-09-21) says the record named is gone: a
caller cannot infer that from the id, since every other outcome leaves the
record there, and it is what lets a host say "deleted" rather than "saved" and
leave a page about a record that no longer exists.

### The DELETE record map (reworked 2026-09-21)

Four steps, the user's sequence: **initiate, confirm, the record and its
history go, the caller is told what happened.**

*Confirm* is the platform's existing soft-stop. A DELETE always returns
`needs-confirmation` first, carrying a line saying the history goes with the
record and cannot be recovered; the caller re-runs with `acknowledgedWarnings`
to proceed, and dropping it cancels for free since nothing was touched. An
author who wants their own wording adds `warn()` in the before hook and it is
shown alongside.

What this replaced: the engine looked for a captured attribute **literally
named `confirm`** holding the string `'DELETE'` — a contract stated nowhere in
the model, so an author who named it anything else got a run that returned
`done` having deleted nothing. Confirmation is now guaranteed by the engine
rather than left to whether an author remembered to ask for it, and a run that
is not confirmed reads as cancelled rather than as success.

*The referential check* is the same one a hook's `delete()` obeys —
`blockingReferences`, shared by both paths, so one act has one rule. A record
others point at is refused and the message names them.

No trace survives, by design: deleting is for a record that should never have
existed, and a removal that needs a trace is modelled as a marked field
instead.

## GET activities — the read path (built 2026-08-09)

`record_map: "GET"` (DSL_SPEC §5a, DATA_THROUGH_ACTIVITIES step 1). A GET
answers a question instead of changing something: its **attributes are its
parameters** and its **`returns` expression is the answer**. An app names the
activity; the model holds the query.

`runQuery` shares the front of the pipeline with `runActivity` — the same
availability gate, then the same before hook as a gate — and then diverges:

- **No record data changes**, so there is no `record_map` mapping and nothing
  to write back but the entry below. Gate warnings come back **with the
  answer** rather than as a soft stop, because "confirm and re-run" is
  meaningless for a call that changed nothing. `fail()` in the gate still
  blocks — and a rejected read leaves no trace, exactly as a rejected
  submission does.
- **`QueryActivityResult`** is `{ data, warnings }` — no `status`. `data` is
  plain JSON-safe data: records flatten to `{ id, ...fields }` and FK pointers
  to their ids (`toComponentValue`, moved to the bridge so the server and the
  page host shape results identically), because every caller is SDM-blind.
- **The anchor is where the entry lands**, not what the query is about
  (DATA_THROUGH_ACTIVITIES §1). A page passes its own record; a caller with
  none passes null and the read goes untraced, which is the honest state for a
  read nothing owns.

### Logged light (step 3, built 2026-08-11)

A GET is an activity, so its run is recorded like every other: **one entry on
the anchor record**, carrying the parameters (which are its attributes, so they
land exactly as a write's captured values do), the caller, and two reserved
keys of its own — `system_outcome` (`ok` / `error`) and `system_duration_ms` —
beside the existing `system_log` and the gate warnings. **Never the returned
data** (runtime SPEC, "the pipeline is the log"): the answer is not stored
anywhere, and `watch` is the escalation valve for the day someone needs to see
what a person actually saw.

The entry is written whichever way the answer goes: a `returns` that throws
records the attempt with `system_outcome: 'error'` and the message on the
system log, then rethrows — the same posture as a failing after hook, which is
recorded even though nothing was applied.

**A GET reached through `invoke` from a hook is not logged separately.** It is
part of the run that asked, so its logger lines join that run's system log and
no second entry appears — the rule the runtime SPEC already states for read
service calls, applied to the read that is an activity. It also keeps a read
from persisting inside a write whose gate went on to reject it.

**Purity is the validator's job, twice over.** `returns` is checked as an
*expression*, and expression mode already rejects `create()`/`update()` and
unqueued service effects — so a read cannot write, and no new rule was needed
to say so. At runtime the eval host is built with `readonlyRecords`, so
anything that slipped past config-save throws rather than writing.

`validateModel` also enforces the shape: a GET **needs** a `returns`, may
**not** have an after hook (nothing persisted, so there is nothing to react
to), and `returns` on a non-GET is rejected. So is **`reads_all_records`** on
a non-GET (2026-12-28, PUBLIC_ACCESS §6.3): the server-grade mark that a GET
reads every record it names whatever the caller's read conditions — the only
GETs a public page's visitor may run (beyond ones on their magic link's
record). It has no effect yet for signed-in users and never reaches the
browser. `PUBLIC_ROLE` (`sys_role_public`, "Public user") and `ACCESS_EMAIL`
are exported from `platformApps.ts`.

**"Needs a `returns`" is a server-grade rule** (fixed 2026-09-12). `returns` is
deliberately absent from the client's copy of the config — the query never
reaches the browser — so demanding it of a trimmed config reported every GET in
the model as an error at boot, in a console the author is meant to trust.
`validateModel` runs on either grade, and any rule about something the trim
*removes* has to know which one it is looking at. The grade is legible without
a new parameter: the trim **omits** the server-only keys rather than nulling
them, so a `before_hook` that is explicitly `null` still says "this is the full
model, and there is no hook". Every other rule here is safe as written, because
it checks what a value *says* rather than that it is there at all.

### `invoke(activityId, params?)`

The hook-facing read door: run a GET and take its answer. Read-only by
construction — it can only reach a GET — so, unlike `addActivity` (below), it is
legal in before hooks, which is what makes it usable as a guard (DATA_THROUGH_ACTIVITIES §3
tier 2). The DSL declares the built-in and stays scope-blind; the engine
supplies the implementation through `ScriptContext.invoke`, resolves the id,
refuses a non-GET, and blocks re-entry so a GET whose gate invokes itself
fails instead of hanging. `validateModel` resolves **literal** ids at
config-save time (unknown id, or not a GET, is a finding); a computed id is
left to runtime — except on a datasource's path, where it is refused (below,
"A form's GETs").

**Who may run a GET is the activity's own gate**, exactly as for a write:
`show_condition` and roles decide, and there is deliberately no second read
filter over the answer — a GET returns what its author declared it to return.
That is the same posture as an UPDATE that writes a record type the caller
cannot read: the activity is the unit of access.

### `r.addActivity(activityId, values)` (FILES_AND_AUTOMATION_ENTRIES 4.2, BUILT 2026-12-23)

A hook runs another activity on a record as a person's run does. *Reverses*
"hooks never start another activity" (CLIENT_TRUST_BOUNDARY §1).

- **Where.** A method on one record, after hooks only (the DSL validator and
  evaluator, like `update`); refused on an app's record and on a list. Only
  where the mutation host writes through (the server's database store): the
  engine passes the callback in `ScriptContext.addActivity` →
  `buildRecordsHost` → `writeThroughMutations`; the staged host (in-memory
  store) has none, and the evaluator answers "addActivity runs only on the
  server". `validateModel` resolves a literal id: on some record type's
  workflow, not a delete, not a GET.
- **Which activities.** On the record's type's workflow; a create, on the one
  workflow that creates it. A delete ("use r.delete()"), a GET ("use invoke")
  and one already running in the chain that led here ("… is already running")
  are refused.
- **What runs** (`startActivity` → the shared `executeRun`): the values become
  what a form sends (`toFormValues` in the bridge — a record or reference its
  id, a number or boolean its text, a date by its attribute's type, a file as
  it is, a PDF refused); files go through `store.fillSubmittedFiles` (3.2);
  `validateSubmission` with no read rules; then the run with **conditions
  skipped**, a before-hook `warn()` continuing and kept on the entry, a
  create's before hook seeing `context.record` null. Scripts see the same
  `context.user`.
- **The entry** — author `AUTOMATION_AUTHOR` (`"automation"`), `predecessorId`
  the causing run's entry id. A person's run holds a **chain**: each run
  reserves its place among the chain's entries when it starts and fills it
  when it ends; all are written when the person's run finishes, in start order
  (A, B, C through a chain), each timestamped when written.
- **Answers** the record it ran on, read fresh (for a create, the new one); if
  it is the hook's own record, `context.record` is refreshed too.
- **Failure.** Any failure in a started run fails the hook that started it and
  so the whole run; the reason is given once, naming the started activity:
  "Finalise could not be completed: Report: … Nothing was changed." Its
  after-hook warnings join the person's result. A started run saves and
  restores the causing run's system log.

## App-triggered runs (Extraction stage 2, ruled 2026-07-11)

An app triggers an activity through a host's named-callback wiring; the
callback contract is **the record alone** — the host resolves it to the anchor.
An app-triggered run and a workbench run are then the same run.

- **No side channel** (changed 2026-08-09, DATA_THROUGH_ACTIVITIES §4). The
  `callbackData` root in hooks, `RunActivityOptions.callbackData` and the
  server's `z.unknown()` pass-through are **removed**. Values reach an activity
  as **declared attributes**, and get types, `required`, `validation`,
  `show_condition`, storage and logging with them; an undeclared object off the
  wire got none of those, and the hook author had to hand-check what the
  pipeline checks for free everywhere else. `callbackData` survives only in
  page callback scripts, as `{ value }` — the anchor, authorised on every run.
- **UI vs non-UI activity** — with attributes, the host opens the standard
  capture form and the run proceeds normally; with no attributes there is
  nothing to fill in and the run passes straight to the hooks.
- **Hook-written attributes** — hooks may assign onto the `attributes` root
  (`attributes.wo = context.record.id`); new or changed keys land on the
  history entry alongside what the user typed. Enabled by the live-bag
  mechanism (`ScriptContext.liveAttributes`): the same object is shared with
  the evaluator un-copied, and the engine diffs it after the after hook. If
  the after hook fails, the run fails and nothing of it is kept (all or
  nothing, 2026-12-21).
- **The record as it was: `context.record_before`** (2027-01-02, BOOKING §8.10) —
  in an UPDATE's after hook only, where `context.record` already has the new
  values. `runActivity` copies the anchor record's fields before the record map is
  applied and hands them on as `ScriptContext.recordBefore`. The hook's own changes
  do not alter it. Anywhere else the save check refuses it (`recordBefore` in the
  validator's options). Why not the before hook noting the old value in
  `attributes`: that works, but shows as a line in the activity history.
- **Entry ids** (FILES_AND_AUTOMATION_ENTRIES Part 1, 2026-12-21) — every
  `ActivityHistoryEntry` carries `id`, a UUIDv7 from `newEntryId()` (beside
  `newRecordId()`), made when the entry is made and never changed. An activity
  run makes its entry's id at the start of the run and carries it in
  `ScriptContext.entryId`, as it carries the anchor and user, so its hooks can
  pass it on; no script reads it. A GET's light entry and the server's two
  Console app entries make theirs when written. Entries stored before then got
  one from the server's migration 0026. Nothing shows the id yet.
- **The after hook's handle and `system_messages`** (EMAIL_SERVICE 1.3,
  2026-12-24) — the engine makes a `RunHandle` — `{ entryId, recordId,
  addMessage(id) }` — for each activity's after hook, when its record exists (a
  create's new record included), and carries it in `ScriptContext.runHandle`
  → `EvalHost.runHandle`; the evaluator passes it only to a service function
  declaring `takesRun` (DSL_SPEC §7a). The ids a sink added land on the entry
  under the reserved **`system_messages`** key, in order — every message's
  id, whatever its kind (one table for all, SMS_SERVICE Part 1). **The platform always
  sets it**: a value under that key from a hook or a caller's payload is
  removed (a GET's light entry included), and the key is left off when
  nothing was sent. A started activity (`addActivity`) has its own entry and
  its own handle. `addUser(email, roleIds)` (2026-12-29, PUBLIC_ACCESS Part 6)
  puts a person the activity added to the operation under **`system_users`**,
  `{ <email>: [role ids] }`, set only by the platform in the same way.
- **`services.notify`** — one definition here since 2026-12-24 (EMAIL_SERVICE
  1.5), the same manifest on every host; each host passes a sink
  (`NotifySink`: `user(message)`, `email(request, handle)`).
  `email(email)` takes one map — `to`, `subject`, `body`, optional `replyTo`
  and `attachments` (`mapKeys`) — is `neverQueued` with its own reason, and
  `takesRun`. **The engine owns the shape check** (`checkEmail`): a map;
  `subject` and `body` text; `to`/`replyTo` text or empty; `attachments` a
  list of files, each an object with an `id` (a multi-file value is taken as
  its files), at most 10 — each mistake fails the hook. A blank `to` passes as
  `''` for the host to record as failed. A line break in `subject` becomes a
  space (2026-12-29: a script's text may run over lines). Keys are read without case. The host
  gets an `EmailRequest` (`to`, `subject`, `body`, `replyTo`,
  `attachmentIds`) and the handle, or no handle where no activity is in
  progress.
  `sms(sms)` (SMS_SERVICE Part 2, 2026-12-24) is built the same way — one map,
  `to` and `body` (`mapKeys`), `neverQueued` with its own reason, `takesRun`.
  **Its shape check** (`checkSms`): a map; `to` text or empty (a number — a
  number field that lost its leading 0 — fails the hook); `body` text, not
  blank, at most **300 characters as read** (`MAX_SMS_BODY`; an emoji is
  one). **The engine turns the number into its one form**
  (`toAustralianMobile`): spaces, dashes, dots and brackets removed, then
  `04…`, `614…`, `+614…`, `00614…` with 8 digits after the 4 → `+614xxxxxxxx`;
  anything else is not an Australian mobile. The host gets an `SmsRequest`
  (`to` as given, trimmed; `number` or null; `body`) — a blank or wrong number
  passes with `number` null for the host to record as failed.
- **`services.logger`** — engine-owned module, name reserved: `note(message)`
  appends to the run's system log, which lands on the entry as the reserved
  `system_log` attribute. The pipeline is the log — there is no separate log
  store. `kind: 'read'` deliberately, so it is callable from any hook;
  lines are discarded when no entry commits (rejected gate, cancelled soft
  stop, DELETE).
- **`services.time`** — engine-owned, pure. `hoursBetween(start, end)` gives
  the decimal hours from one `'HH:MM'` to another, treating an end at or before
  the start as the next day, so a night shift 18:00→06:00 is 12 rather than an
  error. It exists because the language cannot do it: a `time` field holds a
  zone-less string, `'17:00' - '07:00'` is an error, date minus date is an
  error, and there is no substring, split or numeric cast to build one from.
  A service rather than a new operator because **operators are language and
  calculations are capability** — subtracting two times is the same shape as a
  geography lookup, and an operator would touch the grammar, the validator and
  every host. `kind: 'read'`, so it is callable from a before hook, an after
  hook and a `returns` expression alike. Anything unparseable answers 0 rather
  than failing, because a half-filled draft is ordinary and a hook that threw
  on one could not be run at all; the result is rounded to two decimals, since
  every caller multiplies it by a rate and ten minutes is otherwise 0.1666….
  Two more since 2026-12-31 (booking's §8.2), both `kind: 'read'`, both on the
  clock of the operation's time zone, which `buildTimeModule` is given:
  `format(value, pattern)` writes a date, time or number with the formatter
  below, blank for blank, and refuses a list, a record or a pattern that is not
  text; `at(day, time)` is the moment of a clock time (`'07:30'`) on a day (a
  date, or any moment in that day), blank when either side is, an error when
  one does not read. No dependency: the module is itself the boundary, so a
  date library would slot in behind it.
- **`services.math`** — engine-owned, pure: `distribute(weights, total,
  precision)` splits `total` across `weights` so the parts, at `precision`
  decimal places, sum to exactly `total`. It normalises the weights, applies
  them, floors each share, and hands the leftover units to the largest
  remainders — so `distribute([3.5, 4.0, 2.5], 81, 0)` is `[28, 33, 20]` and
  `distribute([1, 1, 1], 100, 2)` is `[33.34, 33.33, 33.33]` rather than
  99.99. `precision: 0` is an ordinary case: whole units that still add up.

  It exists because dividing money or quantity and having the parts equal the
  whole is not something the language can express — there is no `sum`, no
  sort, and rounding each share independently loses or invents the last unit.
  Hand-rolling it in a hook is possible and was done once, in the projects
  solution's cost division; it is the kind of thing that is written correctly
  once and subtly wrongly afterwards, which is what makes it capability rather
  than a recipe. Same reasoning as `services.time`: **operators are language,
  calculations are capability.**

  `kind: 'read'`, callable from a before hook, an after hook and a `returns`
  alike. **Signed totals are carried**: a negative total distributes to
  negative parts that still sum to it, because a correction is as ordinary as
  an allocation. Degenerate input answers rather than failing, as `time` does
  — weights that sum to zero, or an empty list, give back zeros.

- **Entry append order** — the entry is appended *after* the after hook runs
  (one write carrying user input + hook-written attributes + system log). A
  failing after hook appends no entry (*since 2026-12-21*, all or nothing; it
  used to be appended before the error propagated). Gate warnings ride the
  entry; after-hook warnings only travel in the result (host's channel).

### Host-leak removals made during extraction

- **CREATE target type is derived, not supplied.** The workbench used to pass
  its UI selection ("currently selected record type"); the engine instead maps
  each CREATE activity to the record type whose workflow declares it, at
  `createEngine` time. Behaviour is identical for well-formed configs (an
  activity belongs to one workflow; a record type points at its workflow);
  configs where two record types share a workflow with a CREATE activity are
  currently ambiguous (last mapping wins) — revisit if that ever becomes
  legal.
- **DELETE deselection moved to the host**, driven by `recordId`.
- **After-hook warnings are returned, not printed.** Surfacing them is the
  host's job; the engine has no UI channel. (The workbench keeps its console
  channel; a toast slot may take over later.)

### Host channels that remain engine defaults (deliberate, for now)

- `context.user` is host-supplied since auth (RBAC phase 1, 2026-07-19):
  `EngineOptions.user` (`ContextUser` `{ id, name, email?, roles? }`) is
  injected into every evaluation the engine makes and stamped as `author` on
  each committed history entry; `ScriptContext.user` carries it through
  `buildEvalHost`. Absent (tests, hosts that only evaluate) → the exported
  `DEMO_USER` stub (`{ id: 'demo', name: 'Demo User', email: null, roles: [] }`),
  and entries carry no `author`. The server passes its per-request verified
  user; `roles` are resolved outside the engine (the server's roles-resolver
  seam) — scripts stay scope-blind.
- Async `queue` dispatch failures land on `console.warn` via the bridge's
  `onQueuedFailure`; becomes host-supplied when a second host needs it to
  differ.

### Two grades of model (BUILT 2026-08-09)

Design authority: root [docs/archive/CLIENT_TRUST_BOUNDARY.md](../../../docs/archive/CLIENT_TRUST_BOUNDARY.md) §2.
Every config type has a `Client*` grade — what a browser on the **runtime**
plane is given — and a full grade that **extends** it:

```
ClientSolutionModel      ← SolutionModel      (adds access.roles, templates)
ClientRecordTypeDef       ← RecordTypeDef       (adds access.read + storage constraints)
ClientActivityRawDef      ← ActivityRawDef      (adds before_hook / after_hook / returns / show_condition)
ClientAttributeTypeConfig ← AttributeTypeConfig (adds max_count / max_size_mb)
ClientCustomFieldDef · ClientAttributeDef · ClientWorkflowRawDef (= WorkflowRawDef:
a workflow is references only, the same on both planes)
```

**The narrow one is declared first, deliberately.** Code typed against it
cannot compile a reference to `before_hook` — the trim is structurally
unreachable rather than merely filtered at runtime. The engine defines the
shapes; `projectModel` (server) is the only thing that performs the trim.

Everything here that takes a config takes the **narrow** grade —
`MemoryAdapter`, `EngineOptions.model`, the bridge, `validateModel` — because
the full grade is assignable to it and nothing in the engine needs a stripped
field. Two places do read hooks off a raw config (`MemoryAdapter`'s pool
resolution, `validateModel`'s hook pass) and both go through
**`activityHooks(activity)`** (`src/bridge.ts`): the one place that widens back
to the full def, so "hooks may simply not be here" is stated once. On a client
config they resolve to `null`, which is already a legal state.

**The client never executes a hook** regardless: scripts and persistence are
server-side by ruling, and a browser evaluates expressions only
(`show_condition`, `validation`, datasources).

**Document templates** (`SolutionModel.templates`, `TemplateDef`, PDF_SERVICE
§1, 2026-12-16) are on the full grade only, and even there are present only
where the server asks for them (publishing, importing, the save check) — the
model loaded for a request leaves them out. The engine defines the shape and
never reads it; Handlebars stays out of the engine.

### Dates in the operation's time zone (2026-12-31, [OPERATION_TIME_ZONE](../../../docs/OPERATION_TIME_ZONE.md))

`createEngine({ timeZone })` — an IANA name, UTC when absent — is the zone of
every script the engine runs, every value submitted to it and every date it
saves; `engine.timeZone` says which. A host that builds its own evaluations
passes `ScriptContext.timeZone`. The conversion itself is `@fluxus/dsl`'s.

- **In** (`coerceCaptured`): a date is midnight in the zone, a date-time without
  an offset is on its clock.
- **Out** (`serializeFields`, `toFormValues`): a moment that is midnight in the
  zone is saved as `YYYY-MM-DD`, any other as the full moment. A `date`
  attribute given a moment by `addActivity` takes the day it falls on there.
- **To a component or a GET's caller** (`toComponentValue`): the same text as
  when saved. Until 2026-12-31 a moment was lost here and arrived as `{}`.
  `evaluateWithGets` takes the zone too, for a GET's parameters and its answer.

These functions take the zone as a required argument, so a caller cannot forget it.

### Formatting values for people (`src/format.ts`, 2026-12-16)

Numbers, dates, times and true/false written with the page columns' codes
(`N2`, `C2`, `P1`, `dd/MM/yyyy`, `EEEE d MMMM yyyy`, `h:mm a`, `Yes/No`) — moved
from page-runtime's `columnFormat` so page columns and document templates
(`{{format …}}`, PDF_SERVICE §3) share it, and scripts since 2026-12-31
(`services.time.format`). `EEEE` is the day's name, `EEE` its first three
letters. Always **English (`en-AU`)**. An
instant's parts are read in a **given time zone** (`Intl.DateTimeFormat`; none
= the machine's); a date (`YYYY-MM-DD`) and a time (`HH:MM`) are laid out
from their text, never through a `Date`; a date with a clock but no offset is
on the given zone's clock. `formatValue` reads a value's kind
from the value itself (a template has no column type) and gives blank for
blank. Pure; never throws — what does not read as its kind is shown as it is.
`listText(value)` (2026-12-31) is how a field holding several values is
written, with commas between; null for anything that is not such a list. Page
tables and the workbench share it.

### RBAC config surface (RBAC_COMPACT; enforced outside the engine)

`SolutionModel.access.roles` (`RoleDef[]`, solution-scoped role definitions) and
`RecordTypeDef.access.read` (role ids that may read a type) are carried on the
config for the **server** to enforce (record-type read filter, RBAC stage 1) —
the engine defines the shape but does not gate reads on it. Activity gating
stays the existing `show_condition`/availability check, which already reads
`context.user.roles`. Absent `access.roles` ⇒ RBAC dormant (adoption posture).

## The Store contract

`src/store.ts`, **split three ways since 2026-09-25** (SERVER_DATA_LOADING
§4.2):

- **the model, immediate** (`ModelStore`): `listRecordTypes`,
  `getRecordTypeDef`, `listWorkflows?`, `listActivities?` (the resolved pool,
  used or not — 2026-10-10), `resolveAttributeDisplayField`,
  `resolveAttributeTarget`, `getReverseRefs`;
- **the records, may wait**: `getRecordTypeData`, `getRecord`,
  `getRecordsByField`, `buildRecord`, `insertRecord`, `createRecord`,
  `validateUpdate`, `updateRecord`, `deleteRecord`, `appendActivity`,
  `resolveDisplayLabel`;
- **browser only**: `subscribe` (the workbench re-renders on it).

Two contracts are built from them. **`Store`** is the browser's: every record
method answers immediately, plus `subscribe`, so nothing in the browser handles
a promise. **`WaitingStore`** is what the waiting functions take: its record
methods may answer with a promise. `MemoryAdapter` satisfies both. A
`WaitingStore` may also declare that it **writes through** — `savepoint()` and
`afterCommit(fn)`: each change goes to storage as it happens inside one
transaction, and a hook runs inside a savepoint so a failing hook undoes only
its own writes. The bridge then gives the evaluator a write-through mutation
host instead of the staged one (see *A hook may delete* and the DSL SPEC §7).
The server's `DatabaseStore` (@fluxus/server) is the one write-through store.
Such a store may also have `lockRecord(id)` (2026-12-31): the record an activity
is about to run on, held until the writes commit and read afresh. The host calls
it for a person's activity, and the engine for one a hook starts with
`addActivity`.

**Record queries (2026-09-25, SERVER_DATA_LOADING §5).** A `WaitingStore` may
also answer a record query itself — `queryRecords?(query)`, taking the DSL's
`RecordQuery` with the store's type ids (`rt_…`) in `query.type` and in every
field path, and answering the rows (at most `maxRows + 1`) or the count. The
bridge's `RecordsHost.query` rewrites the short names into those ids
(`storeQuery`) and passes the answer back as DSL records. `DatabaseStore`
answers with one SQL statement. `MemoryAdapter` has no `queryRecords`: over it,
the evaluator answers the same description in memory by the same rules
(DSL GRAMMAR §4.5), after laying any staged writes over the type's records.

Code that runs over either store is written once as a generator that yields
each store answer, and resumed by `settle` (`src/maybe.ts`): synchronously for
as long as the answers are plain, asynchronously from the first promise. So
over a `MemoryAdapter` the result is plain, over the database a promise —
`buildRecordsHost`, `blockingReferences`, the staged `apply` and the `geo`
service all work both ways.

*Reversed 2026-09-25: the synchronous Store* (ruled at DSL Phase 4). The server
did not implement a Store against Postgres; it loaded the scope's partition
into a `MemoryAdapter` per request, ran the sync engine, and wrote the diff back
(root ARCHITECTURE.md "partition-fetch + filter"). Dropped with that model —
its cost grew with the operation, not the request.

`MemoryAdapter` (extracted at DSL Phase 4) is the Store in memory: workflow/attribute
resolution, constraint checks, staged mutation halves, **record identity** —
with a protected `persist()` no-op hook (for storage-backed subclasses, none
currently live) and `allRecords()`. Browser hosts fill one from
`@fluxus/client`'s snapshot; the server's `DatabaseStore` uses an empty one for
the model. Record shaping is shared rather than copied: `shapeNewRecord`
(defaults, numbers, required, the id), `uniqueValues` and `coerceFieldValues`
are exported, and each store checks uniqueness against its own records.
`LocalStorageAdapter` (the localStorage-persisting subclass both browser hosts
ran before backend stage 2) was deleted at backend stage 3 — the hard cutover
left it without a host.

**No config seeding (2026-08-05).** `SolutionModel.seeds`, the `SeedGroup` type and
the adapter's `{ seed: true }` option are gone. Config carried sample records
that loaded into any store holding none of that type — a write path into
records that went around activities, which the pipeline invariant forbids. A
store built from a config alone is empty; callers that need records create
them.

### validateSubmission (DSL Phase 4)

`validateSubmission(engine, activity, captured, anchorRecord, waived)` — waiting
(returns a promise, since 2026-09-25: its datasources and rules read the store,
and on the server the store is the database) — the
attribute trio applied as one payload check for callers with no capture form,
per DSL_SPEC §5 ("in headless mode the datasource doubles as validation").
Semantics mirror the standard capture form (`@fluxus/page-runtime`, the workbench's until 2026-08-16): attribute show_conditions
fail OPEN (the activity-level gate inside runActivity is the fail-closed
one); hidden attributes are exempt from `required`; waivers need can_waive +
a reason; validation rules run on non-empty values with typed `value`
injected. Headless-strict additions the form guarantees by construction:
unknown keys, values supplied for hidden attributes, list values outside
their datasource (fail closed on datasource errors), and dangling references
are all rejected. The workbench form keeps its interactive per-field checks;
folding it onto this function is an open cleanup.

**Its words are for the person at the form** (2026-12-31, BOOKING §8.5): a value
the list no longer offers is "Time: that is no longer available. Please choose
another." (several at once: "one of these is no longer available. Please choose
again."), and a datasource that fails says why in its own words after the
label, so a GET's `fail(…)` reaches them as it was written.

**A choice may be shown and not offered** (2027-01-02, BOOKING §8.8): a row of the
datasource with `not_available: true` (`isNotAvailable`). The form draws it grey, and
sent anyway it is refused here with the same words as one that has gone. For a `list`,
not for a `reference`.

**A datasource may name a GET (DATA_THROUGH_ACTIVITIES step 4, 2026-08-16).**
`invoke` is supplied in the script context here, so a producer written as
`invoke('act_get_crews', { region: attributes.region })` resolves during the
membership check — the same one declaration that filled the input decides what
the input may hold, with the GET's own gate deciding what this caller is
offered. Nothing about the check is new: the datasource was always re-run
server-side and always failed closed, so a GET that rejects, errors, or does
not exist rejects the submission rather than waving it through.

`Engine.invoke(activityId, params, anchorRecord)` exists for this — the read
door hooks already get injected, exposed so a caller can put it in a script
context. It evaluates **in that engine, against that store**, so a host that
must not answer reads locally must not hand it to an expression. Only the
server does today; the browser reaches a GET through the client, over the
wire.

### Composite attributes and section markers

`type: "composite"` packs one question's row of sub-fields — a paper form's
Item + OK/Reference/Comments answer slots — into a single attribute.
`type_config.attributes` is a list of **usage wrappers pointing at real pool
attributes** (the same `attribute_ref` + overrides shape an activity's list
uses — reuse over inline definitions, redesign ruled 2026-07-18 after the
first grid-level cut lost item show_conditions). Sub-attributes may be any
type except `composite` (no nesting) and `reference` (parked until cell
pickers exist); usage-level `required` / `can_waive` / `validation` /
`show_condition` apply per cell. The adapter resolves sub-usages into
`AttributeDef.sub_attributes` at load, exactly like activity usages.

Grouping is a separate, presentation-only construct: a **section marker**
(`{ "section": "…", "description": "…" }`) in an activity's attribute list,
resolved to a pseudo-AttributeDef of `type: 'section'` (key `_section_<n>`).
It renders as a heading, captures nothing, and headless callers ignore it —
supplying a value for one is rejected.

One value per cell, addressed by the dotted path `attr.sub` — `'.'` is
reserved in every key namespace for this (enforced by validateModel). The
translation contract (owned by `bridge.ts`):

- **Payloads** carry cells flat under dotted keys or nested (attr → sub);
  `flattenCaptured` normalises to flat.
- **Scripts** always see the composite NESTED under the attribute key, every
  declared cell present (empty → null), so
  `attributes.access_permission.ok` is total.
- **History entries** store the nested raw-string form with only non-empty,
  non-waived cells (`nestComposite`); hook writes into cells are detected by
  JSON snapshot (object identity can't see them).
- **Waivers** are per cell: the entry's `waived` map keys are dotted paths.
- **Custom-field mapping**: a composite key matches no custom field and is
  intentionally dropped — rows live in history, not on the record.

`validateSubmission` applies the same per-cell semantics headless (required,
waive rules, validation with typed cell `value`, list sub-attribute datasource
membership, sub show_conditions fail-open). Reporting hosts flatten the nested
entry value back to one row per cell under the dotted key (see server SPEC).

## Attribute types: files, photos & scalars

The type registry (`attributeTypes.ts`, ATTRIBUTE_TYPES_FILES_SCALARS §5) is
one entry per attribute type declared in engine code — the companion the SDM
baseline asked for once `type_config` shapes stopped self-documenting as table
columns. Each entry declares its **descriptor** sub-fields (photo/file only),
the **type_config keys** it accepts, and whether **multi** is legal. Three
consumers read it: the client upload core (what descriptor fields to write),
`validateSubmission` (server-authoritative descriptor shape check), and
`validateModel` (config-key / multi rules). It is *not* wired into the DSL
validator — descriptor dot-access (`attrs.before_photo.taken_at`,
`value.size`) stays permissive/untyped, as all attribute-value access already
is; typed dot-paths in hooks/validations are a later, additive step.

- **Types this build**: `photo`, `file`, `datetime`, `time`, `int`, `decimal`;
  `text` gains `multiline`.
- **`geopoint`** (2026-09-22): one point on the earth — `{ lat, lng }` in
  degrees, WGS 84 — captured by the person filling the form. It is a descriptor
  bag like a photo, so it gets the shape check and the by-value threading for
  free, but it is the first bag that is **not** a file: the presign gate now
  asks `isUploadType` (the registry's `upload` flag, photo/file) instead of
  "has a descriptor", or a geopoint attribute would have been an upload target.
  No `multi` — one point until the map component takes a list — and no
  `type_config` keys. `geoPoint(value)` reads the degrees back and
  `geoPointText(value)` writes them for a person (`-37.9003, 144.6614`); both
  are what the UI draws with, since `String()` on a bag says `[object Object]`.
  A fuller `geo` type carrying lines and polygons may replace it later; the
  rest of GIS stays direction-only.
- **Descriptor value** (`photo`/`file`, §4): a bag
  (`id`/`storage_key`/`name`/`mime`/`size`/`hash`; photo adds
  `width`/`height`/`thumb_key` and optional EXIF `lat`/`lng`/`taken_at`),
  which scripts read exactly like a composite; bytes never enter the pipeline.
  **Since 2026-12-21 the server stores only `{ id }`** and adds the rest from
  the file's attachment on the way out (FILES_AND_AUTOMATION_ENTRIES Part 3) —
  the engine sees the full bag either way. Until then it was stored by value. `isDescriptorType` /
  `descriptorFields` / `descriptorShapeIssues` expose the schema and the shape
  check; `isUploadType` says which of them are files.
- **Cardinality** is one flag, `type_config.multi: true` (§2): the value is
  then always an array and `required` means ≥ 1 item. Legal on every type
  except `composite` (repeating composites deferred). Replaces the former
  `list`-only `selection` key — deleted, one spelling of cardinality
  platform-wide.
- **Config vs validation** (§3): `type_config` holds only capture-shaping keys
  that must act before a value exists (`accept`, `max_size_mb`, `max_count`,
  `multi`, `multiline`, `decimal_places`) — a closed set per type, no format
  mini-language. Every judgement about a value stays in FluxScript
  `validation` with descriptor dot-access (`value.size <= 20000000`).
- **Coercion** (`coerceValue`): `datetime` parses to a `Date` (the raw
  offset-bearing ISO string is what persists, so the entry keeps the
  wall-clock the user saw); `decimal`/`int` to numbers; `time` stays a string
  (`HH:MM`, zone-less, lexical comparison). `coerceCapturedValue` maps multi
  arrays element-wise and passes descriptor bags through as objects.
- **Structured threading**: `flattenCaptured` / `nestComposite` /
  `coerceCaptured` keep descriptor objects and multi arrays as objects instead of
  stringifying them; `isBlank` is the shared emptiness test (empty string /
  empty array blank; a descriptor bag present).
- **validateModel** rejects `multi` on `composite` and any `type_config` key
  not in a type's registry entry. Types absent from the registry
  (custom/experimental) are left unchecked.
- **validateSubmission** re-checks, server-authoritatively: shape,
  single-vs-array cardinality, `max_count`, and per-file `max_size_mb` (the
  presign gate is the first check; this is the re-check at submit). **Since
  2026-12-21** (FILES_AND_AUTOMATION_ENTRIES 3.4) a photo or file value — and
  a photo/file composite cell — must be an object carrying an `id` (its
  attachment's); its other fields are no longer checked here, because the
  server replaces them with the row's before validation runs. A geopoint is
  still checked field by field (`descriptorShapeIssues`).

## Numbers are stored as numbers (2026-09-22)

A `decimal` or `int` field holds a **number** in the record, coerced at the one
door every write goes through — `MemoryAdapter.buildRecord` and `updateRecord`,
so an activity write and a hook write are treated alike
(`coerceFieldValues`, `test/numericStorage.test.ts`).

It corrects a defect, not a design. `runActivity` wrote the **raw captured
bag** into the record fields and coerced a *separate* copy for the hooks, so
the coercion existed, ran on every run, and never reached storage: CBS budgets
read `"2400000"`. What it cost sat two packages away and looked like a language
problem — `+` concatenated instead of adding, so the projects solution's total
GETs returned `024000001260000018000004500000…` and were written up as an
arithmetic gap in the DSL. There was no gap. With the write fixed and the 18
stored values converted (`packages/server/scripts/numeric-fields-to-numbers.ts`),
those totals return real figures with no script changed.

A string that is not a number — `"2,400,000"`, a typo — stays as typed, so a
bad value stays visible instead of silently becoming null.

**A blank is null** (the user's ruling, 2026-09-26, reversing this section's
first rule that a blank stays `''`). `coerceFieldValues`, the door every write
passes, stores empty or whitespace-only text as null whatever the field's type,
and `shapeNewRecord` starts a field with no default as null. A form still holds
`''` while someone types; the update form starts a null field empty. The dev
database's 2,112 stored blanks were converted in one statement, and the model's
bare `= ''` / `<> ''` tests rewritten to `is null` / `is not null` (one-off
scripts, not kept). An empty list on a multi field stays `[]`, as before (the
user's call).
History entries are untouched: `capturedAttributes` is what a person submitted,
append-only, and a record of a submission rather than a value anything computes
with.

## Bridge and validation

`bridge.ts` translates between SDM shapes and the DSL's hosts: config →
`DslSchema` (short type names, `rt_` stripped; service manifests in),
Store → `RecordsHost` (queries, FK targets, reverse refs, declared fields,
record queries passed to a store that answers them, the `mutate` staging
surface), captured strings → typed script values (`coerceCaptured`),
and `buildEvalHost` assembling the four roots + named functions.
`validateModel.ts` is the config-save-time check (DSL_SPEC §9) over every
datasource, show condition, validation rule, hook, and named function.
Both moved verbatim from sdm.

Host knobs on `ScriptContext` (page wiring redesign, 2026-07-12):
`contextExtras` merges extra members into the `context` root itself — how the
page host injects `context.page` and `context.app` (page context IS the ctx
root, not a parallel construct); `readonlyRecords` omits the records mutation
surface, so record writes fail at runtime even in `mutate`-mode scripts — the
page-callback posture (service effects allowed, direct writes never).
`functionSignatures(config)` exposes the named-function signature map for
hosts running their own `validate*` calls (validatePage in the page builder).

## A hook may delete (2026-09-21)

`RecordsMutationHost` gains `prepareDelete(type, id)` and `MutationOp` gains
`{ op: 'delete' }`, so the DSL's `delete()` reaches the store the way create and
update do: validated while the script runs, staged, applied atomically on
commit. `prepareDelete` reads the record — proving it exists — and refuses it if
its type is not the one the script named, since a script deleting a record of
the wrong type would be silently destructive. `apply` calls
`Store.deleteRecord`, which takes the row and the history embedded in it.

On the server (since 2026-09-25) the delete is **written through**: the row goes
at once, inside the hook's savepoint, and what still points at any record the
hook deleted is checked **when the hook ends** — the same whole-set rule, and by
then the children deleted with a parent are already gone. A refusal rolls the
savepoint back (`test/hookDelete.test.ts` and `test/databaseStore.test.ts` in
@fluxus/server prove it at the database).

What the platform is saying by having this verb destroy history: a delete is for
a record that should never have existed. The keep-it case is a field the author
marks and filters on — the projects solution's `expired` — and that stays the
author's to design rather than the platform's to impose (the user's ruling; the
reasoning and the rejected alternatives are in the DSL GRAMMAR, D15).

**Referential integrity is checked across the whole staged set**, at the start
of `apply`, before a single op lands. A delete is refused while another record
still points at it, and the error names the holders so the author can work
bottom-up. The check is not in `prepareDelete` for a specific reason: a script
deleting a subtree stages the parent and its children together, and a
per-record check against the store would see the children still present and
refuse the parent — the script blocking itself. A reference only counts if the
record holding it is not itself on the way out, which is knowable only once the
set is complete. Nothing is written before the check, so a refusal leaves the
store untouched.

**One gap, deliberate.** Reporting rows projected from a deleted record's
history are not purged with it — deferred, and pinned by a test so the day it
changes, something says so.

There is deliberately **no environment gate**. A "no deletes in production"
rule, gated by an operation lifecycle state, was ruled and then reversed the
same day (2026-09-21): publishing governs the SDM and pages, while data needs no
dev/prod split, and a solution is expected to ship the tools to manage its own
data. Delete is guarded like any other change — it runs inside an activity, so
availability, roles and hooks apply, plus the referential check above.

## Every record gets its own id (2026-09-18)

A record's id is **issued by the engine, never declared by the model**:
`MemoryAdapter.buildRecord` generates a **UUIDv7** (the `uuid` package, the
engine's only runtime dependency besides `@fluxus/dsl`). The id is the storage
key `(scope, id)`, and the cross-type clash guard stays as a guard — one map
lookup that fails loudly rather than silently overwriting a record of another
type.

`RecordTypeDef.id_field` is **gone**. It let a record type key on one of its own
custom fields, and the projects solution keyed the WBS and the CBS on their
codes — which made a business value load-bearing three ways: a deleted node
reserved its code against the reporting rows that outlive the record, a rename
left the id saying the old code while the field said the new one, and two record
types numbering a node `1.0` collided outright. A code is a value; identity is
the platform's to issue. Version 7 rather than 4 because it leads with a
timestamp, so ids sort by creation and inserts land at the end of the index.

Consequences worth knowing:

- **Uniqueness must now be stated.** A natural key was unique because it *was*
  the id. A type that needs a value unique declares `unique: true` on the field,
  which `buildRecord`/`validateUpdate` already enforce per type.
- **Uniqueness within a parent has no expression** — a WBS code unique inside
  its project rather than across the operation. Global uniqueness was an
  accident of the old scheme (it would have refused the second project a node
  coded `1.0`); the scoped rule is an open gap, not something invented here.
- **Existing records keep the ids they have.** Nothing parses an id, so a store
  holding both old value-shaped ids and new UUIDs is consistent. The adapter's
  `migrateNaturalIds` — a re-keying routine nothing ever called — went with the
  feature.
- **Anything that named a record by its code must read back what a create
  returned.** That is what changed across the test fixtures at this date.

`test/recordIdentity.test.ts` holds the rule: issued not taken, unique, sorted,
two types free to share a code, rename-safe, and no id ever reused after a
delete.

## An attribute names the field it fills (2026-09-15)

**The attribute key is an identity for a captured value, not a pointer to a field** (the user's ruling). A `reference` attribute may say which field it lands in, fully qualified — `type_config.field: 'rt_wbs_nodes.parent_id'` — and the **target type is then read off that field**, never repeated, so the two cannot disagree. `attributeFieldRef` parses it; `Store.resolveAttributeTarget(typeId, fieldKey)` is the lookup; `validateModel` refuses a field that does not exist or is not a reference; the write path maps the captured key to the declared field (`landingFields` in engine.ts). An attribute naming no field keeps the old rule exactly — key is the field key, target from its own `fk_record_type` — so nothing written before this changed.

Why: attributes are a shared pool, so with the key doing both jobs one `parent_id` had to serve every record type that has a parent and could name only one target between them. Adding a child to a WBS node was refused with *"Parent: no cbs_nodes record 'WBS 1'"*, because the attribute had been created for the CBS. A second attribute was no escape either — an unmatched key is dropped by design, so `wbs_parent_id` would simply not have been written. Tests: `test/referenceTarget.test.ts`.

**A first cut that was rejected:** making the acting record type's field silently win over the pooled target. It fixed the symptom and left two sources for one fact with an unwritten precedence rule; the user's call was that the model should *say* it.

**A `reference` may also name where its candidates come from** (2026-09-23). `datasource`, `display_field` and `columns` join its `configKeys` — **the same three settings a `list` already spells**, read by a second kind of attribute rather than spelled a second way. They name the GET that supplies candidates to the record picker; the *target* is still the declared field's, unchanged. An attribute declaring none keeps today's behaviour exactly. Validation only ever widens here, and the place that checks a datasource does so without caring which attribute type it came from — so this was free. The one change it did need: `validateModel` passes **`term`** as an extra root wherever a datasource is checked, because the picker's search box reaches the expression that way (it must not ride in the form's values, which are unknown-shaped and would read as blank at runtime). Harmless on a `list`, which simply never names it. The picker itself is specified in [page-runtime's SPEC](../../page-runtime/docs/SPEC.md).

**And a reference field must declare what to show** (2026-09-23). `fk_display_field` has been documented as required on an `fk_ref` since the field type was written and was enforced nowhere; `validateModel` now refuses a reference field that declares none. It was harmless while a reference was drawn as its raw id — the record picker is what made it matter, because with no display field there is nothing readable to put in the list. **The alternative was a silent fallback** — guessing `name`, the way a `list` attribute must because it has no field declaration to consult, or drawing blanks — and either hides a modelling gap from the one person who can fix it (the user's call, 2026-09-23). Measured before adding, across every solution in the database: 20 reference fields, all 20 already declaring one, so nothing existing fails. `fk_record_type` is still checked only on the attribute path, not blanket — left alone as a separate question.

## An attribute may be sourced rather than asked for (2026-09-15)

`AttributeUsageDef.source` — a FluxScript expression evaluated when the capture form opens, filling the value instead of putting a question to someone. The case it exists for: a CREATE has no anchor, so `context.record` is null and the record a new one is created **under** could not reach it. `act_create_wbs_nodes` sources the project with `context.page.record.id` — see the page-runtime SPEC for that root, and for the rule that an attribute arriving filled (sourced or seeded) is not shown.

## An attribute's default value (2027-01-02)

The user's rule, and the same for every solution:

- **In an UPDATE none is specified.** Each attribute that is a field of the record has
  that field's current value as its default value, and a blank field is blank.
- **In any other activity** the activity's use of the attribute may specify one:
  `AttributeUsageDef.default_value`, a FluxScript expression, such as
  `now().addDays(1)`. The person keeps or changes it. Without one the attribute is blank.

It is only ever set on the activity's use of an attribute, not on the attribute in the pool. The form
works it out as it opens, as it does `source`, so the API is as it was, and an activity started by a script
or the API gets none. `defaultFormValue` turns the answer into what the form holds. One that fails
leaves the attribute blank. `validateModel` refuses one on an UPDATE or on a composite, and one that reads `attributes`,
as none has a value yet.

The difference from `source`: a sourced attribute is not shown, and one with a default value is.

## Per-call quotas (2026-09-21)

`ScriptContext.quotas` (`Partial<Quotas>`) is passed through `buildEvalHost`
onto the eval host, where the evaluator merges it over `DEFAULT_QUOTAS`. Absent
— which is every hook, every page evaluation, every existing caller — means the
defaults, unchanged.

The DSL Editor's endpoint raises them: `timeoutMs: 1_000` is too short for an
interactive tool. `timeoutMs` counts evaluation only
since 2026-09-25 — time waiting on the database does not (ruling 20). Hooks keep the
conservative defaults because their failure mode is different — a runaway hook
blocks a user's submission.

What the row quota does: since 2026-09-25 (SERVER_DATA_LOADING ruling 16) it
counts **a query's result** — `records.jobs.where(id = x)` works over any number
of jobs — and throws when the result has more rows than `maxRows`; `.count` is
not limited. Before, it threw in `readAll`, before `where` ran, so a type larger
than `maxRows` could not be queried at all. A host that declares no fields keeps
that older behaviour.

## Defect: `resolveUsage` drops the pool's `required` (found 2026-09-22, not fixed)

An attribute is declared once in the solution's pool and then *used* by
activities, which may override some of its settings. `resolveUsage`
(`mergeUsage` in `memoryAdapter.ts`, which the Workflow viewer shares) merges
the two.

It falls back to the pool definition for `source`, `show_condition`,
`validation`, `validation_message` and `can_waive` — but **not for `required`**:

```ts
required: usage.required,        // no `?? def.required`
```

So an activity whose usage sets *any* override — a `show_condition`, say — and
does not restate `required` silently loses the pool's required flag, and the
attribute becomes optional on that activity. A usage that overrides nothing
takes the pool definition whole and is unaffected, which is why this has not
been noticed.

Two readings, and the fix depends on which is intended:

- **Pool `required` is a default.** Then the merge is wrong and needs
  `?? def.required` like its four neighbours.
- **`required` belongs to the usage alone.** Then the merge is right, the pool
  should not carry `required` at all, and `AttributeDef.required`'s own comment
  ("carried over from the usage wrapper") is the intended story.

**Not fixed deliberately.** Either change alters how existing solutions
validate submissions — the first could start rejecting captures that pass
today. It needs the user's ruling and a look at live configs first.

Found while specifying `docs/archive/QUERYING_THE_MODEL.md`, which wanted to project
pool-level defaults and could not describe them truthfully.

## The activity pool (BUILT 2026-10-10)

docs/archive/APPS_AND_INSTANCES.md Part 1. Activities are stored **once per solution**
(`SolutionModel.activities`); a workflow is an ordered list of
`ActivityUsage` — `{ activity_ref }` — so one activity serves several record
types. `sort_order` is gone from both activity types: order is the workflow's
list. The **resolved** shape is unchanged apart from that: `WorkflowDef.activities`
is still `ActivityDef[]`, filled from the pool in the workflow's order, and
`MemoryAdapter` resolves each pool activity once, so two workflows hand back
the same object. A reference the pool does not hold throws at construction.

`activityPool.ts` holds the walks every reader of the stored shape shares:
`workflowActivities`, `includedActivityIds` (what can run),
`recordTypesByActivity`, and **`toActivityPool`** — the old nested shape to the
pool, by the rules migration 0022 applies (order by `sort_order` then position,
missing last; identical duplicates become one; differing ones throw
`ActivityPoolConflictError` naming the id). A model already in the pool shape
passes through.

- **Only a listed activity runs.** `findActivity` (and so `invoke`) looks at
  activities some workflow lists; one in the pool alone is not found.
- **A CREATE makes the one record type whose workflow lists it**
  (`recordTypesByActivity`); a CREATE reached through two is refused at save.
- **Field filling is per record type**, as before: an UPDATE fills the fields
  of the record it runs on by exact key, so a shared UPDATE fills each type's
  own fields.
- **`validateModel`** adds: pool ids unique; every `activity_ref` resolves;
  no workflow lists one twice; the one-type CREATE rule; scripts checked **once
  per record type** reaching the activity (`anchorType` per type), a problem
  every type has reported once and the rest with `(on <type>)` appended to
  `where`; an activity no type reaches checked untyped; `invoke` of an
  activity no workflow lists is an error.

## Reading a workflow (WORKFLOW_VIEWER §4, BUILT 2026-12-29)

`createWorkflowReading({ model, pageLists, apps })` answers what a workflow says
from the stored model alone: the statuses and roles involved, which activities
could run at a status or for a role, what each does, what comes before and
after it, who is offered it, and the five checks. **It runs nothing and touches
no store**, and what it cannot work out it says is not known. The rules are
WORKFLOW_VIEWER §4; the Console's Workflow viewer only shows the answers. `apps`
is null when no operation is chosen.

- **`conditionReading.ts`** reads a condition with only some things known. Each
  part is true, false or open; `and`/`or`/`not` combine the three; any other part
  whose values are all known goes to `evaluateAst`, so there is one definition of
  how text, blanks and `like` compare. A condition that does not parse never
  passes, as at the gate.
- **`hookReading.ts`** follows the form and the after hook over a small picture
  of the records touched, taking both sides of an `if` and joining them. A
  function that changes records is not followed: the status is then not known.
  Nor is anything else it cannot follow, such as an object changed after it is
  made. **Not known is always the answer to fall back on**, never a guess.
  **A new way to change a record in the language must be added here** (`WRITES`),
  or the viewer will miss it.

`workflowReading.ts` first works out which activities can be done at all, since
one that cannot sets no status and leads nowhere, and repeats until nothing more
drops out.

It takes the full grade of model (hooks included), so it is a Console and server
tool, never the Runtime's.

## What changed between two models (2026-12-31)

`modelChanges(before, after)` → the items that are new or different, whole, and the
ids of those gone; null when nothing is. The assistant's chat uses it to tell Claude
what was saved since it was given the design. `itemChanges(model, changes)` sets proposed
items against the model, as before and after, leaving out what is already so; and
`withItemChanges(model, changes)` is the model with them made, for drawing.
`sameContent(a, b)` is the comparison they use: the same whatever order the keys are in.

## The platform's apps (APPS_AND_INSTANCES Part 2, 2026-10-18)

An operation's apps list is records of `rt_sys_apps`, a record type no
solution defines (§2.4). `platformApps.ts` holds the platform's ids for it:
`APPS_RECORD_TYPE` (`rt_sys_apps`), `APPS_WORKFLOW` (`wf_sys_apps`), and the
history entries a Console change and the step 2 migration leave on an app,
`CONSOLE_EDIT` (`sys_console_edit` / "Changed in the Console") and
`MIGRATION_EDIT` (`sys_migration` / "Created by the migration"). The server
reads and writes its rows directly. **`validateModel` refuses a record type,
workflow or activity using any of the four** (`RESERVED_IDS`).

**The type's definition** (step 5): `APPS_RECORD_TYPE_DEF` — the fields
`page_id`, `label` and `definition`, not the stored `role_ids` (scripts never
see an app's roles) — and `APPS_WORKFLOW_DEF`, empty. Defined once, never
stored, never sent to a browser. **`validateModel` adds the type to the model
it checks**, marked `readOnly` in the DSL schema: an **app's own activity** (on
a workflow in `appLists`, in no record type's workflow) has its scripts checked
with `context.record` typed as `sys_apps`, and an item's condition on one is
too; a hook that updates or deletes it is an error. Elsewhere the type is
reachable by name only — `records.sys_apps` passes the save check, and finds
nothing at run time, since the records root is built from the solution's own
types. **A script never holds an app's roles**: `toDslRecord`, where every
script record is made, trims an app's record to those three fields — the
narrowed type alone did not stop a GET returning `context.record` whole from
sending the stored `role_ids` to the browser (found by the step 5 cold test,
fixed 2026-10-18). **At run time** the engine's mutation hosts refuse an update or delete
of an app's record (`refuseApp`, bridge.ts) — they key on the record's id
alone, so without it a hook holding its app as `context.record` could write
it.

**`context.app`** (step 5, §2.2): `createEngine({ …, app })` takes the app a
call came through (`AppScope`: `pageId`, `label`, `definition` parsed), and
every script the engine runs sees it as `context.app` — availability
conditions, hooks, a GET's `returns`, what `invoke` reaches, and
`evaluate`/`evaluateAsync` — beside whatever the caller put in the context
(the caller's own `contextExtras.app` wins, as a page's does). **An app's own
GET is unlogged**: `runQuery(…, { log: false })` runs on its anchor — the
app's record — without an entry there (§2.4).
`newRecordId()` issues a record id (UUIDv7, as `shapeNewRecord` always has), so
the server can issue an app's.

**An app's list** (2026-10-18, APPS_AND_INSTANCES step 3, §2.2). A workflow's
reference may carry the app's own condition, `{ activity_ref, show_condition }`
(`ActivityUsage.show_condition`), on the list of an app — a workflow a page
names. **The availability gate takes it**: `activityAvailabilityAsync(activity,
record, condition?)`, `offeredActivities(activities, record, conditions?)` and
`runActivity(…, { condition })` evaluate the activity's own condition and then
the app's, each strictly `true` and failing closed, with the same `context`.
**`validateModel(config, services, { appLists })`** applies the rules for an
app's list to the workflows the caller names (the server passes the ones pages
name): an activity on one that no record type's workflow lists is the app's
own and may only log or read; an item's condition is checked as the activity's
own is, against each record type the activity runs on (`rt_sys_apps` for the
app's own, since step 5); a record type pointing at a page's list is an error.

**A condition on any workflow** (2026-12-29, BLUEPRINT "Workflows — one kind";
until then one anywhere but an app's list was an error). `workflowConditions`
(`activityPool.ts`) reads a workflow's conditions by activity id, for the gate
above; the host passes those of the workflow the activity was reached through.
`validateModel` checks each: on a record type's workflow, against the record
types pointing there — so a shared activity may have a different condition on
each; on a workflow nothing uses yet, against the types the activity runs on,
or untyped when there are none.

**A form's GETs** (2026-10-18, APPS_AND_INSTANCES step 4, §2.2). A dropdown's
datasource is the one capture expression allowed a round trip, and it reaches a
GET with `invoke('…')` — directly, or through a named function it calls, or one
those call. An app counts those GETs as on its list, so they must be knowable
from the model alone. `formGets.ts`: `datasourceInvokes(config)` walks every
attribute's datasource and the named functions it reaches, answering each
`invoke` and where it is, its id literal or computed; **`formGetIds(config,
activityIds)`** answers the literal GET ids the forms of those activities call,
composite cells included — what the server adds to an app's list.
**`validateModel` checks every datasource's path**, not only those of
activities on a list today (any activity can be put on one later): each id
must be literal (a computed one is refused, "a form's GET must be named
literally"), must name an activity some workflow lists (on the full model only — a
browser's copy leaves out the workflows its user may not read), and must be a
GET. A
problem in a function is reported once, at the function, naming the first
datasource that reaches it. A computed id in a function no datasource reaches
stays a run-time matter, as in hooks.

**`validateSubmission`'s `canRead`** (2026-10-18, §2.3 check 5): an optional
last argument. Given, a run's reference attribute — top-level, or a composite
cell — naming a record it refuses is an issue, "<label>: Record access
denied". The server passes it on every run, refusing **only an app's
record**: since 2026-12-28 reference fields are not read-checked, for anyone
(PUBLIC_ACCESS Part 5 — until then it passed the caller's read rules). A
reference must still name an existing record of the field's type. A GET's
parameters are not checked, and a host without such a rule omits it.

## The model projected as record types (BUILT 2026-09-22)

`modelProjection.ts` turns a `SolutionModel` into the `sdm_*` collections
behind the DSL's `model` root — see `docs/archive/QUERYING_THE_MODEL.md` for the design
and `modelProjection.test.ts` for what is pinned.

- `modelSchemaTypes()` — the collections as `DslSchema.types` entries, for a
  host that validates (the Console's editor).
- `withModelTypes(base, config, opts)` — wraps a records host so those types
  answer from the config while everything else falls through to the store.
  **The model is not in the database** (SERVER_DATA_LOADING §5.1): when the base
  host answers record queries itself, a query on a model collection is answered
  here, in memory, by the DSL's `answerQuery`, and never passed on. A query
  without `orderby` answers in id order, model collections included.
- `ScriptContext.modelTypes` turns it on. Absent everywhere but the editor's
  endpoint, which is how exposure stays opt-in rather than opt-out.

Three things the projection has to do, each of which broke a draft:

- **Materialize every column, absent ones as explicit null.** Bare-field scope
  tests `name in obj`, so a merely-missing key falls through to the outer scope
  and raises "Unknown name" inside `where`/`select`. Config objects come from
  JSON, where optionals are simply absent.
- **Answer the name a script can use.** `query_name` is the stored id minus
  `rt_`; a projection answering `rt_projects` hands back something that cannot
  be pasted after `records.`.
- **Project the resolved capture list, not the raw one.** An activity's stored
  attribute list is heterogeneous — usages and section markers, the latter with
  no attribute reference at all — so `resolvedCaptureLists` reads the adapter's
  resolution and a heading becomes a row with `kind: 'section'`.

**Since the activity pool (2026-10-10)** `model.activities` lists every pool
activity, one row each, used or not, and has **no** `workflow_ref`,
`record_type_ref` or `sort_order` — an activity has many of each now, or none.
`model.workflow_activities` has one row per workflow's use of an activity
(`workflow_ref`, `activity_ref`, `position`; id `<workflow>.<activity>`); a
workflow's activities are its rows there, and the record types reach them
through `model.record_types.workflow_ref`. Capture lists come from the store's
`listActivities()`, so an unused activity has its rows too. (Until then the two
links were derived from nesting and a reverse lookup, null when no record type
pointed at the workflow.)
