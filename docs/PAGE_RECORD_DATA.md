# Page record data — Spec

Agreed with the user 2026-12-27; cold-reviewed and its five decisions taken
2026-12-28. **Built 2026-12-28** (steps 1–7: e5fe499, 995a351, 2d66ba4,
546a170, 9361caf, 6962258, 6e62176); step 4's script is run on dev by the
user. Cross-package: server, client, page-runtime, Console page editor.

## 1. Why

A page opened on a record loads it with `records.get`
(`page-runtime/src/pageAnchor.ts:45`), which returns every field, the whole
activity history, and the records it points to two levels deep, each with
every field and its whole activity history (`server/src/router.ts:1195-1227`,
`referencedRecords` at `router.ts:202`). The page shows a part of it; the rest
sits in the browser, readable with its developer tools — including activity
history the person was never meant to see (staff who did what).

No page component and nothing in the Runtime reads activity history today
(checked 2026-12-27: no `activityHistory` in `page-runtime/src` or
`runtime/src`).

## 2. The rule

**A page gets only what a GET returns, or what an activity needs to start** —
**or, since 2027-01-01, what a placed `ActivityHistory` was set to show**
([ACTIVITY_HISTORY](ACTIVITY_HISTORY.md)).
No whole record, no activity history beyond that, no referenced records.

- The server **refuses `records.get` when it names an app.** Without the
  refusal a changed browser could still ask for the whole record.
- **The workbench is unchanged.** It calls with no app, which only operation
  admins pass (`callAccess`, `router.ts:157-159`), and keeps the whole record
  and activity history. So does the DSL Editor (`DslEditorView.tsx:296`).
- **The Console's page preview** runs with no app too (`PageEditor.tsx:668-686`;
  `client.appId` is set only in `runtime/src/context/RuntimeContext.tsx:57`).
  Page-runtime behaves the same there as in the Runtime: it calls
  `records.get` nowhere, and the calls below accept no app for operation
  admins, as every call does.

## 3. The page's record

A page still names the record type it is opened on (`PageRecordDef`,
`page-runtime/src/pageDef.ts:64`); the record's id still comes from the link
(`?app=<appId>&record=<recordId>`). What changes is how its data arrives.

- The page's **Page Record** setting names a **record GET** as well as the
  type (`recordGetActivityId`). The GET lives in the activity pool like every
  activity, must be a GET, must be on the page's list (a page with no list may
  name none — cold test 2026-12-28) **and in the page's
  record type's workflow** (found building step 4: a GET no record type lists
  is an app's own, which the server refuses a record, `router.ts`
  `assertAppsOwnCall`), and must take no required parameters — the page calls it with none, and `activities.query`
  would refuse it (`router.ts:1566-1569`). **Publishing checks all three**
  (`checkPageList`, `console/.../host.ts:350-359`); `validatePage` cannot see
  the page's list and never blocks a save (`validatePage.ts:20-36`,
  `host.ts:343-346`).
- **When the page opens**, it runs the record GET with the link's record as
  its anchor — the existing `activities.query` call with `recordId`
  (`router.ts:1507`). The server checks the app, the page's list, the item's
  condition and read access to the record's type, as for every GET
  (`router.ts:1540-1558`); an unreadable record answers "Record access
  denied", as today. The script sees the whole record on the server
  (`context.record`) and returns what the page needs.
- **Its answer is the page's record, as a plain object** (the user,
  2026-12-28): whatever shape the GET returns, plus `id`. `{ job_no: … }` is
  read as `context.record.job_no`; `{ job: { job_no: … } }` as
  `context.record.job.job_no`. Nothing in it is followed as a reference — a
  nested object is read through directly. Existing expressions keep working
  when the GET returns the shape they read. It reaches page expressions as
  `context.record` and activity forms as `context.page.record`
  (`pageHost.ts:330`).
- The answer must be one object. `null` means the record is not available, and
  the page says so; anything else is an error the page shows.
- **The type activities run against** on the page's record is the Page Record
  setting's type (`runOnce` reads `anchorRecord?.typeRef`,
  `ComponentContainer.tsx:97`). The record's real type is not checked against
  it — as today (`pageAnchor.ts:45`, `router.ts:1548-1553`).
- **No record GET named**: the page's record is the id alone. A page that only
  passes its record's id to GETs and activities needs none.
