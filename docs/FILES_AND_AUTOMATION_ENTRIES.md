# Files and automation entries — spec

**Status: DRAFT 2026-12-18. Not built.** The two names in §8 wait for the
user's OK, then a cold review. Direction: BLUEPRINT *Files and automation
entries* (agreed 2026-12-18, 6a1e444). It replaces the first file save spec
(SERVER_FILE_SAVE, 083f402, deleted). First user: inspections Part 2,
Finalise Report (`solutions/inspections/docs/SPEC.md`).

## What this adds, in one paragraph

Every stored file — photo, PDF, anything — gets one row in the uploads
ledger (`attachments`) holding its details, and an attribute holding a file
holds only that row's id. The row starts `pending` and turns `committed` when
an activity history entry holding its id is saved; a row left `pending` is
what a later cleanup removes. Activity history entries get an id of their
own. A hook can write an activity history entry of its own for automated
data capture (`addActivity`), marked as automation and linked to the entry
that caused it. The server can save a file it made (`services.files.save`).
Together they let Finalise Report make the report PDF, save it, record an
Inspection Report entry on the job, and point the job's `report` field at it.

## Rulings this spec rests on

All the user's, 2026-12-18, unless dated otherwise:

- **The blueprint section** *Files and automation entries*: one table for
  every file; attributes hold the id; `pending` → `committed` when an entry
  holding the id is saved; `pending` rows are cleaned up later; the row is
  written outside the activity run's transaction; showing a file looks it up;
  the download check by operation; the reversal of July's by-value descriptor.
- **Names approved:** `attachments` columns `id` (uuid), `name`, `thumb_key`,
  `added_by`, `operation_id`; the entry's `id`; `predecessorId`; author
  `"automation"`; `context.record.addActivity(…)`. From 2026-12-17:
  `services.files.save` with arguments `file`, `attribute`, `name`.
- **Hooks are where automation records what it captured** — on the current
  activity run's own entry (`attributes.x = …`, built) or as an entry of its
  own (`addActivity`).
- **The job keeps a `report` field**, set by the hook as its last step, for
  convenience; the Inspection Report entries keep every report made.
- **Built in parts**, one spec: entry ids → the ledger's columns → files held
  by id → `addActivity` → the file save.
- **Existing dev data is converted, not cleared** — the conversion tests the
  design. Rewriting dev activity history for it is acceptable: "History is
  never edited" does not apply to dev data. **Prod's data is cleared** before
  this reaches it; prod is not in use yet.

## Part 1 — Activity history entries get an id

- **`ActivityHistoryEntry` gains `id`**: a uuid, made when the entry is made,
  never changed (`engine/src/types.ts:443`).
- **Every place that makes an entry sets it** — there are four: an activity
  run's entry (`engine.ts:643`), a GET's light entry (`engine.ts:445`), and the
  Console's two kinds of app entries (`server/src/apps.ts:184`, `:209`).
- **An activity run's entry id is made at the start of the run**, not when
  the entry is written, so the hooks can know it: `addActivity` (Part 4) puts
  it in `predecessorId`. It reaches the hooks through the script context; it
  is not something a script reads (no new root, no new `context` field).
- **Existing entries get one** — migration 0026, plain SQL: each element of
  every record's `activity_history` without an `id` gets
  `gen_random_uuid()`. It runs on every database on connect, prod included;
  it changes no content.
- Nothing shows the id yet.

## Part 2 — The uploads ledger's new columns

Migration 0027 on `attachments` (`server/src/db/schema.ts:501`):

| Column | Change |
| --- | --- |
| `id` | bigserial → **uuid**, `gen_random_uuid()` by default. Nothing points at the old ids. |
| `name` | **new**, text — the file name people see |
| `thumb_key` | **new**, text — photos only |
| `added_by` | **new**, text — the user's id, or `"automation"` |
| `operation_id` | **new**, text — the operation the file belongs to |

The new columns are nullable here; Part 3's conversion fills them and then
makes `name`, `added_by` and `operation_id` required.

