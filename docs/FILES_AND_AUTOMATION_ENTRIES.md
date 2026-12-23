# Files and automation entries — spec

**Status: DRAFT 2026-12-18, revised 2026-12-21** with the cold review's
findings and the user's answers to them, then Part 4 revised again with its
second cold review's findings and the user's seven answers (2026-12-21).
**Parts 1–3 BUILT 2026-12-21** (conversion run on dev, 0028 committed after it); **Parts 4 and 5 BUILT 2026-12-23**. Direction: BLUEPRINT
*Files and automation entries* (agreed 2026-12-18, revised 2026-12-21). It
replaced the first file save spec (SERVER_FILE_SAVE, 083f402, deleted). First
user: inspections Part 2, Finalise Report (`solutions/inspections/docs/SPEC.md`).

## What this adds, in one paragraph

Every stored file — photo, PDF, anything — gets one row in
`attachments` holding its details, and an attribute holding a file
holds only that row's id. The row starts `pending` and turns `committed` when
an activity history entry holding its id is saved; a row left `pending` is
what a later cleanup removes. Activity history entries get an id of their
own. An activity run becomes all or nothing. A hook can run another activity
(`addActivity`), as a person's run does, marked as automation and linked to
the entry that caused it. The server can save a file it made
(`services.files.save`). Together they let Finalise Report make the report
PDF, save it, and run Inspection Report on the job, which records the file and
points the job's `report` field at it.

## Rulings this spec rests on

The user's, 2026-12-18 and 2026-12-21:

- **The blueprint section** *Files and automation entries*: one table for
  every file; attributes hold the id; `pending` → `committed` when an entry
  holding the id is saved; `pending` rows are cleaned up later; the row is
  written outside the activity run's transaction (so a failed run cannot take
  the row with it and leave a file nothing records); showing a file looks it
  up; the download check by operation; the reversal of July's by-value
  descriptor.
- **Names approved:** `attachments` columns `id` (uuid), `name`, `thumb_key`,
  `added_by`, `operation_id`; the stored form `{ "id": … }`; the entry's `id`;
  `predecessorId`; author `"automation"`; `context.record.addActivity(…)`;
  `services.files.save(file, attribute, name)`.
- **An activity run is all or nothing** (2026-12-21): if any part fails,
  nothing of it is kept. Reverses DSL_SPEC §6's "does not un-record the
  activity".
- **`addActivity` runs the activity as a person's run does** (2026-12-21) —
  hooks and record map included. Reverses the blueprint's "not running the
  activity" (2026-12-18). Then, answering Part 4's second review: conditions
  skipped; a `warn()` in its before hook continues, kept on the entry; delete
  activities refused (`r.delete()` unchanged); a create's before hook sees
  `context.record` null; it returns the record it ran on; no read check on
  references the hook passes; the entry's time is when it is written; refused
  on the in-memory store.
- **The run's own entry comes before the entries of the runs its hooks start**
  (2026-12-21).
- **The link is `predecessorId` alone** (2026-12-21) — holding the causing
  entry's record id too was considered and dropped: records on either side are
  linked anyway.
