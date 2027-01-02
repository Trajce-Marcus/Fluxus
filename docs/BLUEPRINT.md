# Fluxus — Blueprint

The authoritative short version of what the platform is and will do, in plain
language. Deeper detail: [VISION.md](VISION.md) (why), [ARCHITECTURE.md](ARCHITECTURE.md)
(how the parts connect), [GLOSSARY.md](GLOSSARY.md) (canonical terms — it wins on
definitions), [ROADMAP.md](ROADMAP.md) (what is next). Specs of finished work are
in [archive/](archive/); each package's `docs/SPEC.md` holds its current design.

Each section is marked **Built**, **Direction** (agreed, not built) or **Idea**
(noted for later discussion, not agreed — not a basis for building). Every
section says only what is true now. What was decided and later dropped is in
the [**Reversals log**](#reversals-log) at the end, one entry each, with why.

*Reset 2026-12-24: rewritten as current state only; the reversals that were
spread through the sections moved to the log.*

## The idea

Organisations fragment because every app brings its own tables and its own API.
Fluxus is **model-first**: record types, workflows, and activities are defined
once in a **Shared Data Model (SDM)** — each solution carries its own — and
every app, page, and integration is a projection over that model, scripted in
one language. Apps come and go; the model accumulates.

## Who's involved

- **Fluxus (the platform)** — the multi-tenant infrastructure: the three apps
  (Console, Runtime, Platform), the server, the data stores.
- **Org** — a subscribing business (e.g. a water-maintenance company). Owns its
  users, data, and solutions.
- **Solution provider** — whoever authors a solution: the org itself, or a
  third-party vendor selling through the future Catalogue.
- **End user** — a person in an org doing daily work in the Runtime app.

## Components — *Built*

| Domain | Component | What it does | Runs as |
|---|---|---|---|
| **User interface** | **Console** | The builder's app: author the SDM, build pages, run the workbench (raw record tooling), administer operations, roles, apps, publishing. | Browser app — `@fluxus/console` |
| | **Runtime** | The end user's app: sign in, see your operation's app menu, run its apps. Shows the solution's identity (on a phone, the organisation's), not the platform's. | Browser app — `@fluxus/runtime` |
| | **Platform** | Our own app, above every org: register an organisation and its owner; the performance screen. Usage, billing and cross-org entitlement land here. | Browser app — `@fluxus/platform` |
| | **Page runtime** | Turns a stored page definition into working UI against live records; embedded by both apps. | Browser library — `@fluxus/page-runtime` |
| **Model** | **SDM** | A solution's definition of its data and behaviour: record types, workflows, the activity pool, hooks, functions, roles, document templates. Validated at save; versioned in the database. | Database tables (`sdm_*`), one per collection |
| **Business logic** | **Activity engine** | The one pipeline every change goes through: availability gate → capture → validate → before hook → persist → after hook → history. All or nothing. Never reimplemented. | Shared library, browser + server — `@fluxus/engine` |
| | **FluxScript (DSL)** | The one scripting language — a SQL/JavaScript blend — for every expression, query, and hook. | One interpreter, browser + server — `@fluxus/dsl` |
| **API** | **Server** | Activities are the API: every caller changes data only by running an activity, and every call is checked here. | Serverless functions (Vercel) — `@fluxus/server` |
| | **Client** | The browser apps' door to the server: fetches the model and pages at connect and records as each screen needs them, sends activity runs. | Browser library — `@fluxus/client` |
| **Data** | **Transactional store** | Live records as flexible JSON, partitioned per operation. | Postgres (Neon) |
| | **Files** | Stored files in one private bucket per environment; their details in `attachments`. | Object storage (R2) + Postgres |
| | **Reporting store** | Tables projected from the activity history on every run. **Parked:** written, but nothing reads them. | Postgres (same Neon database) |

## The operating model — *Built*

