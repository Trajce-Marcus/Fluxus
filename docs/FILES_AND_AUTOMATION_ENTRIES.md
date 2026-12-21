# Files and automation entries — spec

**Status: DRAFT 2026-12-18, revised 2026-12-21** with the cold review's
findings and the user's answers to them. Not built. Part 4's second cold
review is back (2026-12-21); its findings are being decided. Direction: BLUEPRINT
*Files and automation entries* (agreed 2026-12-18, revised 2026-12-21). It
replaced the first file save spec (SERVER_FILE_SAVE, 083f402, deleted). First
user: inspections Part 2, Finalise Report (`solutions/inspections/docs/SPEC.md`).

## What this adds, in one paragraph

Every stored file — photo, PDF, anything — gets one row in the uploads
ledger (`attachments`) holding its details, and an attribute holding a file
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
  hooks and record map included; no check on which kind of activity, a wrong
  one is a setup error and surfaces as one. Reverses the blueprint's "not
  running the activity" (2026-12-18).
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
- **Built in parts**: entry ids → the ledger's columns → files held by id →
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

## Part 2 — The uploads ledger's new columns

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
  cells included), looks its id up **in this operation** in one ledger query,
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
ledger query per read that holds a file. The places:

- **The store's reads**, all through `hold()` — `findRecord`,
  `getRecordTypeData`, `getRecordsByField`, `queryRecords`
  (`databaseStore.ts:271-349`). This covers hooks, GET answers,
  `scripts.query` and projected rows.
- **`records.list`** rows (`router.ts:1174`).
- **`records.get`** — the record and its activity history (`:1200`), and each
  referenced record's fields and activity history (`:1204`).

An `{ id }` naming nothing is handed out as it is. The build confirms there is
no other way record data leaves the server; the cold test checks each path.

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
   `committed` rows whose record was deleted (a delete leaves the ledger alone,
   `databaseStore.ts:430-441`). Their files stay in storage.
3. Report what it did: rows made, rows filled, values replaced, rows deleted,
   rows still missing a value (must be none).

**Then, in a later commit** — after the script has run on dev — migration
0028 makes `name`, `added_by` and `operation_id` required. It cannot sit in the
same commit: migrations apply on connect, and the script's own connection
would apply 0028 before the script runs (`db/client.ts:58-73`).

**Prod**: its data is cleared, then migrated (`db:migrate`) to 0028.

## Part 4 — All-or-nothing runs, and `addActivity`

### 4.1 An activity run is all or nothing

- **Today** a failing after hook undoes only its own changes; the entry and the
  record map's change commit (`engine.ts:596-650`, router
  `AfterHookFailedError` → commit, `router.ts:1339-1345`).
- **Now** a failing after hook fails the run: the router rolls back the whole
  transaction, as for any other failure. The engine no longer appends the
  entry when the after hook fails, on any store (a staging store keeps
  nothing).
- The message stays "<Activity> could not be completed: … Nothing was
  changed." — now true. `AfterHookFailedError` keeps carrying the activity's
  name for it.
- A row written by `services.files.save` (Part 5) is on its own connection and
  stays, `pending`.
- DSL_SPEC §6–§7, engine SPEC, server SPEC (lines 78-85) and PDF_SERVICE §6
  change with it.

### 4.2 `addActivity`

```
r.addActivity('<activity id>', { attribute: value, … })
```

- **A method on a record, like `update`**: `context.record.addActivity(…)` or
  on any record a hook holds. **After hooks only**, like every mutation.
  Refused on an app's record, as `update` and `delete` are (`bridge.ts:264`).
  Not on a list of records.
- **It runs the activity on that record as a person's run does**: the values
  are prepared as a submission's (below), checked like a submission, then the
  before hook, the record map, the after hook, and the entry. What each kind
  does is the engine's ordinary behaviour; **no check on the kind** — naming a
  create or delete activity does what that kind does, and a mistake surfaces
  as an error.
