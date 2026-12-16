# Server-side file save — spec

**Status: DRAFT 2026-12-17. Not built.** Names approved (§9); sent for a
cold review the same day. Direction: BLUEPRINT *Documents and email* ("A
service can save a file onto a record from the server"). First user:
inspections Part 2, Finalise Report (`solutions/inspections/docs/SPEC.md`),
saving the report PDF that the PDF service (`docs/PDF_SERVICE.md`) makes.

## What this adds, in one paragraph

**A generic file save, for files the server made.** An after hook passes a
file it holds to `services.files.save(file, attribute, name)`. The service
checks the file against the named file attribute, writes it from our server
to storage, adds a row to the uploads ledger, and returns an ordinary **file
descriptor**, the same shape a browser upload produces. The hook puts that
descriptor on the record with `update`, as it would any other value, and on
the activity's history entry so the history links to that copy. Nothing
else changes: reading, showing and opening the file work as they do for an
uploaded one. **The only file a script can hold today is a PDF**, from
`services.pdf.render`. A later service that makes another kind of file (a
CSV export, say) hands it back the same way, and `save` takes it unchanged.

## Rulings this spec rests on

- **The save runs in the after hook. The hook waits for it, and it is never
  `queue`d and never left for a later job** (inspections SPEC, 2026-11-23,
  confirmed by the user 2026-12-17 when asked whether a cron job would be
  better). Anything that runs later lets the job reach Report Ready with no
  PDF. A failed save fails the hook, so the job stays Inspected.
- **A new report replaces the earlier one on the record. The earlier one
  stays in storage**, because the history links to it and it is what the
  customer was sent (PDF_SERVICE, rulings 6).
- **A file left behind by a failed activity run is accepted.** **A cleanup
  of stored files nothing points to is to be built later** (BLUEPRINT,
  2026-12-14).
- **Uploads never pass through our server; the server may write a file it
  made itself** — the rule as restated in ATTRIBUTE_TYPES_FILES_SCALARS §6.
  The server already writes photo sizes to storage (PDF_SERVICE §4).
- The user agreed to the playback on 2026-12-17: render → save → descriptor
  → the hook sets the attribute → the earlier file stays in storage → strays
  on failure. The same day the user asked for the save to be generic, not
  PDF-only, with a note on photos (§6).

## 1. The call

```
services.files.save(file, attribute, name)
```

| Argument | Is |
| --- | --- |
| `file` | a file the script holds. Today that can only be a PDF value, from `services.pdf.render`. |
| `attribute` | the key of the file attribute the file is for, as text (`'report'`). The checks in §2 are made against it, as `files.presignUpload` does for a browser upload. |
| `name` | the file's name as people will see it (`'J-0009 inspection report.pdf'`). If the name does not already end with the extension for the file's type, that extension is added (`.pdf` for a PDF). |

**The file's type comes from the file, not from the script.** A PDF value is
`application/pdf`. Each later kind of file a script can hold carries its own
type.

**It returns a file descriptor:** `storage_key`, `name`, `mime`, `size`
(bytes), `hash` (SHA-256, hex). These are the file fields of
ATTRIBUTE_TYPES_FILES_SCALARS §4. There are no photo fields (§6).

**Its flags:** `kind: 'effect'` (it does something to the world, so after
hooks only), `neverQueued` (its result is the whole point; a queued call runs
after the activity run, where nothing could use the descriptor), and
`takesPdf`. **It is the only function with `takesPdf`.** The flag was built
for it in the PDF service (DSL_SPEC §7a), and the evaluator already refuses a
PDF everywhere else. When a second kind of file exists, the flag and the
value become general (§9). The validator's "prefer `queue`" warning on a
waiting effect call stays, as it does for `render`.

**Only the server registers it,** beside `services.pdf`. The browser's
evaluator never holds a file value.

## 2. What it checks — any failure fails the hook

In this order, each with a message that names what was wrong:

1. `file` is a file the script holds (today: a PDF value).
2. `name` is non-blank text.
3. `attribute` names an attribute in the solution's attribute pool, of type
   **`file`**. **A photo attribute is refused** (§6).
4. If the attribute's `accept` list is set, it allows the file's type, by
   MIME or extension. This uses the same `accept` rule presign uses
   (`router.ts:285`, moved so both share it).
5. The size is within the **platform limit** (20 MB, `PLATFORM_MAX_BYTES`)
   and the attribute's **`max_size_mb`**, if set.
6. **The storage limit:** the ledger's total size plus this file stays under
   `ENV_FUSE_BYTES` (8 GB). Otherwise the message is "Storage limit reached".
   That is the same check and wording as an upload.
7. Storage is configured (`FLUXUS_R2_*`).

**Not checked:** which record or which field the descriptor ends up on.
That is the script's decision, as everything a hook writes is. The attribute
argument is there so the file is held to that attribute's limits. It does
not tie the descriptor to the attribute. `max_count` on a list attribute is
not checked either: the script builds the list.

## 3. What it does

1. Check (§2).
2. Work out the SHA-256 of the bytes.
3. Make a storage key the way uploads do (`makeStorageKey`:
   `<yyyy>/<mm>/<uuid>/<sanitised name>`).
4. **Add a ledger row with status `committed`** (§5) through the store's
   connection. Inside an activity run that connection is the run's
   transaction, and inside the after hook it is the hook's savepoint.
5. Write the bytes to storage at that key (`blob.write`, with the file's
   type).
6. Return the descriptor.

## 4. Putting it on the record

Today a hook changes a field of its own record with
`context.record.update({…})`, and that change **does not appear in the
history entry**. Only what the hook writes onto `attributes` does (engine
SPEC, *Hook-written attributes*). The rule that the history links to each
report (PDF_SERVICE, ruling 6) therefore needs both lines:

```
let pdf = services.pdf.render('tpl_pre_purchase_inspection_report', data)
let report = services.files.save(pdf, 'report', context.record.job_no + ' inspection report.pdf')
context.record.update({ report: report, status: 'Report Ready' })
attributes.report = report    // the history entry keeps this copy
```

(Illustrative; the real hook is written with inspections Part 2.)

The `update` replaces the earlier descriptor on the job. The earlier entry in
the history still carries the earlier one, and the file itself stays in
storage.

**This is a gap, not a design** (§10): a hook's change to its own record
leaving no trace in history is the "hook history" item, kept but deferred
(BLUEPRINT, 2026-11-08). Until that is built, the second line is how a
solution keeps the link.

## 5. The uploads ledger

**The row is written inside the activity run's transaction, already
`committed`.**

- **Why inside:** a second connection outside the transaction would let the
  row survive a rollback, but the tests run on PGlite, which serves one
  transaction at a time (`server/docs/SPEC.md:89-91`). A statement outside
  the open transaction would wait on it forever.
- **Why `committed` at once:** the row only exists if the activity run
  committed, because a failed hook or request removes it. A `pending` row is
  what the later cleanup is meant to delete (ATTRIBUTE_TYPES_FILES_SCALARS
  §8: "orphans are rows still `pending` after N days"). A file a record
  points to must never look like one. For a browser upload the row turns
  `committed` only when a history entry names the file
  (`appendHistoryEntry`). A hook that does only the `update` in §4 would
  leave a server-saved file `pending` for good.
- **The cost:** a file saved by an activity run that then fails is in
  storage **with no ledger row**. This corrects PDF_SERVICE §6, which said
  the ledger would show it as never committed. The later cleanup has to find
  such files by listing storage against the ledger, not by reading the
  ledger alone. The ledger was always meant to be rebuildable from a storage
  listing. A script that saves a file and never puts it on a record leaves a
  `committed` row for a file nothing points to. That keeps a file a cleanup
  could have deleted, but it never deletes one in use.

## 6. Photos — not now, noted for later

A photo can reach a record in three ways, and only one of them would need
this save:

- **Putting an existing photo on another record** needs no save. A
  descriptor is a value; the hook copies it.
- **Photo sizes** (PDF_SERVICE §4) are already written by the server, but
  they are temporary copies kept for printing, not files on records, and they
  have no ledger rows.
- **Saving a photo the server made** (a map snapshot or a chart image, say)
  is what this save would need to learn. It would also have to make the
  thumbnail (`thumb_key`) and fill in `width` and `height`, which the browser
  does for an upload. The server can already do both (sharp, used for photo
  sizes). Nothing makes such an image today, so **photo attributes are
  refused** (§2, check 3) until a solution needs one.

## 7. Time and failure

- **Time:** one storage write of the file, inside the activity run's open
  transaction. For the report it comes on top of the PDF service's time
  (PDF_SERVICE §6). A report with photos at 800 px is a few MB (estimated,
  not measured). The Vercel function time limit is still **to confirm**
  (PDF_SERVICE §6; there is no `vercel.json` and no `maxDuration` set).
- **A failed check or write fails the after hook.** The hook's changes are
  undone, including the ledger row, and the person sees "<Activity> could not
  be completed: … Nothing was changed." For Finalise Report the job stays
  Inspected with no PDF.
- **A failure after the write** (later in the hook, or when the request
  commits) leaves the file in storage with no ledger row (§5). This is
  accepted.

## 8. Changes by package

- **server** — `services/files.ts`: the `files` module with `save`,
  registered in `loadOperationHost` beside `pdf` and given the file store,
  the model's attributes and the store's connection. Also: the `accept`
  matcher moves out of `router.ts` so presign and save share it; the
  ledger-insert function takes the status; tests on PGlite with a fake file
  store (each check in §2, the descriptor, the row, the row gone after a
  failed hook, refused when `queue`d). Server SPEC gains a *`files`* section.
- **dsl** — no code change (`takesPdf` exists). DSL_SPEC §7a: "the
  server-side file save, once built" becomes `services.files.save`.
- **docs** — PDF_SERVICE §6's ledger sentence corrected (§5);
  ATTRIBUTE_TYPES_FILES_SCALARS §8: a server-saved file's row is written
  `committed`; BLUEPRINT *Documents and email*: the file save moves from
  "still to build" to built; GLOSSARY *PDF value* names `services.files.save`.
- **solutions/inspections** — none now. Part 2's Finalise Report hook uses
  the four lines of §4.

## 9. Names — approved

By the user, 2026-12-17:

- **`services.files.save`**: module `files`, the same name as the server's
  `files` router and the `file` attribute type; function `save`.
- **Its arguments `file`, `attribute`, `name`**: these are what the
  Console's DSL Editor shows.

No new table, column or term.

## 10. Decided while writing — check these

Claude's calls, not discussed:

- **The service checks the file against an attribute it is told about**
  (§1–2) instead of writing the attribute itself. This keeps the agreed
  shape (it returns a descriptor and the hook puts it on the record).
  The service could instead take the record and write the field, which
  would make the ledger row's status certain, but it would be a second way
  for a hook to change a record.
- **The ledger row is written `committed` at once, inside the transaction**
  (§5).
- **The two lines in §4:** `update` for the record, `attributes.` for the
  history. This follows from today's engine, not from a ruling.
- **Built generic, but the PDF value and `takesPdf` keep their names** until
  a second kind of file exists. Renaming them now would introduce terms that
  nothing uses yet. The second kind renames them, for example to a file value
  and `takesFile` (names for that day, not proposed now).
- A server-saved file counts toward the 8 GB limit (photo sizes do not).
- The extension is added to a name that lacks it.

## Not in this spec

- **Opening the saved file from a page**: the file-open component, its own
  piece. Inside an activity form, the open/download control already handles
  a file descriptor.
- **Who may open a stored file:** the reported, unfixed defect stands —
  `files.presignGet` signs any stored file for anyone admitted to any
  operation of the solution (2026-12-14).
- **The cleanup of stored files nothing points to**: later (BLUEPRINT).
- **Hook history** (a hook's change to a record shown in its history):
  deferred (BLUEPRINT, 2026-11-08). §4 works around it for now.
- **Saving a photo the server made**: later (§6).
- **Emailing the saved file**: the email spec.