**`files.presignUpload` fills them** (`router.ts:1035`): the name it is
given, the thumbnail key it makes for a photo, the signed-in user's id, the
operation the upload is for (already an input). It **returns the row's id**
beside the keys and links it returns now.

## Part 3 — Files held by id

### 3.1 What is stored, what is handed out

- **Stored** — wherever a file sits (a record field, an activity history
  entry, a composite cell, a list of files): **`{ "id": "<attachment id>" }`**.
- **Handed out** — to pages, forms, the Console, scripts: the same object
  with the file's details added from its row: `id`, `storage_key`, `name`,
  `mime`, `size`, `hash`, and for a photo `thumb_key`, `width`, `height`,
  `lat`, `lng`, `taken_at`. That is today's descriptor plus `id`, so the
  components that show files, the form widgets, the PDF's `photo` helper and
  scripts reading `attrs.before_photo.taken_at` keep working unchanged.

**Why an object holding the id, not the bare id** (§9): a record field cannot
be of type `file` (`console/…/RecordTypesEditor.tsx:11`), and a hook can write
a file onto an attribute the activity does not declare, so the type is not
always known. An object with an `id` and nothing else is recognised by its
shape, the way the ledger already finds `storage_key` today
(`databaseStore.ts:652`).

### 3.2 Where the server turns one into the other

The server is the only writer, so this happens in one place on each side:

- **Writing** — `DatabaseStore`, wherever a record's fields or an entry are
  written (creating and updating a record, appending an entry): every object
  carrying `id` and `storage_key` is reduced to `{ id }`. A reduced id must
  name a row of **this operation**; one that does not refuses the write with
  "File not found". A file's details sent by the browser are never stored —
  they come from the row.
- **Handing out** — every path that hands record data out of the server:
  the store's record reads (which scripts and hooks see), record queries
  (`recordQuery.ts`, which select from `custom_fields` directly), GET results,
  and the `records` routes. Every `{ id }` that names a row of the operation
  is given its details, in **one ledger query per request step**, not one per
  file. An `{ id }` naming nothing is handed out as it is.

The build lists every such path; the cold test checks each.

### 3.3 Submitting a form

- **The browser** builds the file value from the presign answer, with the
  row's `id` (`client/src/upload.ts:11`), and submits it as now.
- **The engine's check** (`validateSubmission.ts:243`): a photo or file value
  must be an object carrying an `id`; the other descriptor fields are no
  longer checked there, because they are not trusted — the row is. A geopoint
  is checked as now.

### 3.4 `pending` → `committed`