- **The entry it writes:**

  ```json
  { "id": "<new uuid>", "activityId": "<activity id>",
    "activityName": "<the activity's name>", "author": "automation",
    "predecessorId": "<the causing run's entry id>",
    "timestamp": "…", "capturedAttributes": { … } }
  ```

  `ActivityHistoryEntry` gains `predecessorId`, optional — only automation
  entries carry it.
- **The values.** A hook passes typed values; a run takes form values. They are
  turned into form values the way hook-written attributes are serialised for
  an entry (`serializeFields`, `engine/src/bridge.ts`), files go through 3.2,
  then `validateSubmission` checks them as it checks a form — required
  attributes, references, datasources and validation rules of the target
  activity. **Conditions are skipped** — the activity's availability check
  (`engine.ts:488`) and any condition on its workflow item; attribute
  conditions (which attributes are asked) still apply. Gaps the build finds between a hook's values and a
  form's (a record passed where a reference id is wanted, say) are listed
  and decided before building, not worked around.
- **Who.** The entry's author is `"automation"`. The run's scripts see the
  person who caused it as `context.user` — the same as the causing run's hooks.
  **No role check**: the person ran the activity that caused it.
- **No loops.** An activity already running in the chain that led here is
  refused ("… is already running"), like `invoke`'s guard (`engine.ts:317-324`).
- **Order.** The causing run's entry is written first, then the entries of the
  runs its hooks started, in the order they were started. The started run's
  record changes happen as it runs; its entry is held and written after its
  predecessor's.
- **Failure.** Any failure in the started run fails the hook that started it,
  and so the whole activity run (4.1).
- **On a write-through store** (the server's) the started run's writes land
  inside the same transaction. **On a staging store** they are staged with the
  other mutations.
- **Model save** checks the method, its two arguments, and that a literal
  activity id exists in the pool — in `engine/src/validateModel.ts`, beside the
  check for `invoke`'s literal ids (`:312-350`).
- **What it takes in the code** (finding): a method on
  `WriteThroughMutationHost`, a `MutationOp` kind and its prepare step on
  `RecordsMutationHost` (`dsl/src/host.ts:57-125`), both bridges
  (`engine/src/bridge.ts:271-391`), the entry id in `ScriptContext` (Part 1),
  and the engine's run made callable from inside a run.
- **Hidden from people** by a `false` condition (see *Rulings*); the started
  run skips it.
- **Shown** in the activity history like any entry; **the workbench shows
  "Automation"** for the author `"automation"` (`ActivityCard.tsx:100` shows the
  first 8 characters of an author id today). No other screen change — a link to
  the predecessor would be a workbench addition, proposed separately.

## Part 5 — `services.files.save(file, attribute, name)`

The server saves a file it made. **Generic**: today the only file a script can
hold is the PDF value from `services.pdf.render`; a later service making
another kind hands it back the same way.

| Argument | Is |
| --- | --- |
| `file` | a file the script holds (today: a PDF value) |
| `attribute` | the key of the pool attribute the file is for, as text — of type `file` (a photo attribute is refused until a solution needs the server to save a photo; the server would then also make the thumbnail) |
| `name` | the name people see. The file type's extension (`.pdf`) is added first if the name lacks it, ignoring case. |

**Checks**, in this order, each failing the hook with a message naming what
was wrong: a file value; a non-blank name (extension added); a `file`
attribute in the pool; its `accept` list, if set, allows the file (the
matcher moves out of `router.ts:285` to be shared); the 20 MB platform limit
and the attribute's `max_size_mb`; the 8 GB storage limit ("Storage limit
reached"); storage configured.

**Steps**: make the storage key (`makeStorageKey`); work out the SHA-256;
**write the ledger row, `pending`, on its own connection** (`added_by`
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
| 4 | all-or-nothing; `predecessorId`; run callable from a run; order; loop guard; literal-id check | `addActivity` op on both mutation hosts; validator | rollback on a failed after hook | workbench: "Automation" author | DSL_SPEC §4.3, §6, §7; engine SPEC; server SPEC; PDF_SERVICE §6 |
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
- **Values passed to `addActivity` go through the form path** (4.2); gaps are
  listed before building.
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