- **After the activity** the page runs the record GET again, where today it
  fetches the record again (`PageRenderer.tsx:378`). Every component's GETs and
  its offered activities are asked again too, as today
  (`ComponentContainer.tsx:236-245`, `:322`).
- **Logged like every other GET** (the user, 2026-12-28): each run leaves a
  light activity history entry on the record (`router.ts:1572`) — one per page
  open and one per re-read after the activity. `records.get` wrote none.
- The page re-resolves its record when the type **or the record GET** changes
  (today only the type, `PageRenderer.tsx:276`). Picking another type in the
  Console keeps the record GET (`setPageRecord` replaces the whole object
  today, `PageEditor.tsx:372`).

Fields a page expression reads that the GET did not return are null, like any
missing value.

**Why a record GET and not only component GETs** (the user asked,
2026-12-28): callbacks cannot call a GET (page-runtime SPEC, `invoke`), nor can
a form's source, show condition or validation; the page's record is how record
data reaches them. It is also fetched once and shared, where several
components would each run their own GET.

## 4. What an activity needs to start

Today an activity opened on a record gets the whole record, fetched with
`records.get` (`ComponentContainer.tsx:179`): an UPDATE fills its current values
from it (`capture/AttributesForm.tsx:140`), reference fields take their names
from the records that came with it (`AttributesForm.tsx:149-160`), and the
form's expressions (a field's source, show condition, validation) read
`context.record`.

On a page, instead, the page asks the server for the **activity values**
(`activities.activityValues`):

- **The same checks as running the activity** (the user, 2026-12-28): the app,
  read access to the record's type, the activity on the app's list, the
  record's type's workflow listing it (`router.ts:1428-1437`), the activity's
  condition and the list item's condition. Any failing — nothing is sent. A
  form opens only for activities the server already offers, so a person using
  the page never notices.
- **What it sends**: the record's `id`, its type, and the current value of each
  field whose key matches one of the activity's top-level attributes — the
  same exact-key match the UPDATE prefill uses today (composite attributes
  start empty today and still do). Nothing else of the record.
- **File and photo fields with their details**, filled as `records.get` fills
  them (`fillStoredFiles`); the stored row holds `{ id }` only
  (`databaseStore.ts:529-539`).
- **Reference fields with their names**: for each reference field sent —
  single or multi-valued — the referenced record's display value, in a list of
  labels keyed by id. Built new: `referenceLabels` (`router.ts:259-270`)
  handles single ids only and checks no read access. The display field is the
  one the form uses today (from the attribute's `ref`, `AttributesForm.tsx:155-162`).
  *Until 2026-12-28 a referenced record of a type the person may not read got
  no label.* Since PUBLIC_ACCESS Part 5 (built 2026-12-28, the user) the label
  is sent whatever the person may read — the author put the field on the
  form. An app's record never gets one.
- **A multi-valued reference still shows its ids in the form**, not names: the
  server sends a label for each, but the form has always read the field as one
  string (`AttributesForm.tsx:148-165`). Left as it was (the user, 2026-12-28,
  cold test).
- **On submission only the id goes back**, as today; the server already
  refuses a reference to a record the person may not read
  (`router.ts:1453-1457`). (**Direction 2026-12-28**, the user, PUBLIC_ACCESS
  §7: that read check goes; the record must still exist. Not built.)
- **The form's `context.record` is that limited record**, for every kind but
  CREATE (which has none, as today). An expression reading another field, or
  following a reference from it (`context.record.area.name`), gets null.
- **The server's submission check is unchanged**: it validates against the
  whole record, and a dropdown's GET re-run there sees the whole record, as
  when the form had it open. So a show condition reading beyond the activity's
  own fields can differ between the form and the server; step 1 measures
  whether any on dev does.
- **An activity with no form** (`runWithConfirm`, `ComponentContainer.tsx:110`)
  needs only the record's id and type, which the answer gives.
- **The workbench is unchanged**: its forms get the whole record it already
  holds. An expression reading beyond the activity's own fields therefore
  works in the workbench and is null on a page.

## 5. References a page may not read

Today a page shows "Record access denied" in place of a referenced record the
person may not read, from `records.get`'s `withheld` (BLUEPRINT *Access*,
page-runtime SPEC; `ComponentContainer.tsx:311`). With page data from GETs,
that goes (the user, 2026-12-28). A GET following a reference to a record the
person may not read gets null, unless it is marked Reads all records — ruled
in RECORD_READ_CONDITIONS §4a and **built with it, not here**. Until then a GET
returns what its script reads, as every GET does today. The page's own record
is still checked (§3).