A **solution** — one bundle of SDM + pages + roles — is authored in the
Console. It holds no data. An **operation** links to exactly one solution and
runs it for real: its own records, users, role assignments, its **apps list**
(the solution's apps it uses, each with its own name, roles and definition) and
its **app menu**. Two operations can run the same solution with fully separate
data and people — **the operation is the data boundary, and separation is a
choice**: an org that wants one shared pool of jobs runs one operation, and
models internal structure (regions, teams) as fields inside the SDM rather
than as extra operations.

End users sign into the Runtime app, which opens the apps of their operation
they may run, from a menu the server builds for them. The database — not the
repo — is the source of truth for a solution's model and pages.

**Direction:** an org gets solutions two ways — author them, or install them
from the **Catalogue**. Installed solutions carry provenance (the `origin`
columns exist today; the install path doesn't).

## Rules the platform never breaks — *Built*

1. **All change goes through activities.** Records are never edited directly;
   every mutation, from any surface, lands in the append-only activity history.
   That history is the audit trail and the only log of working data, and the
   source reporting is projected from. Once inside an activity run, its hooks
   may create or change records of any type. Four things sit outside:
   performance logging (timing, never working data — *Performance logging*);
   the Console's setup of an operation's apps list, which is not working
   data and is written directly, each change still leaving a history entry on
   that app's record; and the `messages` table — each email (later text message) an
   activity sends, whose status changes after the activity is saved, while the activity
   history entry holds its id (*Documents and email*). A fourth since 2026-12-28
   (PUBLIC_ACCESS): the `public_access` table, written by the server for a
   visitor's code and magic link, and the code and link emails, sent by no
   activity.
2. **One language everywhere.** A query written for a page binding is the same
   language as a hook or a headless call.
3. **Scripts are scope-blind.** A script never names its org or operation;
   scope is injected. No script ever needs rewriting when the hierarchy grows.
4. **History is never edited.** Mistakes are reversed by compensating
   activities; published versions are append-only, rollback = republish. The
   one exception is a delete, which destroys a record together with its
   activity history (*Deleting*).
5. **Everything validates at save time.** The model and pages are checked
   before anything runs — the guardrail that makes AI-authored artifacts safe.
6. **Pages are data, not code.** A page is a stored, validated definition
   interpreted at render time — no compile step, no arbitrary bundles.

## Access — *Built*, read conditions *Direction*

**No role, no access** (ruled 2026-10-11). Two checks, both strict once
sign-in is configured:

- **Entering an operation** — only the people listed on it (`op_users`, or an
  op admin).
- **Inside it, roles.** An app in the operation's apps list runs only for a
  role it names; a record type reads only to a role its read list names; a
  menu item shows only to someone who may run its app. **A solution that
  declares no roles shows nothing.** Only an environment with no sign-in
  configured at all stays open.

**Who may run an app is set only on it, in the operation's apps list.** A page
carries no access rules; it may carry **default roles** — the roles a new app
made from it starts with, which the operation admin changes freely and which
never decide who may run anything (2026-11-03). A menu item is "just a
pointer" with no roles.

**Every call is checked on the server** (apps Part 2, 2026-10-18). Every
Runtime call names its app, and the activity, record type and record it is
about. The server checks that the app is the operation's and the caller holds
one of its roles; that the activity is on the app's list (a GET too, or called
by a listed activity's form — a dropdown's datasource); that the call matches
the model; that both conditions pass; and that the caller may read the record
the call is about. Reference fields on an activity's form are not
read-checked (built 2026-12-28, PUBLIC_ACCESS Part 5): the record must exist
and be of the field's type; an update form shows the referenced name whatever
the caller may read. A call with no app is
refused unless the caller is an **admin of that operation**, who then reads
every record in it whatever their roles, and nothing in operations they are
not admins of (ruled 2026-10-17). Activities run for users only through an app
in the Runtime, or on records directly in the Console.

**The server decides which actions are offered** (built 2026-10-11, spec
[ACTIONS_OFFERED_BY_SERVER](archive/ACTIONS_OFFERED_BY_SERVER.md)). The server
answers which actions a record offers the caller (`page.activities`), with the
real user, and the browser draws only those — Runtime pages and the Console
workbench alike; the browser never receives actions' availability conditions.
A form's own question conditions stay in the browser, since they react to
typing. Action buttons in a list's rows are not yet asked about: they show, and
the server refuses them when run. The user's wider aim: the server does more
of the work before a page reaches the browser.

**A record you may not read says so** (built 2026-10-12). A record that exists
but that the caller may not read answers **"Record access denied"**; only a
record that does not exist answers "not found". It applies where a record is
asked for: opening one, running an action on one, and a record pointing at one
the caller may not read — the server names that reference as withheld, and the
workbench shows "Record access denied" where it would have been. (On pages this
went 2026-12-28 with whole records — PAGE_RECORD_DATA §5: a page's GETs decide
what they return, and a reference followed inside a GET to a record the caller
may not read is to read null, built with read conditions §4a.) Lists are lists of
what you may see and simply leave out the rest; the actions a record offers
answer empty for a record you may not read (the user's distinction).

**Direction — read conditions** (agreed 2026-10-11, spec
[RECORD_READ_CONDITIONS](RECORD_READ_CONDITIONS.md), not built). A role's read of
a record type can be narrowed to the records an expression lets through, e.g.
an inspector reads only the jobs assigned to them. The server applies it
wherever it hands records out directly, and a record not let through answers
"Record access denied". Since 2026-12-27 GETs are covered too: every query a
GET runs reads only what the caller may read, filtered in the database so
limits and counts come out right, unless the author marks the GET to read all
(e.g. the days a customer can book). Hooks stay outside it. Who may open an app stays its roles alone (a condition on opening a
page was dropped 2026-11-08 — not needed).

**Public access** (agreed 2026-12-26/27, spec
[PUBLIC_ACCESS](PUBLIC_ACCESS.md); built 2026-12-28/29). The one exception to "No role,
no access": a built-in role, **Public user**. An app in an operation's apps
list whose only role is Public user is a **public app**, which the Runtime
opens without sign-in (a separate app was proposed and dropped, 2026-12-27).
Pages, activities and hooks are the ordinary ones. A **visitor** session may
make only a fixed list of calls and never takes roles from an email; on a
public app everyone is a visitor, signed in or not. Public user can never be
granted read on a record type: a visitor gets a record only as the one a magic
link points to, or through a GET marked Reads all records. Public apps never
appear in a signed-in user's menu. A visitor confirms their email with a
one-time code (10 minutes, held hashed in a `public_access` row), which starts
a **2-hour session** for that tab; the visitor is then identified by that email
(`context.user`, roles Public user only); an email that belongs to a user of
this operation is told the function is not available to existing users. The
platform then puts a **magic link** key on the record the visitor's create
activity made — in the same `public_access` row, hash only — and emails it.
The link opens **the same public page, about that record** (one page: the form
before, the record after): no menu, only that record reachable; a fresh code
on each use; 30 days from its last use. Public access is for lightweight,
one-off cases — each enquiry stands alone; anything more and the person
becomes a user. A visitor may stay
anonymous; a hook turns them into a user (`services.users.add`) when the
author chooses, with any declared role, added to those they hold — no guard, an exception to the admin
tiers (authors are trusted), and the public page takes them straight on to
sign in. **Nobody creates an account themselves** (2026-12-29,
[CODE_SIGN_IN](CODE_SIGN_IN.md)): the platform makes one for a person who has
been added, and it is entered only through a code emailed to that address.
People who use an operation rarely, such as customers, sign in with that
**one-time code** each time and have no password; everyone else uses it to set a
password, their first or a forgotten one. An account whose email is not proven
is refused. Files allowed, uploaded
after the code, with the real size checked and only the visitor's own uploads
(or files already on their record) attachable.

## Apps — *Built* (2026-10-10 to 2026-11-03)

Spec: [APPS_AND_INSTANCES](archive/APPS_AND_INSTANCES.md).

- **An app is the thing that is built**: it does something, with or without
  record types, with a UI or (later) as an automation. For now a UI app is a
  page; the solution's apps are its published pages.
- **The activity pool.** Activities live once in a solution-level pool; a
  workflow is an ordered list of pool activities; a record type points to one
  workflow. An activity runs only on a record whose type's workflow includes
  it, or as an app's own.
- **The apps list.** An operation admin picks apps into the operation's apps
  list (seen in the Console only), giving each its name, who may run it and
  its **definition** (what it needs set for this operation). Each app in the
  list has its own id and is a record of the platform's `rt_sys_apps`. One page
  can be picked twice (a water scheduler and a sewer scheduler).
- **The app menu** points at apps in the list and holds no roles: a user sees
  only what they may run.
- **One list per app.** An app's activity list names the activities and reads
  it uses, pulled from the pool; it offers only what is listed. Each item may
  carry a condition, which must pass along with the activity's own — an app
  narrows the activity's own rule, never loosens it. A rule too strict is
  changed on the activity.
- **An app's own activities** — on its list, in no record type's workflow —
  name no record and run on the app's record, leaving their history there.
  Every script of a call through an app reads it as `context.app`.
- **One way to open an app**, from a menu, a link in a page or (later) a
  scheduled job: by its id in the apps list, with params, through the same
  checks — `services.app.open(appId, params)` from a page, or an `OpenApp`
  button naming the key in its app's definition that holds the id. Where the
  target differs per operation, the page reads the id from its app's
  definition (`context.app.definition.jobLinkId`). Making links correct is the
  author's job.
- **One app means no menu** (2026-12-30): a person whose menu holds a single app
  gets it opened by itself, with no menu around it.
- **An app is never removed, it is expired** — "let's not delete anything"
  (the user's, 2026-11-03). An expired app no longer runs and leaves the menu,
  but stays in the apps list with its history, read-only. The same idea is
  expected to retire an old version once versioning lands.
- **A page record** (`PageDef.record`) is what a page is about: a record type
  whose record's id arrives in the URL (`?record=`). The record type stays
  ordinary. **Its data comes from the page's record GET** (built 2026-12-28,
  [PAGE_RECORD_DATA](PAGE_RECORD_DATA.md)), whose answer — a plain object, any
  shape — is `context.record`; without one the page's record is its id. An
  activity opened on a page starts from its **activity values**: the record's
  fields matching its attributes and names for what they point to. **Through
  an app the browser never gets a whole record**: `records.get` naming an app
  is refused; the workbench (operation admins) keeps it.

**Naming:** "app" means this one. The platform's own front ends are always
named in full: Console app, Runtime app, Platform app. A reusable unit like a
scheduler is a **module**; one run of an activity, whoever starts it, is an
**activity run**.

**Direction — automation:** an app with no UI, run by a schedule, an event or
an outside caller. What it runs as, and how errors no person is watching are
handled, is decided when it is built.

## Workflows — one kind — *Built*, automations *Direction* (agreed 2026-12-21)

**Everything done is an activity on a workflow, and every workflow behaves the
same** — the user's rule: common methods wherever possible.

- **A workflow belongs to a record type, an app, or (later) an automation.**
  - A **record type's workflow** lists everything that can happen to records
    of that type — every way one is made, changed or deleted; acts on one
    record and acts on the collection.
  - An **app's activity list** is what a person does through the app. It picks
    activities from the pool directly, across any record types. Allocate
    Inspector (an update in `wf_jobs`) and Create Job (a create in `wf_jobs`)
    can both sit on it.
  - An **automation** is what the platform does with no person driving. For
    now a hook starts any activity on the record type's workflow
    (`addActivity`); an automation as a workflow of its own comes later.
- **Any activity on any workflow may carry a condition**, which must pass
  along with the activity's own. The condition that counts is the one on the
  workflow the activity was reached through (the user, 2026-12-29): through an
  app, its list's; opened as a record in the workbench, the record type's. An
  app does not also apply the record type's — a rule that must hold everywhere
  goes on the activity, and getting it right is the author's job.
- **Kept strict: a create, update or delete belongs to a record type's
  workflow**, so that workflow stays the one place that says what can happen
  to the type. Variants are activities in its workflow (Create Standard Job,
  Create Minor Job). An activity in no record type's workflow — an app's own —
  logs on the app's record or reads; its hooks may create or change anything.
- **People reach activities through apps in the Runtime; an operation admin
  opens record types directly in the Console's workbench**, offered the record
  type's workflow under its conditions. The workbench, or something like it,
  comes to the Runtime later. The standard record UI is the same for every
  record type — anything different needs an app.
- **Hiding an activity from people** — Inspection Report, say — is a `false`
  condition on its item in the record type's workflow, and leaving it off every
  app's list. **A run a hook starts skips conditions**, so the platform can
  still run it.
- **A workflow is made with what uses it** (the user, 2026-12-29): adding a
  record type creates its workflow, and a page creates its own list. The
  Console's Workflows screen edits workflows and shows what uses each; it has
  no New.
- **A read-only Workflow viewer** in the Console, for understanding a workflow
  rather than editing it (agreed with the user and built 2026-12-29,
  [WORKFLOW_VIEWER](WORKFLOW_VIEWER.md)): what can be done at each status and by
  each role, and what each activity leads to, read from its conditions and
  hooks. **Test runs** with made-up records are its version 2 (the user, same
  day).

**Built:** a hook starting an activity (`addActivity`, 2026-12-23), skipping
conditions; conditions on any workflow, and workflows made with what uses them
(2026-12-29); the Workflow viewer (2026-12-29). **Not built:** an automation as
a workflow of its own, test runs.

## Files and automation entries — *Built* (2026-12-21 to 2026-12-23)

Spec: [FILES_AND_AUTOMATION_ENTRIES](archive/FILES_AND_AUTOMATION_ENTRIES.md).

### Activity runs and automation entries

**An activity run is all or nothing** (the user, 2026-12-21). If any part of
it fails — its after hook included — nothing of it is kept: not its entry, not
what the person entered, not what its hooks did, not the runs its hooks
started. The person sees "<Activity> could not be completed: … Nothing was
changed." The cost: the activity history does not show failed attempts; the
person is told, and that is enough for now.

**Hooks record automated data capture as activity history** (the user,
2026-12-18):

- **On the current run's own entry** — a hook adds attributes
  (`attributes.x = …`).
- **As an activity run of its own** —
  `context.record.addActivity('<activity id>', { …attributes })` runs another
  activity defined in the model, as a person's run does: its before hook, its
  record map, its after hook. It writes its own entry, whose author is
  **`"automation"`** and whose **`predecessorId`** is the id of the entry that
  caused it, so automated steps can always be traced back. It **skips
  conditions** (the user, 2026-12-21 — chosen over an Automation role); a rule
  that must always hold goes in the started activity's before hook. An
  activity already running in the chain cannot be started again. Server only.
- **Every activity history entry has an `id`**, made at the start of the run.
  A run's entry is written before the entries of the runs its hooks start, so
  the cause always comes first.

*Considered and dropped (the user, 2026-12-21):* also holding the id of the
record the causing entry is on — records involved are linked anyway.

**The first case — Finalise Report** (inspections Part 2). The after hook makes
the PDF, saves it, and runs **Inspection Report** on the job with the file as
its attribute; its record map sets the job's `report` field. If anything fails,
nothing lands on the job.

**Direction:** what to do with errors in automation no person is watching —
decided when automation is built.

### Files

**One table holds every stored file's details: `attachments`** — photos, PDFs
and every other kind of file. An attribute holding a file — in an activity
history entry, a record field, a composite — holds only the file's **id**. The
details live once, in the file's row:

| Column | Holds |
| --- | --- |
| `id` (uuid) | what attributes hold |
| `storage_key` | where the file is in storage |
| `name` | the file name people see |
| `mime`, `size`, `hash` | type, bytes, SHA-256 |
| `thumb_key`, `width`, `height`, `lat`, `lng`, `taken_at` | photos only |
| `added_by` | the user's id, `"automation"`, or `"unknown"` for old files |
| `operation_id` | the operation the file belongs to |
| `status` | `pending` → `committed` |
| `created_at` | when it was added |

- **A row is written `pending` when the file is stored** — when a browser
  upload is signed, or when the server saves a file it made
  (`services.files.save`). It is written outside the run's transaction, so a
  failed run cannot leave a file nothing knows about.
- **When an activity history entry holding that id is saved, the row turns
  `committed`.**
- **A download link is signed only for a file of the operation** the person is
  working in.
- **Uploads never pass through our server** (a Vercel function takes about
  4.5 MB); files go browser ↔ storage directly. The server may read a file from
  storage — to make a photo size, or to attach it to an email.

**Direction — cleanup:** a row still `pending` after some time was never kept
(a failed run or an abandoned upload); a later cleanup deletes the row and its
file. It deletes only `pending` rows, so it can never remove a file an
attribute points to. Nothing deletes them yet.

## Deleting — *Built* (ruled 2026-09-21)

The DSL has `delete()` — `r.delete()`, or `records.<type>.where(...).delete()`
in bulk — and a `DELETE` record map; both destroy the record **and its
history**. That is deliberate: a delete is for a record that should never have
existed. Keeping a record while taking it out of circulation is a different
act, done by marking a field the author declares and their queries filter on,
the way the projects solution uses `expired`. **The platform does not own that
flag** — whether a removal is real or a mark is the implementer's decision,
made per solution.

- **A delete is guarded like every other change**: it runs inside an activity,
  so the availability gate, roles and hooks apply. Data needs no dev/prod
  split — publishing governs the SDM and pages, and a solution ships the tools
  to manage its own data.
- **A delete is refused while something still points at the record** — the
  error names what holds the reference, so records go from the bottom up. A
  subtree deleted in one run is fine: the check runs over the whole staged set.
- **The audit of a deletion lives on the record the deleting activity was
  anchored to** — the ids it named, and the reason if captured — so a delete
  activity must be anchored on something that outlives the run.

*Considered and rejected:* a parallel DELETED record type per type, one DELETED
type for everything, and a platform-owned live/deleted state with automatic
filtering.

**Open:** reporting rows projected from a deleted record's history are not
purged with it (pinned by a test). **Erasure** — removing one person's data from
records and history entries that themselves stay — is not a platform
capability: an implementer builds the tool and the hooks do the work.

## Record identity — *Built* (ruled 2026-09-18)

**Every record gets its own id, issued by the platform** — a UUIDv7, unique
across every record type in the operation. Nothing in the model names it, and
nothing may set it. **A code is a value; identity is the platform's.**

- **Uniqueness is stated, not inherited.** A type that needs a value unique
  declares it on the field.
- **Uniqueness scoped to a parent is an open gap** — a WBS code unique within
  its project has no expression in the model.
- Old value-shaped ids and new UUIDs coexist; nothing parses an id.

## A blank is null — *Built* (ruled 2026-09-26)

**A record field that holds nothing holds null, never `''`.** A new record's
fields start as null unless the model gives a default; text that is empty or
only whitespace is stored as null, from a form, a hook or a GET alike. So there
is one way to ask whether a field is blank, everywhere: `is null` /
`is not null`. `''` in a script is empty text and nothing else. History entries
are what a person submitted and are left as they were. An empty list on a
multi-value field stays `[]` (the user's call).

## Loading only what a request needs — *Built* (2026-09-25 / 2026-11-09)

**The rule, the platform's first: every client gets only the data it needs** —
a GET, an activity, anything — **and so does the server**: it reads from the
database only what a request touches. It must hold at millions of records per
operation. Spec: [SERVER_DATA_LOADING](archive/SERVER_DATA_LOADING.md).

The engine runs against a store that asks the database for each thing when a
script needs it and writes each change as it happens, inside one transaction
per run — so the database itself shows a run its own changes. Record queries
run as one SQL statement each. A query filter may not call a service or an
implementer's DSL function on the record's fields (anything that cannot become
SQL); built-ins with an exact SQL equivalent are allowed; a filter that cannot
become SQL is refused at save and when it runs. No history is read. No data is
cached between requests. No browser is sent a whole operation: a page gets
what its GETs return — its record from its record GET — and an activity's
values ([PAGE_RECORD_DATA](PAGE_RECORD_DATA.md), 2026-12-28), and the Console's
workbench fetches what each screen shows ([CONSOLE_RECORD_FETCHING](archive/CONSOLE_RECORD_FETCHING.md)).
*Built* (2027-01-01, [ACTIVITY_HISTORY](ACTIVITY_HISTORY.md)): a page may also get a
record's activity history, through a component whose expression, worked out on the
server, says which activities show.

**Direction — the wider picture** (the user's, 2026-09-25): all DSL runs on the
server, which knows what each request is for and asks each store — Postgres,
S3, other endpoints — for exactly what it needs. DSL runs on a client only over
`context.`, the data the page already holds; how a page mixes its first GETs
with data already in context is still to be worked out. The Console keeps its
own app: page definitions cannot build the tool that builds page definitions.

### Loading the whole model — *Direction* (committed 2026-12-14; fixed after the inspections Part 2 build)

**Every request loads the solution's whole model** and builds an engine from
it (`getSolutionModel`, `server/src/host.ts`). Measured 2026-12-14: one query,
about 56 KB for inspections, about 40 ms on top of a round trip. It grows with
the solution. **It breaks the rule above**, and the user does not accept it:
**it is fixed, not left** — deferred only so the inspections Part 2 build does
not stall. Two ways, not yet chosen: **keep the model in memory between
requests** while an instance stays warm, reloading when it changes (small,
covers most requests); or **load only the parts a request needs** (much larger
— a hook can reach any part of the model). Templates already load on their own.

## Performance logging — *Built* (MVP 2026-09-25), budgets *Direction*

**The platform times what it does, so it can be interrogated, and so standards
and publish checks can be set from real numbers.** Spec:
[PERFORMANCE_LOGGING](archive/PERFORMANCE_LOGGING.md).

**Built:** `perf_spans` and `perf_settings`; a span for every request, and
under it `host_load`, `validate`, `engine`, `write_back` and `db_connect`; the
browser's `page_open` and `call`; spans linked in OpenTelemetry's trace/span
shape; switches platform-wide and per operation, in three parts; 30-day
retention; one Performance screen in the Platform app. **Entirely disconnected
from working data** — never in a record's history, never audit, never
reporting, and safe to wipe.

**Direction:** budgets and publish checks (static ones now — GETs per page,
unbounded lists; measured ones once there is traffic), timing inside the engine
(gate, hooks, mapping), a span per database query, sampling, charts, alerts.

## Documents and email — PDFs *Built*, email *Direction* (agreed 2026-10-10)

The first solution to need them is inspections
([SPEC Part 2](../solutions/inspections/docs/SPEC.md#part-2--after-inspected)):
a report as a PDF, emailed to a customer who never signs in. Spec:
[PDF_SERVICE](archive/PDF_SERVICE.md).

**Built 2026-12-16 to 2026-12-24:**

- **Templates are part of the solution's model** (`sdm_templates`), edited in
  the Console's Document templates section, loaded only when a PDF is made —
  they travel with the solution; operation-specific details are passed in with
  the data.
- **`services.pdf.render(template, data)`**, called from a hook: the hook
  gathers the data with ordinary queries, the service fills the Handlebars
  template (helpers `format` and `photo`) and converts it. **The converter is
  hidden inside the service: DocRaptor (hosted Prince) now; long term our own
  Gotenberg container**, hosted outside Vercel. Templates stick to plain HTML
  and CSS so the swap stays cheap — except the every-page header and footer,
  which use Prince-only CSS and are rewritten if Gotenberg replaces DocRaptor.
  While DocRaptor is in place, every report's contents go to it; **its data
  retention must be set to "as short as possible" by hand** (DEPLOYMENT.md).
- **The PDF value** can only be passed on, never stored in a field.
- **`services.files.save`** keeps the PDF on a record (*Files*).
- **Photo sizes, made on request and kept as a cache** (the user's design,
  2026-12-14): photos reach the converter as short-lived links to a smaller
  copy, made the first time it is asked for from a fixed list of widths, kept
  under `sizes/`, deleted by a storage rule after six months. The resizing sits
  behind one function, so Cloudflare's image service can take it over.
- **Email** (2026-12-24/25, [EMAIL_SERVICE](EMAIL_SERVICE.md) Parts 1–4):
  `services.notify.email` in an after hook writes a row in the `messages`
  table, sent through SES in Sydney once the activity is saved, without the
  person waiting; the outcome on the row, and later delivered, bounced or
  complained as SES reports through SNS (`/ses/events` — live once a deployed
  server is subscribed). A record shows its messages in the workbench, and an
  operation's admins see all of them, problems first, in the Console.

**Direction:**

- **Real email delivery** — built (above). It sends through **Amazon SES in Sydney**
  (the user, 2026-12-24 — Sydney is required; of Postmark, Resend, Mailgun and
  SES only SES offers it self-serve), and can **attach a file saved on a
  record**. **Every email is recorded with its outcome, the way a file is**:
  a row of its own, whose id the activity's history entry holds; it is sent
  only once that activity is saved, and it is not history, because its status
  changes afterwards. The person does not wait for the send. Failures are visible to operation admins; **the
  follow-up stays human.** The details are the email spec's:
  [EMAIL_SERVICE](EMAIL_SERVICE.md).
- **Later: each org sends from its own domain.** Until then every email comes
  from one Fluxus address under the org's name (the user, 2026-12-24).
- **Text messages (SMS), after email** (the user, 2026-12-24):
  `services.notify.sms` through **AWS End User Messaging SMS in Sydney**,
  working exactly as email does. **Emails and text messages share one
  table** — a later kind (web push, WhatsApp) is a new value in it, never a
  new table. **One-way**: a text message is a notification carrying a link,
  not a question to reply to; replies wait for automation. SMS is needed
  because web push reaches only people who already use the app. Spec:
  [SMS_SERVICE](SMS_SERVICE.md). **Parked 2026-12-25** (the user: email is
  enough for now): the call and the send are built (not yet sent for real);
  delivery reports and AWS setup wait — Australian carriers require the
  sending number to be registered first.
- **A page component that opens a file saved on a record** — built
  2026-12-26: `Files`, like `Photos`; a click opens the file in a new tab,
  where the browser's own viewer shows a PDF (the user's choice).
- **Later:** a cleanup of stored files nothing points to (*Files*).

*Considered and not chosen:* Chrome inside our server functions (does not fit
Vercel's limits well), a page as the template (pages load data in the browser
and are made for screens — revisit if a second solution needs reports), HTML
converters with their own small layout engine (print quality too poor), and
pdfmake's document format (clumsy to write by hand). **Open:** where Gotenberg
is hosted.

## Operation time zone, settings and storage — *Direction*

### Operation time zone

**Each operation names its time zone** (agreed 2026-11-23, built 2026-12-31,
[OPERATION_TIME_ZONE](OPERATION_TIME_ZONE.md)) — a named zone such as
`Australia/Melbourne`, so daylight saving is handled. A calendar date is midnight
there, in every script and query, and what the server prints is on its clock;
screens keep the viewer's own. It is given when the operation is created.
*Considered and not chosen:* one zone for the platform.
*Later, if needed:* a record's own zone overriding the operation's.

### Operation settings

Agreed 2026-12-14; built when the first setting is needed. A short list of named values the operation's admins can change: the
time zone first, a maximum photo size next. Nothing about an operation can be
changed after it is created today (not even its name). Needs: where the values
are kept, a Console screen, who may change them, and how the server, the
browser and scripts read them. Settings only — never records.

### Storage per organisation

Agreed 2026-12-14; lands with usage and billing. One private bucket per environment holds every org's files; `attachments`
records each file's operation, and the org follows from it, so storage can be
counted per operation and per org. Nothing counts it yet, and the 8 GB limit is
one total across everything. **Not a bucket per org**; each org's files under
its own folder in the shared bucket is the middle ground, if exporting or
deleting one org's files needs it.

## Reporting — *Parked* (the user, 2026-11-03)

No reporting is built, and nothing reads the reporting tables. What exists,
written on every activity run since 2026-07-12 (`databaseStore.ts`,
`projectionAttributeRows`), in the same database and the same statement as the
history entry:

- `rpt_activities` — one row per history entry: operation, record id, record
  type, activity id and name, author, timestamp.
- `rpt_attributes` — one row per value captured in that entry: `key`, `value`
  as text, and `waive_desc` for a waived value. Lists and objects flatten to
  dotted keys (`tags.0`, `before_photo.hash`).

So each entry is held twice. Whether to keep writing them, where reporting
lives, and the `rpt_` names (never endorsed by the user) are decided when
reporting is taken up — not before. They keep being written until then.

Discussed, not ruled: **one database for now**, holding the transactional
tables and reporting (a schema per org, read only by that org's reporting
logins). Later, a **reporting database per org** is far simpler than a
transactional one per org — written only by the copy from the history, never
read by the apps, rebuildable — at the cost that reports then lag behind a
queue. A transactional database per org waits for a real reason (isolation,
data residency, or size).

## Data retention — *Direction* (agreed 2026-09-13)

Retention is set **per operation, per record type** — not per solution. The
solution defines what a record is and when it is *finished* (`complete_when`, a
business rule). The operation decides **how long to keep it**, because
retention obligations are legal and jurisdictional and belong to the business
unit holding the data. An operation admin sets it through an **admin tool in
the workbench**: the operation's record types, a retention window against
each, and what happens when it expires.

- **History is never edited** (rule 4). Retention **archives**; it never
  rewrites.
- **Direct class is never trimmed.** Business truth stays. A policy may age out
  only `system` class — notifications, engine-authored entries. (Class itself
  is direction, not built — GLOSSARY.)

Retention is for legal and compliance purposes, not the runtime's speed. Not
built — no window, no policy storage, no admin tool.

## Versioning and upgrades — *Direction* (agreed 2026-07-27)

- A **release** is one numbered snapshot of a whole solution — the model plus a
  chosen set of page versions — cut by the solution owner when ready. (Per-page
  and per-model version history is Built; the bundling is not.)
- Operations **pin** a release: they stay on it until they choose to move. No
  forced upgrades. An unpinned operation follows latest (today's behaviour).
- **Components** version and pin separately, since they sit outside
  solutions. Until they are loadable artifacts, component changes must be
  backwards-compatible; a breaking change means a new component name.
- The known hard problem, deliberately open: a release that changes the model
  needs a data-migration story before a live operation can move to it.

## Testing and deploying a solution — *Direction* (agreed 2026-12-30)

Today a saved model is live at once in every operation of the solution. Instead:
**clone** the solution, change it and try it in a **test operation** on the clone,
then **deploy** the changes back into the original, which real operations run.

- **Solutions are worked on where they run.** Dev is for changes to the platform
  itself (the user). For now dev is that place.
- **A test operation is an ordinary operation**, with test users and dummy or copied
  records, marked as a test and expired when done.
- **A clone keeps every id**, so changes are found by comparing it, the original, and
  the original as it was when cloned. Two people changing the same item are told, and
  one version is picked.
- **Not another Git** (the user): clone, bring in what was deployed since, deploy.
- **Lists kept as records** go across too, for record types marked as lists. People
  and ordinary records never do. Deploy writes these list records directly and keeps
  their ids: the one agreed exception to records changing only through activities.

Releases (above) remain the direction for operations that choose when to upgrade.
Principles and open points: [TEST_AND_DEPLOY](TEST_AND_DEPLOY.md).

## Solutions working together — *Direction*

Solutions are sealed from each other by construction — a script in one can
never touch another's data. **Solutions are never combined with solutions**
(ruled 2026-09-13): an operation runs one solution and one model; there is no
dependency between solutions, no assembled multi-solution SDM, no shared base
solution. Whole-solution reuse — a vendor publishes one solution, many orgs run
it — is the actual business and needs none of that.

The invariant: **solutions exchange data only by calling each other's
activities, never by reading each other's records.** Nothing may assume record
type ids are unique across solutions.

### Modules — how reuse happens (agreed 2026-09-13)

Similar solutions duplicate work (roads and water maintenance both need
dispatch, subcontractor work orders, claims). That is answered by **modules**.
A module is self-contained — its own model, workflow, activities, records and
pages — owned by its designer and installed into a solution.

- **It owns its model, and the solution cannot see or change it.** An ownership
  rule and the commercial protection for whoever built it, *not* a security
  boundary: the records sit in the same operation, backup and audit history.
- **It never knows the host's types.** Where it needs something outside itself
  it raises a **callback** and the solution's own logic answers. A module never
  dispatches; it asks.
- **It exposes callbacks the solution hooks into** (`wo_approved`,
  `assetDetailsNeeded`) — publish/subscribe over the existing hook and `queue`
  machinery, never editing the module's internals.
- **It ships its own pages** (2026-09-22), invisible to the host's page editor
  and menu builder. How they are opened is to be worked out with modules.
- **Why this works where combining did not:** a module only has to work with
  its host. Modules need *distinct* ids, not *agreed* meanings — uniqueness is
  easy, agreement is impossible.
- **Upgrades follow the component rule** — no automatic updates; the solution
  designer propagates deliberately. Mechanics wait for a real module.

This splits two trades: people who build solutions, and people who build
modules for them. **Sequencing (ruled 2026-09-22): modules wait** until a
solution can do everything it needs on its own; until then a solution needing
bespoke UI gets a component built in the repo registry. **Whether they are built at
all is open** (the user, 2026-12-30): with an AI doing the copying, what solutions
repeat may be small enough to live with. Booking is the test (below). **The
component supply
chain is unaddressed**: how someone else builds, distributes and versions a
component — only the posture (no automatic updates, pinning) exists.

### Connections

- **Solution connector** — a hook in one solution that calls an activity in
  another. The target activity's attribute list is the contract; the committed
  source activity is the trigger; a small field mapping is the wiring.
- **External connection** — **inbound**: an external system calls a Fluxus
  activity through the existing headless door; the missing piece is machine
  credentials (API keys with roles). **Outbound**: a hook calls an external API
  through an HTTP service module — the registry is the slot; the module isn't
  written. An org may put a thin **gateway solution** in front, whose
  activities are the stable public contract.

Separate operations stay walled, and connect only the flows that must cross;
org-wide reporting is meant to look across operations, which absorbs most of
the demand for combining.

## Booking and scheduling — *each solution's own* (agreed 2026-12-31)

**The platform has no scheduling service.** A solution that takes bookings builds its own, and how it works is in
that solution's docs. The platform supplies only what any solution can use: the operation's time zone, dates in words,
driving times between addresses, keeping two people from taking the same thing at the same moment, tick boxes and choices shown as not available on a form, a
page starting an activity as it opens, and who holds a role. A service is parked ([SCHEDULING](SCHEDULING.md)) until a
second solution needs the same thing, or a team is too big for a script to work out the times.

## Components over their own backend — *Direction* (agreed 2026-08-04)

A component is model-blind UI wired per page; today it reaches data through
FluxScript over the record roots, and callbacks that run activities. **The
direction is a second door: a component may be wired to named server functions
instead of records**, through the existing **service registry**. No new
storage, no new transport, no bypass of the activity pipeline: this is for the
things that are deliberately **not** records — the platform's own
administration surfaces (users, admins, orgs, billing), which must live in real
tables because authorization data cannot sit inside the system authorization
gates (RBAC_DESIGN §2a, 2026-07-20).

Prove it on a **low-stakes** surface (org profile or billing) before the
administration screens — a bug in a users screen is a lockout. It should absorb
a known cleanup: component registration is duplicated across three registries
(`componentManifests`, `SESSION_COMPONENTS`, `componentSchemas`) and should be
derived from the manifest. Customers authoring components needs registration,
versioning and sandboxing — the Catalogue story; this is a step toward it.

*Considered and rejected:* modelling users and administration in the SDM — it
trades the database's structural enforcement for hook checks and makes the
request path recursive. The audit benefit is taken directly, as an append-only
change ledger over the admin tables.

## The page header — *Built*, standard layout *Direction* (agreed 2026-09-24)

Header, actions and tabs are **placed components**; spec
[AUTO_PAGE_COMPONENTS](../packages/page-runtime/docs/AUTO_PAGE_COMPONENTS.md)
(parked; pieces built one at a time).

**Built:** `PageHeader` (back arrow, title, subtitle); `RecordActivities` (the
actions); the `Tabs` strip, listing slots that carry a `tabName`.

**Direction:** `PageHeader` gains a **status** label whose colour follows its
value; a new page starts with a top panel holding header, actions and tabs and
a scrolling bottom panel. **Errors are a page feature**, drawn at the foot of
every page, reworded for end users; a refused action is always shown in full.
The page's own control over its actions is to be specified separately.

## A calendar — *Built* (2026-12-31)

A standard component, `Calendar`: a page gives it blocks (when, what they say, whose,
and their state) and it draws them by day, week or month; the page's script decides
what a click means. **It knows nothing of bookings, jobs or drives**, so any solution
may use it. The inspections solution is the first, with the drives between jobs and each
day's totals. It draws with FullCalendar 7, behind one file of ours, so it
can be replaced. Spec: [CALENDAR](CALENDAR.md). *Later, as pages need it:* clicking an
empty time, dragging, a column per person (FullCalendar charges for that one).

## Phone and desktop — *Built* (2026-12-30)

A page is built once. Each standard component knows how to show itself on a
phone and on a desktop, and chooses by the screen's size; there are no separate
phone pages or phone components. A phone turned on its side keeps the phone view.
On a phone the page is one scrolling column, a list's rows are cards that open on
a tap, and an activity's form fills the screen. Spec:
[PHONE_VIEW](PHONE_VIEW.md). Tried by the user on a real phone. Made for what the inspections customer portal uses; **staff pages get it
too, but are not yet designed for a phone** — *Direction*, as pages need it.

## Building by AI assistance — *Direction* (agreed 2026-09-13)

Hand-crafting a solution takes too long to be the way solutions get made.
**The end goal: a designer describes a process to an AI assistant and the
platform is built from that description.** The first step is an assistant on the
Workflow viewer ([AI_ASSISTANT](AI_ASSISTANT.md)): it reviews, answers,
and proposes changes for a person to approve (built 2026-12-31).

**The AI writes; the person specifies, reads and tests** (the user, 2026-12-30).
A workflow that does real work has too much detail for most people to write
without mistakes, and one simplified until they can is not a real workflow.
Reading is different: once someone knows the few starting points
(`context.record`, `attributes`, `records`, functions), a script reads almost as
pseudocode, coder or not. So a person reviews what the AI wrote, in the Workflow
viewer and by test runs. Reading shows whether what is there is right; trying it
shows what is missing.

**So scripts are written to be read by someone who does not code:** clear names,
short hooks, and a plain description on every activity and function. This goes in
the assistant's instructions.

The platform suits it: the assistant generates over a closed, validated
vocabulary — a fixed component catalogue, one language, one pipeline — and
emits stored, validated definitions rather than code (rules 5 and 6). What it
proposes passes the same checks as a save by hand, with no privileged write path.

**Shape** (agreed 2026-12-31): the Console runs the conversation and the server
holds the key and the instructions. The assistant can give a review or propose a
change, and **only a person's approval saves**. It can propose only what a person
could set up by hand, named functions included. Running activities to try a change
waits for test operations (*Testing and deploying a solution*).

**An approved change is live at once**, as a save by hand is, even in a solution
with real users (agreed 2026-12-31): it doesn't wait for cloning and deploying, or
for releases. Each one becomes a version in the model's history, so there is a
record and a way back.

**One assistant, attached to any screen** (the user, 2026-12-29): a chat panel
set up with instructions for the screen it is on, not a new assistant for each.
The Workflow viewer first (*Workflows — one kind*), then the page builder. The
person makes no edits there: it reviews and proposes, they approve. **It does not wait for test operations** (the user, 2026-12-30): it
reads, finds problems and proposes without one. Once they exist it can also try a
change before proposing it, and the person can judge what a workflow does.

**Spec first — no spec, no build.** The business's intent — the process, the
people, the rules — is a **separate stored artifact, versioned per solution**.
The assistant generates from it and regenerates when the business changes; the
gain is on the second and third pass, while the spec stays the source of truth.
This is for building a whole solution. **To change an existing workflow, its
description is enough** (agreed 2026-12-31).

**Scoring a spec** — mechanical, always decomposing into named gaps:
**coverage** (the slots a working solution needs, filled or not),
**consistency** (defects between slots — an attribute with no matching field, a
status no activity sets, a role with no activities), **endorsement** (how much
a human confirmed versus the assistant inferred). **Scenarios beat the score**:
walkthroughs run against sample data in a test operation are pass/fail. **The
interview is inverted**: the assistant proposes a full draft, the designer
corrects. **The gate is publishing, not building.**

**Idea — standard practices** (the user, 2026-12-30): a library of proven ways to
do common things in a workflow, which the assistant draws on and solutions share.
A general direction, not a rule: a solution may work its own way where that suits
it. Not worked out.

**Idea — planning a whole operation** (the user, 2026-12-31; too early to design).
Today's assistant works on one workflow at a time. The user would give it a general
overview of an operation and have it suggest the workflows and activities needed, then
build each workflow with it. A whole operation needs more structure than one workflow
does, cold reviews included; one workflow is straightforward enough without. How it
might go (Claude's suggestion, not agreed):

1. From the overview, the assistant drafts a plan: the record types, the roles, each
   workflow and what it is for, and how they connect. The person corrects it, and it is
   saved with the solution. This plan would be the spec above, or part of it.
2. **A cold review of the plan** before anything is built, since a mistake in it is
   copied into every workflow.
3. Each workflow is built one at a time from the plan, and checked against it.
4. **A cold review of the whole operation** at the end: real situations followed from
   start to finish across the workflows, then tried in a test operation.

The tool would run the reviews itself, so nobody has to remember to ask; the person
decides what to do about what they find.

**Load-bearing groundwork:** the component manifest is the assistant's prompt
(single-source the three registries); validator errors must be structured (path
and reason); docs are prompt material.

**Open:** what the spec artifact is called and where it is stored, the score's
weighting, how sample data is generated (test runs need it too).

## AI before humans — *Idea* (noted 2026-11-03)

AI *doing the work* inside a running solution, so a person is involved only as
a last resort. Philosophy only.

- Fixed rules do as much as they can; AI does planned AI steps and what the
  rules can't finish; a person gets only what the AI can't finish.
- Measurement decides each handover — checks with weightings, not the AI's own
  confidence. The checks are unknown until real cases show what comes up.
- Every decision and outcome is recorded, so the checks can improve.
- Cost is measured too, a person's against the AI's for the same work.

## A chat in place of most screens — *Idea* (the user, 2027-01-01)

The screens are only surface. What lasts is underneath: the data, record types,
workflows and activities. If those are described well enough, most screens need not be
designed: an activity is done by fixed rules or by AI with no screen, and where a person
is still needed, they work through a chat built from the workflow.

- **A task** is a result to reach, the activities allowed to reach it, and a check that
  it is done. Who does it is separate. A task may be split, each step going to fixed
  rules, AI or a person (*AI before humans*); the activities, their checks and the
  activity history are the same whoever does them.
- **A session** is one person's part of a piece of work, with a start and an end: an
  inspector's inspection, from the job landing on their schedule to finishing it. A job
  is then several sessions, each handing over to the next. Each person sees their own.
- **The chat does two things**: asks (a GET) and does (an activity). The AI has only the
  app's activity list and acts as the person, so it can show and do nothing they could
  not. The inspector talks and takes photos, and the area inspections and findings are
  recorded as they go. The records are what is kept; the conversation is how they came about.
- **Entering and reviewing are the same chat.** When entering, the person gives
  information and the AI records it. When reviewing, the AI presents what was done and
  what looks doubtful, and the person asks, looks and decides. So there is one common
  way to do each, rather than a screen per kind of entry or review.
- **One activity holds one conversation**, and the chat is an attribute of it, as a photo
  or a pick list is (the user). Review Claim has a chat and, beside it, the decision as
  ordinary attributes. The chat's settings say what it is about and what it may use,
  which narrows the person's own access and never widens it. Activities done from within
  the chat are entries of their own.
- **The assistant on the Workflow viewer is already this pattern** (the user): the AI
  reviews and proposes, the person asks and approves. Claude Code works the same way.

Suggested by Claude, not agreed: answers may show page components (a map, a list, photos)
inside the chat; a few facts always stay in view; the ordinary forms stay within reach; a
decision is a definite press of a button, never the AI's reading of "okay"; the AI that
reviews is not the one that prepared the work; people are shown the doubtful cases and a
few at random, so that approving does not become a habit.

Missing today: an activity list says what may be done, not what the task is for, how to
go about it, or when to hand over to a person. AI running activities for a user, voice,
and working without signal are not built.

To discuss: what happens when something is added after a session is closed; keeping an
unfinished activity, since a chat can last hours and a form closed today is lost (Claude's
suggestion: the conversation is saved as it goes and the activity holds its id, as with
a photo); which work still
needs a designed screen (lists, overviews, seeing a whole week at once); what it costs
against the person's time saved.

## A status on every record type — *Idea* (the user, 2026-12-29)

Every record type declares its statuses in its configuration, as a solution
declares its roles, and every record has one: the phase it is in. One status
only; a second, seen from another angle, would overcomplicate it. It would give
workflows a standard shape: which activities each status allows, and which
status each leads to. Today a status is an ordinary field that hooks set, and
conditions compare it as text.

To discuss: whether it is obligatory for simple lists too (master data has only
an expiry date), and whether an activity declares the status it leads to or its
hooks go on setting it.

## An app that opens on its own — *Idea* (the user, 2026-12-30)

An app such as a customer portal may need nothing around it: no menu, only
itself. The first version is a rule, built 2026-12-30: a person whose menu holds
one app sees that app and no menu. A public app already opens this way.

To discuss: a setting on the app in the operation's apps list, so that it opens
on its own whoever opens it. The rule goes by the person, so it cannot do that
for someone who has other apps too, such as a member of staff who is also a
customer.

## The commercial layer — *Direction*

Orgs subscribe to the platform (the org row, profile and plan field are Built;
signup and billing are not). Providers publish solutions to the Catalogue; orgs
install them; **entitlement** — a record of who may run what — is the copy
protection, not DRM. Revenue share rides on entitlement. It waits for a second
party to exist.

## Core terms, in one line each

Canonical definitions live in [GLOSSARY.md](GLOSSARY.md); this is the working set.

| Term | Plain meaning |
|---|---|
| **SDM** | A solution's definition of its data and behaviour: record types, workflows, activities, hooks. |
| **Record type / record** | A collection definition (e.g. Assets) / one entry in it. |
| **Activity** | The unit of action and the only way data changes; headlessly, a callable function. |
| **Activity run** | One run of an activity, whoever starts it — a person through an app, the workbench, or a hook (`addActivity`). All or nothing. |
| **Workflow** | An ordered list of activities from the solution's pool: a record type's (everything that can happen to its records) or an app's (what a person does through it). |
| **Hook** | A FluxScript script on an activity: before = gate, after = effects. |
| **Activity history** | The append-only record of who did what, with what inputs. The audit spine. |
| **Attachment** | A stored file's row in `attachments`; attributes hold its id. |
| **FluxScript** | The one scripting language (expressions → queries → scripts). |
| **App** | The thing that is built; for now a UI app is a page. Has one list of the activities and reads it uses. Picked into an operation's **apps list**, where each app has its own id, name, roles and definition; the **app menu** points at apps in the list. |
| **Page** | A stored, validated screen definition rendered by the page runtime; for now, what a UI app is. |
| **Component** | A model-blind UI block wired to the SDM per page; reused, never rewritten. |
| **Solution** | The shippable design bundle: SDM + pages + roles. No data. |
| **Operation** | A business unit running one solution: its records, users, role assignments, apps list and app menu. |
| **Org** | The subscribing business everything hangs under. |
| **Console / Runtime / Platform** | The builder's app / the end user's app / our own app above every org. Always named in full, so a bare "app" means a solution's app. |
| **Automation** *(direction)* | An app with no UI, run by a schedule, an event or an outside caller. |
| **Module** *(direction)* | A self-contained unit installed into a solution — its own model and records, hidden from it, reached only through callbacks. |
| **Test operation** *(direction)* | An ordinary operation for trying things out, with test users and dummy or copied records. |
| **Clone / deploy** *(direction)* | A copy of a solution to change and test in / putting its changes back into the original. |
| **Release / pinning** *(direction)* | One numbered snapshot of a whole solution / an operation staying on one until it opts to move. |
| **Solution connector** *(direction)* | A hook in one solution calling an activity in another. |
| **Catalogue / entitlement** *(direction)* | Where solutions are offered / the record of who may run what. |

## Reversals log

What was decided and then dropped, oldest first. Each entry: what it was, when
it went, and why. The current rule is in the section named.

- **Activities stored inside their workflow** (2026-08-08) → dropped
  2026-10-10 for the activity pool, when one activity came to serve several
  workflows. *Apps.*
- **The record type is the app** (CLIENT_TRUST_BOUNDARY §1, 2026-08-09) →
  dropped 2026-09-28: the app became its own definition; a record type for an
  app is kept only where an app has state of its own. *Apps.*
- **Partition-fetch + filter, and the synchronous Store** (Phase 4,
  2026-07-12) → dropped 2026-09-25. The server loaded an operation's every
  record, with histories, into memory per request; it failed at 1,429 records
  (a page with eight lists did the whole load eight times). The cost grew with
  the operation, not the request, and no retention policy bounds millions of
  live records. Keeping operations in memory between requests was offered and
  rejected — no caching of data. *Loading only what a request needs.*
- **Retention as the runtime's speed guarantee** (2026-09-13) → dropped
  2026-09-25 with partition-fetch; retention stands for legal reasons.
  *Data retention.*
- **Solutions combined with solutions** (composition, 2026-07-26/27) → dropped
  2026-09-13. Combining only works if overlapping types *agree* — two
  solutions' Assets meaning one canonical thing across independent publishers,
  a standards problem that does not get solved; a base solution only moves it.
  It would have cost a package manager in the data path, built before any
  customer needed it. *Solutions working together.*
- **A record keyed on its own field** (`id_field`) → retired 2026-09-18. A
  deleted code stayed reserved forever, a rename left the id saying the old
  code, and two types numbering something `1.0` collided. *Record identity.*
- **No deletes in production** (operation lifecycle state, dev vs live) →
  reversed 2026-09-21, same day: publishing governs the SDM and pages; data
  needs no dev/prod split, and removing a duplicate is ordinary work.
  *Deleting.*
- **The page draws header, actions and tabs itself** (2026-09-23) → dropped
  2026-09-24 after cold review: a component drawn outside a slot loses what its
  container gives every placed component (action runs, `{{ }}`, refresh,
  errors). *The page header.*
- **A blank stored as `''`** (since the first proof of concept, never ruled) →
  reversed 2026-09-26. A record query read `''` as null while the rest of the
  DSL read it as text, so one field needed `is null` in a filter and `= ''`
  beside it. Dev's 2,112 blank fields were converted. *A blank is null.*
- **App as a solution-level definition containing pages and automations**
  (2026-09-28) → superseded 2026-10-04, then 2026-10-15 and 2026-10-17.
  "App (module)" and "app-triggered run" were retired with it (2026-09-28).
  *Apps.*
- **The adoption posture** (July) — a solution that declared no roles read
  open → reversed 2026-10-11: what a user saw flipped on whether any role was
  declared, and the menu disagreed with the pages (found on inspections).
  *Access.*
- **Denied reads as not found** (RBAC_COMPACT, 2026-07) → reversed 2026-10-12:
  showing nothing misleads more than saying access is denied (inspections'
  Quote tab read as "no quote"). *Access.*
- **"The page is the app" and "instance"** (2026-10-04) → reversed
  2026-10-15; "instance" dropped as ambiguous. **An app removes activities
  from either workflow** (2026-10-04) → replaced 2026-10-15 by conditions,
  since availability changes with state. **A page's own activities run on the
  page's record** (2026-10-04) → 2026-10-15: they run on the app. *Apps.*
- **The 2026-10-15 apps design** → reversed 2026-10-17 (the user, revisiting
  from scratch): "app" as a page set up in an operation (app is the built
  thing again; "config" for an app in the list ruled out the same day); a page
  registering record types and offering their whole workflows (now an explicit
  list); menu fields on the app with both the app's and page's roles (now a
  menu of pointers, roles only on the app); GETs needing no registration (now
  listed like activities); runs with no app for anyone with Console access to
  the solution (now operation admins only — a designer should not see an org's
  records by default). *Apps, Access.*
- **The solution's default menu and the operation's override** (2026-07-26;
  menu groups direction 2026-07-31) → dropped 2026-10-17, built 2026-10-18:
  an operation admin picks apps into the apps list; `sdm_menus` dropped
  (migration 0023). *The operating model.*
- **Page access lists and menu item roles** (`PageDef.access.open`) → dropped
  2026-10-17/18: two layers that could disagree; who may run an app is set
  only on it. *Access.*
- **Opening a page by its path** (`services.page.open`, `OpenPage`, `page=`
  URLs, 2026-08-27) → removed 2026-10-18; a one-off script rewrote every link.
  A page record of `one` instance per operation went the same day. *Apps.*
- **A condition on opening a page** (parked 2026-10-11) → dropped 2026-11-08,
  not needed. *Access.*
- **Client handles, the runner, and opaque request strings**
  (CLIENT_TRUST_BOUNDARY, 2026-08-08) → dropped 2026-11-08, for an app
  security review some day. *Loading only what a request needs.*
- **A file held by value** in each attribute (ATTRIBUTE_TYPES_FILES_SCALARS §4,
  §8, July) → dropped 2026-12-18: the details were copied into every entry and
  field; the user wants one place for a file's details. Cost: a cleanup bug
  could now remove a file still pointed to, so the cleanup deletes only
  `pending` rows. *Files.*
- **An automation entry written as a record only**, with no gates, roles or
  hooks (2026-12-18) → reversed 2026-12-21 after cold review: it made a second
  way for an activity to happen. With it went **"a workflow triggers another
  by creating a record, never by calling an activity"** (CLIENT_TRUST_BOUNDARY
  §1, DATA_THROUGH_ACTIVITIES, engine SPEC). *Activity runs.*
- **A failing after hook undoes only its own changes** ("history stays
  truthful" — DSL_SPEC §6, PDF_SERVICE §6) → reversed 2026-12-21: the hook's
  work is part of what the activity means, and a half-done run is a state
  nobody designed. *Activity runs.*
- **Only an app's activity list may carry a condition** (apps Part 2,
  2026-10) → reversed 2026-12-21, built 2026-12-29: it made two kinds of
  workflow where one will do. *Workflows — one kind.*
- **Failed emails get no handling in the platform** (2026-10-10) → reversed
  2026-12-24: a failure could reach only the server log, where no person
  looks. Emails are now recorded with their outcome and failures shown to
  admins; the follow-up itself stays human. *Documents and email.*
- **Nobody reaches an operation without signing in** (No role, no access,
  2026-10-11; only listed people enter an operation; activities run only
  through the Runtime or the Console; server "no anonymous mode") → amended
  2026-12-26, direction, not built: customers must enquire on a public web
  page with no account (the inspections pitch). One built-in role, Public
  user, whose public apps the Runtime opens without sign-in (a separate
  Public Runtime app, proposed 2026-12-26, was dropped 2026-12-27);
  everything else stays strict. *Access.*
- **GETs stay outside read conditions** (RECORD_READ_CONDITIONS, 2026-10-11)
  → reversed 2026-12-27, direction, not built: an author who forgets a GET's
  filter leaks every record, and a public page's dropdowns would leak to
  anyone. GETs are filtered at the source, with a "reads all" mark for the
  exceptions. *Access.*
- **`services.notify.email` "preferably queued"** (DSL_SPEC, inspections SPEC
  *Emails*) → reversed 2026-12-24: an email is sent once its activity is
  saved, by itself, like a file kept only once an entry holds it; `queue` on
  it is refused. *Documents and email.*
- **The org owner is not an org admin** (USERS.md, 2026-08-04: the owner
  appoints admins and appoints themselves one to do admin work) → reversed
  2026-12-27: only the owner appoints org admins, so withholding the grant
  bought nothing but a step on every new org. Registration now writes the
  owner's `org_admins` row — ordinary, listed, removable. *Access.*
- **A page fetches the whole record it is about** (`records.get` through an
  app: every field, the whole activity history, and referenced records two
  levels deep, CONSOLE_RECORD_FETCHING) → reversed 2026-12-27, built
  2026-12-28: what the page did not show was still in the browser, activity
  history included. Through an app the browser gets only what a GET returns or
  an activity's form needs; the workbench keeps the whole record.
  *Apps*, [PAGE_RECORD_DATA](PAGE_RECORD_DATA.md).
- **A sealed note for a visitor's one-time code, no table; the magic link key
  in new columns on `records`** (PUBLIC_ACCESS, 2026-12-27) → reversed
  2026-12-28: one `public_access` table holds both. The note needed a keyed
  secret, could be replayed and counted no tries; columns on `records` would
  ride along on every record read. *Direction — public access.*
- **Public user on a record type's read list, the author's choice**
  (PUBLIC_ACCESS, 2026-12-26) → reversed 2026-12-28: one grant opened the type
  on every public page. Public user can never be granted read; a magic link's
  record and GETs marked Reads all records are the only ways in. *Direction —
  public access.*
- **Reference fields read-checked on submission, and no name sent for a
  referenced record the caller may not read** (built 2026-10 and
  2026-12-28) → reversed 2026-12-28, built the same day: the author put the field on the
  form, which grants it; the record must still exist, and a wrong id is the
  hook's to stop. *Access.*
- **A magic link opening a second page, named in the form app's definition;
  public apps shown in signed-in users' menus** (PUBLIC_ACCESS, 2026-12-26/28)
  → reversed 2026-12-28: one page shows the form before and the record after;
  more pages or menus would build a system for people who are not users.
  *Direction — public access.*
- **Emailed sign-in links for a visitor made a user** (PUBLIC_ACCESS §4 C,
  2026-12-28, direction, never built) → replaced 2026-12-29 by an emailed
  one-time code: the sign-in provider supports it, it proves the email at every
  sign-in, and visitors already know it from the public form. *Access.*
- **Anyone may create a sign-in account; one that was never added sees nothing**
  (RBAC phase 1, 2026-07-19) → reversed 2026-12-29: nothing proved the email,
  and every grant is keyed on it, so an account could be made with someone
  else's. Open sign-up goes; the platform makes the account for a person who
  has been added, so they have either none or a finished one. *Access.*
- **Test runs before the assistant** (agreed 2026-12-30) → reversed the same day
  by the user: testing helps people first, and the assistant can read and propose
  without it, so it should not wait. *Building by AI assistance.*
- **Queries read dates in UTC** (SERVER_DATA_LOADING ruling 18, 2026-09-25) →
  the operation's time zone, 2026-12-31: a date turned over at 11 in the morning in
  Melbourne. *Operation time zone.*
- **A platform scheduling service** (agreed 2026-12-30: given the crew, the jobs
  and the settings, it would return the times to offer) → parked 2026-12-31 by
  the user, before any of it was built: a general design drawn from one solution,
  which needs much less. *Booking and scheduling.*
- **The assistant as an agent on the server that saves and runs activities**
  (agreed 2026-09-13) → changed 2026-12-31, before any of it was built: the Console
  runs the conversation, since checking and drawing a change happen there, and it
  can only propose. Running activities waits for test operations. *Building by AI
  assistance.*