- **`added_by` `"unknown"`** where the author is not known (2026-12-21).
- **The workbench shows an automation author properly** (2026-12-21 — today
  it shows the first 8 characters of an author's id, "automati").
- **Workflows — one kind** (BLUEPRINT, 2026-12-21): any activity on any
  workflow may carry a condition; an activity no person should run carries a
  `false` condition on its item in the record type's workflow; **a run a hook
  starts skips conditions** (the simpler option, chosen over an Automation
  role). Conditions on a record type's workflow items are their own small
  build, outside this spec — until it lands, the activity's own
  `show_condition: false` does the same job.
- **Built in parts**: entry ids → the attachments' columns → files held by id →
  all-or-nothing runs and `addActivity` → the file save.
- **Existing dev data is converted, not cleared**; rewriting dev activity
  history for it is acceptable. **Prod's data is cleared** before this reaches
  it; prod is not in use yet.

## Part 1 — Activity history entries get an id

- **`ActivityHistoryEntry` gains `id`**: a uuid, made when the entry is made,
  never changed (`engine/src/types.ts:443`).
- **Every place that makes an entry sets it** — four: an activity run's entry
  (`engine.ts:643`), a GET's light entry (`engine.ts:445`), the Console's two
  kinds of app entries (`server/src/apps.ts:184`, `:209`).
- **An activity run's entry id is made at the start of the run**, so its hooks
  can pass it on (Part 4). It travels in `ScriptContext` (`engine/src/bridge.ts:393`),
  as the anchor and user do; no script reads it.
- **Existing entries get one** — migration 0026, plain SQL: every element of
  every record's `activity_history` without an `id` gets
  `gen_random_uuid()` (built into PG 13+, so PGlite and Neon both), order
  kept (`WITH ORDINALITY`), and an empty history stays `[]` (`COALESCE` —
  records a hook created start with none, `databaseStore.ts:380`). Dev applies
  it on connect; prod gets it by `npm run db:migrate` (Vercel connects with
  migrations off, `vercel.ts:40`).
- Nothing shows the id yet.
- *As built:* ids are UUIDv7 (`newEntryId()`, beside `newRecordId()`, the
  engine's `uuid` dependency — `crypto.randomUUID` needs a secure context in a
  browser); the migration's are v4. Both are uuids.

## Part 2 — The attachments' new columns

Migration 0027 on `attachments` (`server/src/db/schema.ts:501`):

| Column | Change |
| --- | --- |
| `id` | bigserial → **uuid**, `gen_random_uuid()` by default; the old default and its sequence are dropped. Nothing points at the old ids. |
| `name` | **new**, text — the file name people see |
| `thumb_key` | **new**, text — photos only |
| `added_by` | **new**, text — the user's id, `"automation"` or `"unknown"` |
| `operation_id` | **new**, text — the operation the file belongs to |

The new columns are nullable here; Part 3's conversion fills them, and a
later migration makes `name`, `added_by` and `operation_id` required (§3.7).

**`files.presignUpload` fills them** (`router.ts:1035`): the name it is given,
the thumbnail key it makes for a photo, the signed-in user's id, the
operation the upload is for (already a required input). It **returns the
row's id** beside the keys and links it returns now.

## Part 3 — Files held by id

### 3.1 What is stored, what is handed out

- **Stored** — wherever a file sits (a record field, an activity history
  entry, a composite cell, a list of files): **`{ "id": "<attachment id>" }`**.
- **Handed out** — to pages, forms, the Console, scripts: the same object with
  the file's details added from its row: `id`, `storage_key`, `name`, `mime`,
  `size`, `hash`, and for a photo `thumb_key`, `width`, `height`, `lat`,
  `lng`, `taken_at`. That is today's descriptor plus `id`, so the components
  that show files, the form widgets, the PDF's `photo` helper and scripts
  reading `attrs.before_photo.taken_at` keep working unchanged.

An object is used, not the bare id, because a record field cannot be of type
`file` (`console/…/RecordTypesEditor.tsx:11`) and a hook can write a file onto
an attribute the activity does not declare, so the type is not always known;
the object is recognised by its shape.

**What counts as a file, everywhere below:** an object carrying `id` and
`storage_key` (the handed-out form), or — inside the value of an attribute the
activity declares as `photo` or `file` — any object carrying `id`. An object
holding `id` and nothing a file would hold, anywhere else, is not a file and
is left alone.

### 3.2 Files coming in

- **A submitted run's files, before anything runs.** The server takes each
  file in the captured values (declared photo and file attributes, composite
  cells included), looks its id up **in this operation** in one query of `attachments`,
  refuses the run with "File not found" if any is missing, and replaces each
  with the handed-out form from the row. So the before hook, the after hook,
  the PDF and the entry see the row's details, never the browser's (finding:
  hooks were reading browser-sent `storage_key`s). The same applies to the
  values a hook passes to `addActivity` (Part 4).
- **Writing to the database.** Wherever a record's fields or an entry are
  written — `DatabaseStore`'s record create and update, `appendActivity` /
  `appendHistoryEntry` — every file is written as `{ id }`, and its id must name
  a row of **this operation** ("File not found" otherwise). **Only the
  database write is reduced**: the store's held copy of the record
  (`databaseStore.ts:385`, `:426`) keeps the details, so a hook reading the
  record after its own run's record map still sees them.
- `apps.ts` writes app records and their entries itself (`:168-180`,
  `:204-206`); app records hold no files, so it is left as it is.

### 3.3 Files going out

Every `{ id }` that names a row of the operation gets its details, in one
query of `attachments` per read that holds a file. The places:

- **The store's reads**, all through `hold()` — `findRecord`,
  `getRecordTypeData`, `getRecordsByField`, `queryRecords`
  (`databaseStore.ts:271-349`). This covers hooks, GET answers,
  `scripts.query` and projected rows.
- **`records.list`** rows (`router.ts:1174`).
- **`records.get`** — the record and its activity history (`:1200`), and each
  referenced record's fields and activity history (`:1204`).

An `{ id }` naming nothing is handed out as it is. The build confirms there is
no other way record data leaves the server; the cold test checks each path.

*After the cold test (2026-12-23):* writes also treat a bare `{ id }` as a file
(checked against the operation, committed when an entry holds it) — a hook can
write one; and the message is "File not found" however many are missing.

*As built:* confirmed — the other reads of `records` are app records
(`apps.ts`, `apps.get`'s history), model-save's type check and reference
labels, none handing out a file. A GET's parameters come in as a run's do
(`activities.query`). A record field's members (`context.record.report.name`)
are refused at model save, whatever the field's type — the deferred
descriptor typing; noted, not changed here.

### 3.4 Submitting a form

- **The browser** builds the file value from the presign answer, with the
  row's `id` (`client/src/upload.ts:11`), and submits it as now.
- **The engine's check** (`validateSubmission.ts:243`): a photo or file value
  must be an object carrying an `id`; the other descriptor fields are no longer
  checked there — the server replaces them (3.2). A geopoint is checked as now.

### 3.5 `pending` → `committed`

Saving an entry flips the rows its files name from `pending` to `committed`,
in the same statement (`appendHistoryEntry`, `databaseStore.ts:543`) — by id,
**compared as text and limited to the entry's operation**. A file only on a
record field, in no entry, stays `pending`; every way a file reaches a record
goes through an entry (Part 5's example included).

### 3.6 Download links checked by operation

`files.presignGet` signs a link only when the key is the `storage_key` or
`thumb_key` of a row of the operation in the request. This closes the defect
reported 2026-12-14.

**Unchanged:** photo sizes (keyed by `storage_key`); query filters, which
already refuse reading inside a photo or file field (`dsl/src/queryFilter.ts:34-37`,
`:73-78`). **The reporting copy** (`rpt_attributes`, parked) gets the stored
form — a row `<key>.id` — and is left as it is.

### 3.7 Converting dev data

A script run once on dev (`server/scripts/`, like apps Part 2's), after
migrations 0026–0027:

1. Walk every record's fields and activity history. For each object with a
   `storage_key`: find its `attachments` row by `storage_key`, or make one from
   the object; fill `name`, `thumb_key`, `operation_id` (the record's),
   `added_by` (the entry's author; `"unknown"` for an entry with none, or for
   a value found only in a field with no entry holding it); set `committed`;
   replace the object with `{ id }`. The same file in two places gets one row.
2. Delete every row nothing holds, whatever its status — `pending` orphans and
   `committed` rows whose record was deleted (a delete leaves `attachments` alone,
   `databaseStore.ts:430-441`). Their files stay in storage.
3. Report what it did: rows made, rows filled, values replaced, rows deleted,
   rows still missing a value (must be none).

**Then, in a later commit** — after the script has run on dev — migration
0028 makes `name`, `added_by` and `operation_id` required. It cannot sit in the
same commit: migrations apply on connect, and the script's own connection
would apply 0028 before the script runs (`db/client.ts:58-73`).

**Prod**: its data is cleared, then migrated (`db:migrate`) to 0028.

*As built:* `server/scripts/files-by-id.ts` (dry run by default, `--apply`
writes in one transaction; refuses before 0027; applies no migrations — so
0028 in a later commit is now about order on dev, not the script's
connection). A value already stored as `{ id }` keeps its row; a second run
does nothing. Tested in `test/filesByIdConversion.test.ts`. **Run on dev
2026-12-21:** 33 rows filled, 318 values replaced on 106 records, 14 rows
nothing held deleted (11 pending, 3 committed), none missing a value; a second
run found nothing. 0028 followed in its own commit.

## Part 4 — All-or-nothing runs, and `addActivity`

### 4.1 An activity run is all or nothing

- **Today** a failing after hook undoes only its own changes; the entry and the
  record map's change commit (`engine.ts:596-650`, router
  `AfterHookFailedError` → commit, `router.ts:1339-1345`).
- **Now** a failing after hook fails the run: the router rolls back the whole
  transaction, as for any other failure, and the engine no longer appends the
  entry when the after hook fails.
- **It is the server's guarantee.** The in-memory store (`MemoryAdapter` —
  engine tests, the Console workbench's held records) has no transaction: the
  record map writes to it before the after hook runs (`engine.ts:547`, `:562`).
  There a failed after hook leaves no entry, and the record map's change stays.
  Hooks run there only in the engine's own tests.
- The message stays "<Activity> could not be completed: … Nothing was
  changed." — now true. `AfterHookFailedError` keeps carrying the activity's
  name. When the failure comes from a run a hook started, the reason is given
  once, naming that activity: "Finalise Report could not be completed:
  Inspection Report: … Nothing was changed." — not wrapped twice
  (`engine.ts:56-61`).
- A row written by `services.files.save` (Part 5) is on its own connection and
  stays, `pending`.

### 4.2 `addActivity`

```
let r2 = r.addActivity('<activity id>', { attribute: value, … })
```

**Where it can be called**

- **A method on a record, like `update`**: `context.record.addActivity(…)` or
  on any record a hook holds. **After hooks only**, like every mutation. Not
  on a list of records.
- **Refused on an app's record**, as `update` and `delete` are
  (`bridge.ts:264`).
- **Refused on the in-memory store** ("addActivity runs only on the server"):
  it has no transaction to undo a started run with (the user, 2026-12-21).
  Tested in the server's tests.

**Which activities**

- The activity must be **on the workflow of the record's type** — the check
  the router makes for a person's run (`router.ts:1312-1320`), made here too.
  For a create, the record type is the one whose workflow lists the activity,
  as for a person's create.
- **Refused: a delete activity** ("Delete activities cannot be started from a
  hook — use r.delete()") and **a GET** (it reads; `invoke` runs those). A
  hook deleting a record directly with `r.delete()` is unchanged (the user,
  2026-12-21).
- Update, create and log-only activities run.

**What it does — a person's run, with these differences**

1. **No conditions.** The activity's availability check (`engine.ts:488`) and
   any condition on its workflow item are skipped; attribute conditions (which
   attributes are asked) still apply. No role check — roles are written in
   conditions.
2. **Values.** The hook's values are turned into what a form would submit
   (below), files go through 3.2, then `validateSubmission` checks them —
   required attributes, references, datasources, validation rules.
   **References are not checked against the person's read rules** — the hook
   has already read those records (the user, 2026-12-21). A person's own form
   is checked as today.
3. **The before hook runs.** A `warn()` there does not stop it: the run
   continues and the warning is kept on its entry as an acknowledged one, as
   when a person continues (the user, 2026-12-21). `fail()` fails it.
4. **For a create, `context.record` is null** in its before hook, as in a
   person's create (the user, 2026-12-21); its after hook gets the new record,
   as always.
5. **The record map, then the after hook**, as for any run. Its `queue`d calls
   join the request's, dispatched after the commit.
6. **The entry**, written after its predecessor's (below):

   ```json
   { "id": "<new uuid>", "activityId": "<activity id>",
     "activityName": "<the activity's name>", "author": "automation",
     "predecessorId": "<the causing run's entry id>",
     "timestamp": "<when written>", "capturedAttributes": { … } }
   ```

   `ActivityHistoryEntry` gains `predecessorId`, optional — only automation
   entries carry it.

**It returns the record it ran on** — for a create, the new record — read
fresh after the run, so the hook carries on with it (the user, 2026-12-21).
If the run was on the hook's own record, `context.record` is refreshed too,
so the hook reads what the started run changed (DSL_SPEC §7: a script reads its
own writes).

**Values from a hook into form values.** A person's run takes what a form
sends; a hook holds typed values. Each value becomes what the form would have
sent for that attribute:

| A hook passes | Becomes |
| --- | --- |
| a record or a reference — on its own, in a list, or in a composite cell | its id (the way `update` takes one, `evaluator.ts:2509-2511`) |
| a number, true/false | the text a form sends (`"5"`, `"true"`) — so the entry matches a person's run |
| a date-only value | `YYYY-MM-DD` |
| a date and time | an ISO time, as a form's datetime input sends one |
| a file (handed-out form, or the save's result) | through 3.2 |
| a PDF value | refused, as today (`bridge.ts:118`) |

*Limits (noted after the cold test, 2026-12-23):* two existing platform limits
mean a reference in a list or in a composite cell cannot reach a run today. A
reference attribute set to multiple takes one id only — the submission check
reads the value as a single id (`validateSubmission.ts` ~305–320), for a
person's run as much as a hook's. Model save refuses reference sub-attributes
in a composite ("not supported yet"). The conversion handles both, so they
work once those limits are lifted; lifting them is not part of this spec.

A **sourced attribute** (filled by the form from `context.page.record`) has no
page here: the hook supplies it, or it is blank — a required one fails,
naming it.

**Who.** The entry's author is `"automation"`. The started run's scripts see
the person who caused it as `context.user`.

**No loops.** An activity already running in the chain that led here is
refused ("… is already running"), like `invoke`'s guard (`engine.ts:317-324`).

**Order and time.** The causing run's entry is written first, then the entries
of the runs its hooks started, in the order they were started — through a
chain too (A starts B, B's after hook starts C: A, B, C). Each run **reserves
its place when it starts** and fills it when it ends, so C, which finishes
before B, is still written after B. Its timestamp is **when it is written**
(the user, 2026-12-21), so times read in the activity history's order. The
started run's record changes happen as it runs; only its entry waits.

**Failure.** Any failure in the started run fails the hook that started it, and
so the whole activity run (4.1). Warnings from its after hook are added to the
causing run's result.

**State the engine keeps per run.** The run's system log is one per engine
today and a run replaces it (`engine.ts:226-229`, `:495`); a started run saves
and restores the causing run's log, as `executeQuery` does (`:411-412`, `:465`,
`:475`).

**Model save** (`engine/src/validateModel.ts`, beside `invoke`'s literal-id
check, `:312-350`): the method and its two arguments; a literal activity id
must be on some record type's workflow (not merely in the pool —
`findActivity` needs a workflow, `engine.ts:306-315`), and must not be a
delete or a GET.

**Shown** in the activity history like any entry; **the workbench shows
"Automation"** for the author `"automation"` (`ActivityCard.tsx:100` shows the
first 8 characters of an author id today — a UI fix the user approved
2026-12-21). No other screen change — a link to the predecessor would be a
workbench addition, proposed separately.

**What it takes in the code:**
- dsl — a method on `WriteThroughMutationHost`, a `MutationOp` kind and its
  prepare step on `RecordsMutationHost` (`dsl/src/host.ts:57-125`), the
  validator's knowledge of the method;
- engine — both bridges (`engine/src/bridge.ts:271-391`), with a callback into
  the engine passed to `buildRecordsHost` (`:176`, `:219`) the way `invoke` is;
  the run made callable from inside a run (log saved and restored, entry place
  reserved); the entry id in `ScriptContext` (Part 1); the value conversion
  above; the store method that runs 3.2 for a started run's files (the engine
  has no `attachments`; `WaitingStore`, `store.ts:46-85`);
- server — the store method for 3.2; rollback on a failed after hook.

*As built (2026-12-23):*
- The DSL's method name is case-insensitive like every name (`addactivity`
  matches). It is an optional method on `WriteThroughMutationHost`; the staged
  host has **no** counterpart and no `MutationOp` kind — the staged host is the
  in-memory store's, where the call is refused anyway, so a prepare step would
  never run. The evaluator answers "addActivity runs only on the server".
- Engine: `runActivity` holds the run's chain (entry places, the activities
  running, started runs' warnings, the first started failure); the person's
  run and started runs share `executeRun`; `startActivity` does the checks,
  `toFormValues` (bridge), `store.fillSubmittedFiles`, `validateSubmission`
  without read rules. A failure inside a started run is reported as
  "<started activity>: <reason>" and passed up unchanged however deep the
  chain. `AUTOMATION_AUTHOR` is exported for the workbench and Part 5.
- A date is turned into a form value by the attribute's type (`date` →
  `YYYY-MM-DD`, `datetime` → ISO); with no type, the record write's rule
  (local midnight → date only).
- Tests: `server/test/addActivity.test.ts` (13); the four tests asserting a
  kept entry changed (the three listed below and
  `databaseStore.test.ts` "deleting a referenced parent alone fails").

**Docs and tests that change with Part 4:**
- *Hooks never start another activity* — reversed (BLUEPRINT): CLIENT_TRUST_BOUNDARY
  §1 (`:148-157`), DATA_THROUGH_ACTIVITIES (`:89-92`), engine SPEC (`:267-269`),
  the comment at `engine.ts:296-299`.
- *A failed after hook keeps the entry* — reversed: DSL_SPEC §6–§7, engine SPEC
  (`:306-307`, `:354-358`), server SPEC (`:78-85`), SERVER_DATA_LOADING
  (`:233-234`, `:647`), PDF_SERVICE §6, inspections SPEC (`:938-942`), the
  comment at `client/src/index.ts:1144-1146`.
- Tests asserting the old behaviour: `server/test/databaseStore.test.ts:174-186`,
  `writeBack.test.ts:144-155`, `pdf.test.ts:176-183`.

## Part 5 — `services.files.save(file, attribute, name)`

The server saves a file it made. **Generic**: today the only file a script can
hold is the PDF value from `services.pdf.render`; a later service making
another kind hands it back the same way.

| Argument | Is |
| --- | --- |
| `file` | a file the script holds (today: a PDF value) |
| `attribute` | the key of the attribute the file is for, as text — of type `file` (a photo attribute is refused until a solution needs the server to save a photo; the server would then also make the thumbnail) |
| `name` | the name people see. The file type's extension (`.pdf`) is added first if the name lacks it, ignoring case. |

**Checks**, in this order, each failing the hook with a message naming what
was wrong: a file value; a non-blank name (extension added); a `file`
attribute; its `accept` list, if set, allows the file (the
matcher moves out of `router.ts:285` to be shared); the 20 MB platform limit
and the attribute's `max_size_mb`; the 8 GB storage limit ("Storage limit
reached"); storage configured.

**Steps**: make the storage key (`makeStorageKey`); work out the SHA-256;
**write the attachment, `pending`, on its own connection** (`added_by`
`"automation"`, `operation_id` the run's); write the bytes to storage; return
the file as handed out (3.1). On Postgres the run's transaction sees the row
(read committed), so 3.2's check passes.

**Where only one connection exists** — PGlite, used by the tests and by local
dev without `DATABASE_URL` (`db/client.ts`) — a second connection would wait
on the run's own transaction for ever. There **every database call the save
makes** — the storage-limit sum (`usedStorageBytes`, `host.ts:214`) and the row
— goes through the run's connection (`store.connection`, as `pdf` reads
templates, `host.ts:185-187`), and a failed run takes the row with it.
Accepted: neither holds real files.

**Flags**: `kind: 'effect'`, `neverQueued`, `takesPdf` (its only holder).
**Registered on the server in both lists** — the one activity runs use
(`loadOperationHost`, `host.ts:191`) and the one model save validates with
(`host.ts:711`). The check scripts (`scripts/check-model.ts:32`,
`check-query-filters.ts:44`) gain `files` and the missing `pdf`.

*As built (2026-12-23):* `server/src/services/files.ts`. The database calls go
through a `connection()` given at registration: the base database on Postgres,
the run's (`store.connection`) where `hasOneConnection(db)` — PGlite, marked
in `createDb`. The accept matcher moved to `server/src/files.ts`
(`matchesAccept`). The file kind decides the mime and extension
(`application/pdf`, `.pdf`). Tests: `server/test/filesSave.test.ts` (16) —
Finalise end to end, the extension, field-only stays `pending`, PGlite's
failed run takes the row (the bytes stay), every check, model save. Noticed,
not changed: a `files.save` in a before hook is refused at save with the
validator's existing wording for effects there, "queue … in the after hook",
which reads oddly for a never-queued service (`pdf.render` gets the same).

### Finalise Report with all five parts

```
let pdf = services.pdf.render('tpl_pre_purchase_inspection_report', data)
let file = services.files.save(pdf, 'report', context.record.job_no + ' inspection report.pdf')
context.record.addActivity('act_report_jobs', { report: file })
context.record.update({ status: 'Report Ready' })
```

(Illustrative — the Inspection Report activity and its attributes are settled
with inspections Part 2.) Inspection Report is an update activity on the job
with one attribute, `report` (type `file`), hidden from people by a `false`
condition (*Rulings*). Its
record map puts the file on the job's `report` field (exact-key mapping); its
entry holds the file, so saving the run commits the row. **Mind the mapping:**
an Inspection Report attribute named `status` would overwrite the job's status.
If anything fails, nothing lands on the job and the row stays `pending`.

## 6. Time and failure

- The save adds one storage write of the file, a few MB for a report
  (estimated), inside the activity run, on top of the PDF service's time
  (PDF_SERVICE §6). `packages/server/vercel.json` sets no `maxDuration`; the
  function time limit is still **to confirm** against the worst case.
- Any failure: nothing of the activity run is kept (4.1); the row stays
  `pending`; "<Activity> could not be completed: … Nothing was changed."

## 7. Changes by package, by part

| Part | engine | dsl | server | client / page-runtime / workbench / console | docs |
| --- | --- | --- | --- | --- | --- |
| 1 | entry `id`; made at run start; in `ScriptContext`; GET entry | — | 0026; apps.ts entries | — | engine SPEC; GLOSSARY *activity history entry* |
| 2 | — | — | 0027; presign fills and returns | client: presign answer carries `id` | ATTRIBUTE_TYPES §8 |
| 3 | submission check | — | files in (run values, writes), files out (store reads, `records` routes); flip by id; presignGet check; conversion script; 0028 in a later commit | upload builds value with `id`; widgets, Photos, ActivityCard, RecordDetails unchanged (checked) | ATTRIBUTE_TYPES §4, §6, §8, §9; server SPEC |
| 4 | no entry on a failed after hook; `predecessorId`; run callable from a run (log saved, place reserved, conditions skipped, warnings accepted); value conversion; workflow check; return + refresh; loop guard; literal-id check | `addActivity` op on both mutation hosts; validator | rollback on a failed after hook; store method for 3.2; tests changed | workbench: "Automation" author | the list at the end of 4.2 |
| 5 | — | — | `services/files.ts`; own connection (PGlite: run's); both registrations; check scripts; shared accept matcher | — | server SPEC *files*; PDF_SERVICE *Not in this spec*; BLUEPRINT built list |

Each part: build, tests, its SPECs in the same commit. Cold tests after Part 3
and after Part 5.

## 8. Names

All approved (see *Rulings*); none waiting.

## 9. Decided while writing — check these

Claude's calls, not discussed:

- **Files in a submitted run are replaced with the row's details before any
  script runs** (3.2) — so hooks never see browser-sent details.
- **Details from the row, never from the browser** — a tightening; today the
  browser's descriptor is stored as sent.
- **A file only on a field stays `pending`** (3.5).
- **The started run's scripts see the person as `context.user`**; only the
  entry's author is `"automation"` (4.2).
- **Values passed to `addActivity` become what a form would send** — the
  table in 4.2; a sourced attribute is the hook's to supply.
- **A GET is refused through `addActivity`**, like a delete (4.2).
- **`context.record` is refreshed** after `addActivity` on the hook's own
  record (4.2).
- **A started run's failure is reported once**, naming the started activity
  (4.1); its after-hook warnings join the causing run's result (4.2).
- **On the in-memory store a failed after hook leaves no entry but keeps the
  record map's change** (4.1) — tests only.
- **PGlite: every database call of the save goes through the run's
  connection** (Part 5).
- **Conversion deletes every row nothing holds**, committed ones included;
  their files stay (3.7).

## Not in this spec

- **The cleanup** of `pending` rows and their files — later (BLUEPRINT).
- **Errors in automation no person is watching** — decided when that is built
  (BLUEPRINT).
- **Repeating composites** — deferred; a file in a repeating row needs nothing
  more here, since the id sits wherever the value sits.
- **Saving a photo the server made** — later (Part 5).
- **The file-open page component** — its own piece.
- **Showing the predecessor link** in the workbench — a proposal, if wanted.
- **The reporting copy's shape** (repeated rows for a list's values, the
  user's view 2026-12-18) — when reporting is taken up.
- **Emailing a saved file** — the email spec.
- **What still happens in the browser** — the Console workbench's in-memory
  store and the rest: the user wants it revisited later, nothing decided now
  (2026-12-21).