## 6. Later — not in this build

- ~~A GET reading activity history.~~ **Not a GET** (2027-01-01): a page shows
  activity history through a component with a call of its own, `page.activityHistory`
  ([ACTIVITY_HISTORY](ACTIVITY_HISTORY.md) §5). Each GET would leave an entry in the
  list being read, and every author would write the names, search and loading by
  hand. Scripts still cannot read activity history.
- **An activity naming a GET for what it needs to start**, for a form whose
  expressions need more of the record than its own fields. Today only a
  dropdown's options may call a GET (`invoke` in a datasource, page-runtime
  SPEC); a source, show condition or validation may not. Built when a real
  form needs it.

## 7. What changes on dev

Pages and activities are authored in the Console and live in the database;
this build touches no model.

- **Pages with a Page Record lose their record's fields** until each has a
  record GET **and is republished** (the Runtime reads published pages) —
  step 4's script does both. Until then they have the id only.
- **Page expressions following references** through `context.record`
  (`context.record.area_inspection.job.job_no`) need the record GET to return
  that nested shape.
- **Form expressions reading beyond the activity's own fields**, or following
  a reference, get null on a page.

Step 1 measures all three on dev, read-only, and lists them for the user before
any code changes.

## 8. Names (approved by the user, 2026-12-28)

- `PageRecordDef.recordGetActivityId` — the page's record GET.
- `activities.activityValues` — the server call for §4; input `operationId`,
  `appId` (optional, as every call), `activityId`, `recordId`; answer
  `{ id, typeRef, values, labels }`. Client method `activityValues`.

## 9. Build steps

One commit each, with SPEC updates.

1. **Measure on dev** (read-only script): pages with a Page Record and what
   their expressions read of `context.record` / `context.page.record`,
   including references followed; activity attributes whose source, show
   condition, validation or datasource reads a `context.record` field outside
   the activity's own or follows a reference. Report to the user.
2. **Server: `activities.activityValues`** — §4's checks; values by exact key;
   file details; labels with read checks, multi-valued included.
3. **The page's record GET** — `recordGetActivityId`; the publish check; the
   Console Page Record section gains a GET picker (GETs on the page's list) and
   keeps it across a type change; `resolvePageAnchor` runs the GET and makes
   the plain-object record; the re-read after the activity runs it; the page
   re-resolves when the GET changes.
4. **Record GETs for existing pages** (the user, 2026-12-28: no manual
   Console work) — a one-off script: for each page with a Page Record, a GET
   returning exactly the fields its expressions read (nested for followed
   references, each nested object carrying the referenced record's `id`),
   added to the activity pool, the page's record type's workflow and the
   page's list, set as the page's record GET, and the page republished. A
   reference read whole and also read through is rewritten in the page to
   read `.id` (on dev: the job page's `context.record.quote`).
   `scripts/page-record-gets.ts`. Built from what the database
   holds — no solution content in the repo. Dry run, then `--apply`, run by the
   user. Measured in step 1: 11 published pages (4 inspections, 7 projects).
   **Not fixed by it** (accepted, the user 2026-12-28): projects' Modify WBS
   Node show conditions and Modify WG Resource's source follow a reference from
   `context.record`, null on a page — fixed when an activity can name a GET
   (§6).
5. **Activities start from activity values** — `ComponentContainer` asks
   `activityValues` instead of `fetchRecord`; the form takes its labels from
   the answer.
6. **Server refuses `records.get` naming an app**; the client stops sending an
   app on it. Page-runtime then calls `records.get` nowhere.
7. **Docs** — page-runtime, server, client and runtime SPECs (runtime
   `SPEC.md:104`); BLUEPRINT *Apps*, *Access* ("Record access denied", lines
   140-145) and *Loading only what a request needs*; RECORD_READ_CONDITIONS §4
   table (`records.get` row becomes workbench-only, `:121`; an
   `activityValues` row).

Cold test after step 6.