Saving an entry flips the rows its file ids name from `pending` to
`committed`, in the same statement (`appendHistoryEntry`,
`databaseStore.ts:543`) — by `id` instead of `storage_key`. A file only on a
record field, in no entry, stays `pending`: the cleanup would remove it.
Today nothing does that, and every way a person puts a file on a record goes
through an entry; a hook that only `update`s a field with a file must also
put it on an entry (Part 5's example does).

### 3.5 Download links checked by operation

`files.presignGet` signs a link only when the key is the `storage_key` or
`thumb_key` of a row of the operation in the request. This closes the defect
reported 2026-12-14 (a link signed for anyone admitted to any operation of
the solution).

### 3.6 What else reads stored files

- **The reporting copy** (`rpt_attributes`, parked) now gets the stored form:
  a row `<key>.id`, not the details. Left as it is.
- **Query filters on a file's details** (`photo.taken_at > …`) no longer find
  anything — the details are not in the record. None are known; the
  conversion script reports any it finds in the model.
- **Photo sizes** are keyed by `storage_key` and are unchanged.

### 3.7 Converting dev data

A script run once on dev (`server/scripts/`, like apps Part 2's), after
migrations 0026–0027:

1. Walk every record's fields and activity history. For each object with a
   `storage_key`: find its `attachments` row by `storage_key`, or make one from
   the object; fill `name`, `thumb_key`, `operation_id` (the record's),
   `added_by` (the entry's author; for a value found only in a field, the
   author of the earliest entry holding that key, else `"unknown"`); set
   `committed`; replace the object with `{ id }`. The same file in two places
   gets one row and one id.
2. Delete `pending` rows nothing holds — dev orphans. Their files stay in
   storage.
3. Make `name`, `added_by`, `operation_id` required (migration 0028, written
   to run after the script; prod is cleared first).
4. Report what it did: rows made, rows filled, values replaced, rows deleted.

**Prod**: its data is cleared before these migrations reach it.

## Part 4 — `addActivity`: automation entries

```
r.addActivity('<activity id>', { attribute: value, … })
```

- **A method on a record, like `update`** — `context.record.addActivity(…)`,
  or on any record the hook holds. **After hooks only**, like every mutation.
- **It adds one activity history entry to that record** for the named
  activity:

  ```json
  { "id": "<new uuid>", "activityId": "<activity id>",
    "activityName": "<the activity's name>", "author": "automation",
    "predecessorId": "<the current activity run's entry id>",
    "timestamp": "…", "capturedAttributes": { … } }
  ```

- **`ActivityHistoryEntry` gains `predecessorId`**, optional — only automation
  entries carry it.
- **The activity** must be one of the solution's activities, on the workflow
  of the record's type. It is offered to no one because no app lists it — the
  way activities are offered today, nothing new.
- **The attributes are checked like a submitted form's**: every key one the
  activity declares, required ones present, values of their type, files as in
  Part 3. A failure fails the hook, naming the attribute.
- **It changes no field of the record** (the record map does not run; `update`
  does that) and **runs no gates, roles or hooks** — it records, it does not
  run the activity.
- **On a write-through store (the server's)** it is written as it happens,
  inside the hook's undo point, so it is undone if the hook fails. On a
  staging store it is staged with the other mutations.
- **The hook's undo point must be open before it** — the evaluator opens it at
  the hook's first record write today (`evaluator.ts:2374-2379`), and
  `addActivity` is one.
- **Validation at model save** — the method is known, takes two arguments,
  and a literal activity id must exist in the pool.
- **Shown** in the activity history like any entry, with "Automation" as the
  author. Nothing else on screen changes — a link to the predecessor would be
  a workbench addition, proposed separately.

## Part 5 — `services.files.save(file, attribute, name)`

The server saves a file it made. **Generic**: today the only file a script
can hold is the PDF value from `services.pdf.render`; a later service making
another kind hands it back the same way.

| Argument | Is |
| --- | --- |
| `file` | a file the script holds (today: a PDF value) |
| `attribute` | the key of the pool attribute the file is for, as text — of type `file` (a photo attribute is refused until a solution needs the server to save a photo; the server would then also make the thumbnail) |
| `name` | the name people see. The file type's extension (`.pdf`) is added first if the name lacks it, ignoring case. |

**Checks**, each failing the hook with a message naming what was wrong:
a file value; a non-blank name; a `file` attribute in the pool; its `accept`
list, if set, allows the file's type; the 20 MB platform limit and the
attribute's `max_size_mb`; the 8 GB storage limit ("Storage limit reached");
storage configured.

**Steps**: make the storage key (`makeStorageKey`); work out the SHA-256;
**write the ledger row, `pending`, on its own connection** so it stays
whatever happens to the activity run (`added_by` `"automation"`,
`operation_id` the run's); write the bytes to storage; **return the file
value as handed out** (Part 3.1).

**Where only one connection exists** — PGlite, used by the tests and by local
dev without `DATABASE_URL` (`db/client.ts`) — a second connection would wait
on the run's own transaction for ever. There the row is written in the run's
transaction instead, and a failed run takes it with it. Accepted: neither
holds real files.

**Flags**: `kind: 'effect'`, `neverQueued`, `takesPdf` (its only holder).
**Registered on the server in both lists** — the one activity runs use
(`loadOperationHost`, `host.ts:191`) and the one model save validates with
(`host.ts:711`). The check scripts (`scripts/check-model.ts:32`,
`check-query-filters.ts:44`) gain `files` and the missing `pdf`.

### Finalise Report with all five parts

```
let pdf = services.pdf.render('tpl_pre_purchase_inspection_report', data)
let file = services.files.save(pdf, 'report_file', context.record.job_no + ' inspection report.pdf')
context.record.addActivity('act_report_jobs', { status: 'Created', report_file: file })
context.record.update({ report: file, status: 'Report Ready' })
```

(Illustrative — names of the Inspection Report activity and its attributes
are settled with inspections Part 2.) The Inspection Report entry holds the
file's id, so saving it commits the row; the job's `report` field holds the
same id. If anything fails, the hook is undone, nothing lands on the job,
and the row stays `pending`.

## 6. Time and failure

- The save adds one storage write of the file, a few MB for a report
  (estimated), inside the activity run, on top of the PDF service's time
  (PDF_SERVICE §6). `packages/server/vercel.json` sets no `maxDuration`; the
  function time limit is still **to confirm** against the worst case.
- A failed hook leaves the activity run's own entry (the activity is
  recorded), with none of the hook's changes, and "<Activity> could not be
  completed: … Nothing was changed."

## 7. Changes by package, by part

| Part | engine | dsl | server | client / page-runtime / workbench / console | docs |
| --- | --- | --- | --- | --- | --- |
| 1 | entry `id`; made at run start; GET entry | — | 0026; apps.ts entries | — | engine SPEC, GLOSSARY *activity history entry* |
| 2 | — | — | 0027; presign fills and returns | client: presign answer carries `id` | ATTRIBUTE_TYPES §8 |
| 3 | submission check | — | reduce on write, add details on hand-out; flip by id; presignGet check; conversion script; 0028 | upload builds value with `id`; widgets, Photos, ActivityCard, RecordDetails unchanged (checked) | ATTRIBUTE_TYPES §4, §6, §8; server SPEC |
| 4 | `predecessorId`; append for automation | `addActivity` method, validation, undo point | store append inside savepoint | workbench shows "Automation" as author | DSL_SPEC §4.3, §6, §7; engine SPEC |
| 5 | — | — | `services/files.ts`, both registrations, check scripts | — | server SPEC *files*; PDF_SERVICE §6, *Not in this spec*; BLUEPRINT built list |

Each part: build, tests, its SPECs in the same commit, then a cold test
before the next part.

## 8. Names — proposed, waiting for the user's OK

- **The stored form `{ "id": … }`** — the key is `id`, the same name as the
  ledger's column it holds (§9 for the trade).
- **`report_file`** in the example is illustrative only, not proposed.

Approved earlier: see *Rulings*.

## 9. Decided while writing — check these

Claude's calls, not discussed:

- **Stored as an object holding the id, handed out with the details added**
  (Part 3.1). The alternative — the bare id, with every reader looking it up
  — changes every component, script and template that reads a file. The
  key `id` could be mistaken for a file if a hook writes `{ id: … }` holding
  something else; it is then handed out unchanged, because no row matches.
- **Details from the row, never from the browser** (Part 3.2–3.3) — a
  tightening: today the browser's descriptor is stored as sent.
- **A file only on a field stays `pending`** (Part 3.4) — the rule needs an
  entry to commit a file.
- **The run's entry id is made at its start** (Part 1).
- **`addActivity` requires the activity on the record type's workflow**, and
  checks attributes like a form (Part 4).
- **PGlite writes the row inside the transaction** (Part 5).
- **Orphan dev rows are deleted by the conversion**; their files stay.

## Not in this spec

- **The cleanup** of `pending` rows and their files — later (BLUEPRINT).
- **Repeating composites** — deferred; a file in a repeating row needs
  nothing more here, since the id sits wherever the value sits.
- **Saving a photo the server made** — later (Part 5).
- **The file-open page component** — its own piece.
- **Showing `predecessorId`** in the workbench — a proposal, if wanted.
- **The reporting copy's shape** (repeated rows for a list's values, the
  user's view 2026-12-18) — when reporting is taken up.
- **Emailing a saved file** — the email spec.
