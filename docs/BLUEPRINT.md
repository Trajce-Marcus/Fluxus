# Fluxus — Blueprint

The authoritative short version of what the platform is and will do, in plain
language. Deeper detail: [VISION.md](VISION.md) (why), [ARCHITECTURE.md](ARCHITECTURE.md)
(how the parts connect), [GLOSSARY.md](GLOSSARY.md) (canonical terms — it wins on
definitions), [ROADMAP.md](ROADMAP.md) (build phases). Each section is marked
**Built**, **Direction** (agreed, not built) or **Idea** (noted for later
discussion, not agreed — not a basis for building).

## The idea

Organisations fragment because every app brings its own tables and its own API.
Fluxus is **model-first**: record types, workflows, and activities are defined
once in a **Shared Data Model (SDM)** — each solution carries its own — and
every app, page, and integration is a projection over that model, scripted in
one language. Apps come and go; the model accumulates.

## Who's involved

- **Fluxus (the platform)** — the multi-tenant infrastructure: the two apps, the
  server, the data stores.
- **Org** — a subscribing business (e.g. a water-maintenance company). Owns its
  users, data, and installed solutions.
- **Solution provider** — whoever authors a solution: the org itself, or a
  third-party vendor selling through the future Catalogue.
- **End user** — a person in an org doing daily work in the Runtime app.

## Architectural component matrix — *Built*

| Domain | Component | What it does | Runs as |
|---|---|---|---|
| **User interface** | **Console** | The builder's app: author the SDM, build pages, run the workbench (raw record/data tooling), administer operations, roles, publishing. | Browser app — `@fluxus/console` |
| | **Runtime** | The end user's app: sign in, see your operation's menu, use its published pages. Shows the solution's identity, not the platform's. | Browser app — `@fluxus/runtime` |
| | **Platform** | Our own app, above every org: register an organisation and its owner. The tier that answers who creates an org and who sees across orgs; usage, billing and cross-org entitlement land here. | Browser app — `@fluxus/platform` |
| | **Page runtime** | Turns a stored page definition into working UI against live records; embedded by both apps. | Browser library — `@fluxus/page-runtime` |
| **Model** | **SDM** | A solution's definition of its data and behaviour: record types, workflows, activities, hooks. Validated at save; versioned in the database. | Stored config artifact |
| **Business logic** | **Activity engine** | The one pipeline every change goes through: availability gate → capture → validate → before hook → persist → after hook → history. Never reimplemented. | Shared library, browser + server — `@fluxus/engine` |
| | **FluxScript (DSL)** | The one scripting language — a SQL/JavaScript blend — for every expression, query, and hook. | One interpreter, browser + server — `@fluxus/dsl` |
| **API** | **Server** | Activities are the API: every caller (page, workbench, external system) changes data only by running an activity. | Serverless functions — `@fluxus/server` |
| | **Client** | The browser apps' door to the server: fetches the data snapshot at connect, sends activity runs. | Browser library — `@fluxus/client` |
| **Data** | **Transactional store** | Live records as flexible JSON, partitioned per operation — fast writes, serves the running apps. | Postgres (Neon) |
| | **Reporting store** | Relational tables projected from the activity stream — querying, BI, cross-operation views. | Postgres schemas (same Neon in v1) |

**Reporting is parked (the user, 2026-11-03).** No reporting is built, and
nothing reads the reporting tables. What exists, written on every activity run
since 2026-07-12 (`databaseStore.ts`, `projectionAttributeRows`), in the same
Neon database as `records` and the same statement as the history entry:

- `rpt_activities` — one row per history entry: operation, record id, record
  type, activity id and name, author, timestamp.
- `rpt_attributes` — one row per value captured in that entry, pointing at its
  `rpt_activities` row: `key`, `value` as text, and `waive_desc` for a waived
  value. Lists and objects flatten to dotted keys (`tags.0`,
  `before_photo.hash`); empty lists leave no row.

So each entry is held twice: in the record's own `activity_history` (what the
apps read) and here. The shape looks right; whether to keep writing them,
where reporting lives, and the `rpt_` names (never endorsed by the user) are
decided when reporting is taken up — not before. They keep being written as
today until then.

Discussed the same day, not ruled: **one database for now**, holding the
transactional tables (the application's alone) and reporting (a schema per org,
read only by that org's reporting logins). Later, a **reporting database per
org** is far simpler than a transactional one per org — it is written only by
the copy from the history, never read by the apps, and rebuildable — its one
cost being that the copy then runs just after the history entry, through a
queue, so reports lag. A transactional database per org waits for a real
reason (a customer's isolation or data-residency need, or size).

## The operating model

**Built:** A solution — one bundle of SDM + pages + roles — is
authored in the Console. An **operation** links to exactly one solution and
runs it for real: its own records, users, role assignments, its **apps list**
(the solution's apps it uses, each with its own name, roles and definition) and
its **app menu** (2026-10-18). Two operations can run the same solution with fully separate
data and people — **the operation is the data boundary, and separation is a
choice**: an org that wants one shared pool of jobs runs one operation, and
models internal structure (regions, teams) as fields inside the SDM rather
than as extra operations. End users sign into the Runtime app, which opens the
apps of their operation they may run, from a menu the server builds for them. The database — not the
repo — is the source of truth for a solution's config and pages.

**Reversed 2026-10-18 (apps Part 2 step 2, [APPS_AND_INSTANCES](APPS_AND_INSTANCES.md)):
the solution's default menu and the operation's menu override.** A solution
used to ship a default menu that each operation inherited or replaced
wholesale (2026-07-26). Dropped by the user's 2026-10-17 rulings: an operation
admin picks the solution's apps into the operation's apps list, and the
operation's app menu points at apps in it ("no role there, just a pointer").
The step 2 migration script built each operation's apps and menu from it, and
step 3 dropped it (migration 0023, 2026-10-18); an old model imported or rolled
back has its default menu dropped.

**Direction:** an org gets solutions two ways — author them, or install them
from the **Catalogue**. Installed solutions carry provenance (the `origin`
columns exist today; the install path doesn't).

**Built 2026-10-18, as directed 2026-10-17 (spec [APPS_AND_INSTANCES](APPS_AND_INSTANCES.md)):**
the solution's default menu and the operation's menu override went. An operation
admin picks the solution's apps into the operation's apps list, each with its
own id, name, roles and definition, and the operation's app menu points at
apps in that list (§ Apps).

## Rules the platform never breaks — *Built*

1. **All change goes through activities.** Records are never edited directly;
   every mutation, from any surface, lands in the append-only activity history.
   That history is the audit trail, the only log, and the source the reporting
   layer is projected from — so reporting can never miss a change. ("The only
   log" is about **working data**. Performance logging is a different thing,
   entirely disconnected from it — see *Performance logging*.)
   *Direction (2026-10-17, apps Part 2):* one exception — the Console writes
   the apps in an operation's apps list directly, not through activities, since
   setting up an app is not working data; every such change still leaves a
   history entry on that app's record.
2. **One language everywhere.** A query written for a page binding is the same
   language as a hook or a headless call.
3. **Scripts are scope-blind.** A script never names its org or operation;
   scope is injected. No script ever needs rewriting when the hierarchy grows.
4. **History is never edited.** Mistakes are reversed by compensating
   activities; published versions are append-only, rollback = republish.
5. **Everything validates at save time.** Config and pages are checked against
   the model before anything runs — the guardrail that makes AI-authored
   artifacts safe.
6. **Pages are data, not code.** A page is a stored, validated definition
   interpreted at render time — no compile step, no arbitrary bundles.

## Access — *Built and Direction* (ruled 2026-10-11)

**Built: no role, no access.** Two checks, both strict once sign-in is
configured:

- **Entering an operation** — only the people listed on it (`op_users`, or an
  op admin). Unchanged since 2026-08-02.
- **Inside it, roles.** An app in the operation's apps list runs only for a
  role it names (since 2026-10-18); a record type reads only to a role its read
  list names; a menu item shows only to someone who may run its app. **A
  solution that declares no roles shows nothing.** Only an environment with no
  sign-in configured at all stays open.

**Reversed 2026-10-18 (apps Part 2 step 2): page access lists and menu item
roles.** A page used to name who may open it (`PageDef.access.open`), and each
menu item named who may see it — two layers that could disagree. Dropped by the
user's 2026-10-17 rulings: who may run an app is set only on it in the
operation's apps list, the page carrying no roles "for now", and a menu item is
"just a pointer". The step 2 script gives each app its page's old access list as
its roles.
*Refined 2026-11-03:* a page may carry **default roles** — the roles a new app
made from it starts with, which the operation admin changes freely. They never
decide who may run anything, so the two layers stay one
([APPS_AND_INSTANCES](APPS_AND_INSTANCES.md) §3.3; a limit was considered and
rejected for that reason).
*Refined 2026-11-03:* **an app is never removed, it is expired** — "let's not
delete anything" (the user's). An expired app no longer runs and leaves the
menu, but stays in the operation's apps list with its history, read-only
([APPS_AND_INSTANCES](APPS_AND_INSTANCES.md) §3.2). The same idea is expected
to retire an old version no longer used, once versioning lands (the user's; § Versioning).

**Actions follow the page and the record type.** Whoever can open a page sees
its actions; an action is restricted further only where it matters, by its
availability condition (e.g. a payment only for admins). On the server, an
action on an existing record is refused unless the caller may read that
record's type.

**Reversed 2026-10-11: the "adoption posture".** Since July a solution that
declared no roles read open — every page and record type visible to everyone
let into the operation — while the menu filtered by role regardless. The
user's ruling: access is always set up, so no role means no access. Dropped
because it made what a user saw flip on whether a solution happened to declare
any role, and the menu disagreed with the pages beside it (found on the
inspections solution, whose menu vanished while its pages stayed open).
Solutions with no roles in dev (next-solution, primary-school-victoria,
inspections) go dark until roles are set up.

**Direction — page-level checks on the server come with apps Part 2**
([APPS_AND_INSTANCES](APPS_AND_INSTANCES.md)). *Partly built 2026-10-18 (step
2): every Runtime call names its app, and the server checks the app is the
operation's and the caller holds one of its roles, and that the caller may read
every record the call sends, reference fields included; a call with no app is
an operation admin's, who reads every record in it. Since step 3 (same day) a
run and the offered actions are also checked against the app's own list, the
call names its record type, and the app's condition on the item must pass;
since step 4 a GET too must be on the app's list or be called by a listed
activity's form (a dropdown's datasource), its item's condition passing.* Today a call carries the action
and its record, not the page, so the server cannot tell which page it came
from, and a create — which has no existing record to check — is not
role-checked. Part 2 makes every call from the Runtime carry the id of its
**app** in the operation's apps list, which holds the roles that may run it and
covers apps with no record type. The server checks every call against that
app, its list and both conditions, and record read rules still apply inside an app. A call with no app
is refused unless the caller is an **admin of that operation**, who then reads
every record in it whatever their roles, and nothing in operations they are
not admins of (ruled 2026-10-17; it replaces 2026-10-15's "Console access to
the solution", and closes today's hole where any operation user can run a
script reading every record type). Activities run for users only
through an app in the Runtime, or on records directly in the Console (ruled
2026-10-17). Who may open a page moves from the page (`access.open`) to the
app in the apps list, and menu items lose their own roles (2026-10-17). Not treated as a gap
until then (the user's call).

**Built — the server decides which actions are offered (agreed and built
2026-10-11, spec [ACTIONS_OFFERED_BY_SERVER](ACTIONS_OFFERED_BY_SERVER.md)).** The browser
used to evaluate an action's availability condition to decide whether to draw
its button, and the server evaluated it again when the action ran. In the
Runtime the browser had no signed-in user (no email, no roles), so a condition
about the user hid the button from everyone. Now the server answers which
actions a record offers the caller (`page.activities`), with the real user,
and the browser draws only those — Runtime pages and the Console workbench
alike; the browser no longer receives actions' availability conditions. A
form's own question conditions stay in the browser, since they react to
typing. Action buttons in a list's rows are not yet asked about: they show,
and the server refuses them when run. The user's wider aim: the server does
more of the work before a page reaches the browser, for needs not yet
identified.

**Built — a record you may not read says so (ruled and built 2026-10-12).**
A record that exists but that the caller may not read answers **"Record access
denied"**; only a record that does not exist answers "not found". It applies
where a record is asked for: opening one (a page by link, a record fetched by
id), running an action on one, and a record pointing at one the caller may not
read — the server names that reference as withheld, and the page shows "Record
access denied" in the section that would have shown it. Lists are unchanged —
they are lists of what you may see, and simply leave out the rest — and so is
the list of actions a record offers, which answers empty for a record you may
not read: it shows what you can do, and is not a request for the record (the
user's distinction).

**Reversed 2026-10-12: "denied reads as not found"** (RBAC_COMPACT, 2026-07).
A hidden record and a missing one were made indistinguishable, so that a
refusal never confirmed a record existed. Dropped by the user's ruling:
showing nothing misleads more than showing that access is denied — found on
the inspections Quote tab, where an inspector would have seen blanks that read
as "no quote".

**Direction — read conditions (agreed 2026-10-11, spec
[RECORD_READ_CONDITIONS](RECORD_READ_CONDITIONS.md), not built).** A role's read of a
record type can be narrowed to the records an expression lets through, e.g.
an inspector reads only the jobs assigned to them. The server applies it
wherever it hands records out directly, and a record not let through answers
"Record access denied" (not found until 2026-10-12, above). GETs and hooks stay outside it and filter for themselves. This takes
up the per-record read access that RBAC left out of its first cut "until a real
modelling need appears"; the inspections solution is that need. A condition on
opening a page, for ad hoc page rules, was considered in the same discussion and
parked for apps Part 2. *Dropped 2026-11-08 (the user):* not needed; who may
open an app stays its roles alone.

## Deleting — *Built and Direction* (ruled 2026-09-21)

**Built.** The DSL has `delete()` — `r.delete()`, or
`records.<type>.where(...).delete()` in bulk — and it destroys the record **and
its history**. That is deliberate: a delete is for a record that should never
have existed. Keeping a record while taking it out of circulation is a
different act, done by marking a field the author declares and their queries
filter on, the way the projects solution uses `expired`. **The platform does not
own that flag** — whether a removal is real or a mark is the implementer's
decision, made per solution.

Rejected on the way here: a parallel DELETED record type per type (a record type
defines shape and behaviour, not a place to put things — and nothing retypes a
record), one DELETED type for everything (custom fields are per type, so a
heterogeneous bucket has no schema to read back through), and a platform-owned
live/deleted state with automatic filtering.

The audit of a deletion lives on the record the **deleting activity** was
anchored to — the ids it named, and the reason if the author captured one —
never on the record destroyed. So a delete activity must be anchored on
something that outlives the run.

**Reversed 2026-09-21 (same day): "no deletes in production" is dropped.** The
ruling was that deleting is a setup-only capability, gated by an operation
lifecycle state — in development vs live, one-way, delete refused after the
flip. It was reversed on reflection the same day: **publishing governs the SDM
and pages; data needs no dev/prod split.** A solution is expected to ship the
tools to manage its own data, and removing a duplicate stock item is ordinary
operational work, not something only an implementer may do before go-live.

So no operation lifecycle state is planned, and delete is guarded the way every
other change is: it runs inside an activity, so the availability gate, roles and
hooks all apply, and the referential check refuses it while anything still
points at the record.

**A delete is refused while something still points at the record** — the error
names what is holding the reference, so records are removed from the bottom up.
A subtree deleted in one run is fine: the check runs over the whole staged set,
so a child on its way out does not count as a reference holding its parent.

**Two things left open.** Reporting rows projected from a deleted record's
history are not purged with it (deferred, and pinned by a test). And **erasure**
— removing one person's data from records and history entries that themselves
stay — is not this, and is not a platform capability: an implementer builds the
tool, selects the records, and the hooks do the work.

## Record identity — *Built* (ruled 2026-09-18)

**Every record gets its own id, issued by the platform** — a UUIDv7, unique
across every record type in the operation. Nothing in the model names it, and
nothing may set it.

A record type could nominate one of its own fields to key on (`id_field`), and
the projects solution keyed its WBS and CBS on their codes. That made a business
value load-bearing in three ways nobody had asked for: deleting a node reserved
its code forever, because the reporting rows that outlive the record still
address it; renaming one left the id saying the old code while the field said
the new one; and two record types numbering something `1.0` collided outright,
as would a second project reusing the first's codes. **A code is a value;
identity is the platform's.** `id_field` is retired from the model — no future
solution can opt in.

What follows from it:

- **Uniqueness is now stated, not inherited.** A natural key was unique because
  it *was* the id. A type that needs a value unique declares it on the field.
- **Uniqueness scoped to a parent is an open gap** — a WBS code unique within
  its project rather than across the operation has no expression in the model.
  Global uniqueness was an accident of the old scheme, not a decision.
- **Existing records keep the ids they have.** Nothing parses an id, so old
  value-shaped ids and new UUIDs coexist; no re-keying migration was run.

## A blank is null — *Built* (ruled 2026-09-26)

**A record field that holds nothing holds null, never `''`.** A new record's
fields start as null unless the model gives a default; text that is empty or
only whitespace is stored as null, whatever the field's type — from a form, a
hook or a GET alike. So there is one way to ask whether a field is blank,
everywhere: `is null` / `is not null`. `''` in a script is empty text and
nothing else.

**Reversed: blank as `''`.** Fields started as `''` since the first proof of
concept, a convenience never ruled on. It split the language: a record query
reads `''` as null (SERVER_DATA_LOADING ruling 12), while the rest of the DSL
read it as text, so the same field needed `is null` in a filter and `= ''`
beside it — five shift-report lists came back empty for exactly that. Dev's
stored blanks (2,112 fields) were converted and the model's `= ''` / `<> ''`
tests rewritten to `is null` / `is not null`. History entries are what a person
submitted and are left as they were. An empty list on a multi-value field
stays `[]`, as before (the user's call, 2026-09-26).

## Versioning and upgrades — *Direction* (agreed 2026-07-27)

- A **release** is one numbered snapshot of a whole solution — the model plus a
  chosen set of page versions — cut by the solution owner when ready. (Per-page
  and per-model version history is Built; the bundling is not.)
- Operations **pin** a release: they stay on it until they choose to move.
  No forced upgrades — a provider with hundreds of orgs publishes a new release
  and each org migrates on its own clock. An unpinned operation follows latest
  (today's behaviour becomes the default case).
- **Components** (the platform-supplied UI blocks pages are built from) version
  and pin separately, since they sit outside solutions. Until they are loadable
  artifacts, the interim rule is discipline: component changes must be
  backwards-compatible; a breaking change means a new component name.
- The known hard problem, deliberately open: a release that changes the model
  needs a data-migration story before a live operation can move to it.

## Data retention — *Direction* (agreed 2026-09-13)

Retention is set **per operation, per record type** — not per solution. The
solution defines what a record is and when it is *finished* (`complete_when` in
the SDM — a business rule, the author's job). The operation decides **how long
to keep it**, because retention obligations are legal and jurisdictional and
belong to the business unit holding the data, not to whoever authored the
model. Two operations running one solution will differ, legitimately.

An operation admin sets it through an **admin tool in the workbench**: the
operation's record types listed, a retention window against each, and what
happens when it expires.

Three things it must not break:

- **History is never edited** (rule 4). Retention **archives**; it never
  rewrites. Completed records leave the transactional store and the relational
  copy remains — the archival design already in
  [ARCHITECTURE.md](ARCHITECTURE.md).
- **Direct class is never trimmed.** Business truth stays. What a policy may
  age out is `system` class — apps, notifications, engine-authored entries.
  Class is the guard rail on which record types may carry an aggressive policy
  at all.
- **Leanness of the transactional layer depends on it.** Retention is not only
  a compliance feature: partition-fetch queries are viable only on small
  partitions, so this is what keeps the runtime fast. *(Reversed 2026-09-25 as
  the runtime's speed guarantee — see* Loading only what a request needs *below:
  the server stops fetching partitions, so speed no longer rests on retention.
  Retention still stands for its legal and compliance purpose.)*

Not built — no window, no policy storage, no admin tool.

## Loading only what a request needs — *Direction* (agreed 2026-09-25)

**The rule, the platform's first: every client gets only the data it needs** —
a GET, an activity, anything — **and so does the server**: it reads from the
database only what a request touches. It must hold at millions of records per
operation. Spec: [SERVER_DATA_LOADING.md](SERVER_DATA_LOADING.md).
*Built 2026-09-25: all three steps — no history read; the server's database
store reads on demand and writes through, one transaction per run; record
queries run as one SQL statement each, and a filter that cannot become SQL is
refused at save and when it runs. The Console workbench took the whole
operation at connect until 2026-11-09; it now fetches what each screen shows
([CONSOLE_RECORD_FETCHING.md](CONSOLE_RECORD_FETCHING.md)), and nothing fetches
a whole operation.*

**Reversed: partition-fetch + filter, and the synchronous Store** (Phase 4,
2026-07-12). The server loaded an operation's every record, with full
histories, into memory for each run and each GET, ran the engine over that
copy, and wrote back whatever differed. It was chosen so the evaluator could
stay synchronous, on the premise that retention would keep partitions small.
It failed at 1,429 records: a project page with eight lists did the whole load
eight times. Dropped because the cost grows with the operation rather than
with the request, and no retention policy bounds an operation holding millions
of live records. Keeping loaded operations in memory between requests was
offered as a remedy and rejected — no caching of data; later, the definitions
and the model are the caching candidates.

**What replaces it:** the engine runs against a store that asks the database
for each thing when a script needs it, and writes each change as it happens,
inside one transaction per run — so the database itself shows a run its own
changes, and a record query means what the database does. The evaluator can wait for the database on the server and
still answers immediately from memory in the browser. Record queries run as
SQL. A query filter may not call a service or one of the implementer's DSL
functions on the record's fields — anything that would run once per record and
cannot become SQL (banned for now; exceptions may come later). Built-ins with an
exact SQL equivalent stay allowed. A filter that cannot become SQL is refused
when it runs; the server never reads a whole record type to filter it.

**The wider picture, not yet specified** (the user's, 2026-09-25): all DSL runs
on the server, which knows what each request is for and asks each store —
Postgres, S3, other endpoints — for exactly what it needs. DSL runs on a client
only over `context.`, the data the page already holds; how a page mixes its
first GETs with data already in context, and when a lookup reuses what it has,
is still to be worked out. Clients may later ask for operations by opaque
strings only the server understands, to hide what is behind them — an idea,
parked. The Console keeps its own app for now: page definitions cannot build
the tool that builds page definitions.

## Solutions working together — *Direction*

Solutions are sealed from each other by construction — a script in one can
never touch another's data.

**Solutions are never combined with solutions** (ruled 2026-09-13, reversing
the composition direction of 2026-07-27). An operation runs one solution and
one model. There is no dependency between solutions, no assembled
multi-solution SDM, and no shared base solution.

Why it was dropped: composition only works if overlapping types *agree*. Two
solutions that each define Assets mean the same real-world thing, so combining
them requires one canonical Assets — a standards problem across independent
publishers, not a technical one, and it does not get solved. Factoring the
shared types down into a base solution only moves it: a hierarchy needs one
publisher, and different orgs author different solutions. The machinery it
would have cost is a package manager sitting in the middle of the data path —
qualified ids inside `records.type_ref`, a dependency resolver, version ranges,
cross-solution migration — built before any customer needs it. Meanwhile
whole-solution reuse (a vendor publishes one solution, many orgs run it) is the
actual business and needs none of it.

### Modules — how reuse actually happens — *Direction* (agreed 2026-09-13)

The real cost of that ruling is duplication between similar solutions: roads
maintenance and water maintenance both need dispatch, subcontractor work
orders, claims. That is answered by **modules**, not by combining solutions.

A **module** is self-contained — its own model, workflow, activities and
records — owned by its designer and installed into a solution.

- **It owns its model, and the solution cannot see or change it.** This is a
  design-plane ownership rule and the commercial protection for whoever built
  it, *not* a security boundary: the records sit in the same operation, the
  same pool, the same backup and the same audit history. Copy protection stays
  runtime entitlement, not DRM.
- **It never knows the host's types.** No foreign keys into the solution's
  model, no required bindings. Where a module needs something outside itself —
  asset details, which crew — it raises a **callback** and the solution's own
  logic decides and answers. A module never dispatches; it asks. Which
  references it stores internally is the module designer's choice (if one is
  meant to stay joinable in reporting, it should be the host's real record id).
- **It exposes callbacks the solution hooks into** (`wo_approved`,
  `assetDetailsNeeded`). The named extension point is the contract: a module
  activity declares it, the solution registers a script against it. That is
  publish/subscribe over the existing hook and `queue` machinery — never
  editing the module's internals.
- **It ships its own pages** *(2026-09-22)*. A module with no UI of its own
  would force the host to build every screen against a model it cannot see,
  which contradicts the ownership rule — and a module component dropped onto a
  host page still needs somewhere to send the user for its own settings or
  detail views. The addressing already works: `services.page.open(page,
  record)` called inside a module script resolves in the module's vocabulary,
  so the host never learns the page or the record. *(2026-10-18: apps Part 2
  removed `services.page.open` — a page now opens an app by its id,
  `services.app.open`, the id read from its app's definition — so how a
  module's pages are opened is to be worked out again with modules.)* Module pages are invisible
  to the host's page editor and menu builder the same way its record types
  are. This narrows the standing rule that *a new page is always a solution* —
  written when solutions were the only authored thing.
- **Why this works where composition did not:** a module never has to work with
  another module, only with the host it was installed into. Modules need
  *distinct* ids, not *agreed* meanings — uniqueness is easy, agreement is
  impossible. N modules is N one-way contracts, not every pair.
- **Upgrades follow the component rule** — no automatic updates; the solution
  designer propagates deliberately. Because a module owns all of its own data
  it can migrate itself by internal scripting; what it cannot fix, such as
  changed or deprecated callback signatures, it publishes as a list for the
  designer to address. Exact mechanics are deferred until a real module needs a
  real upgrade.

This splits two trades: people who build solutions, and people who build
modules for them.

None of it is built — there is no module mechanism, no install path, and no
dependency of any kind between solutions.

**Sequencing — ruled 2026-09-22: modules wait.** Until a solution can do
everything it needs to do on its own, there is no module authoring, no install
path, and no third-party components. A solution that needs bespoke UI gets a
component built in the repo registry as today. The unification — how modules,
components and solutions compose — is expected to fall out of finishing
solutions, not to be designed ahead of it.

**The component supply chain is the unaddressed half.** Components are repo
code in the platform's registry, shipped by us; nothing says how a component
is built by someone else, distributed, versioned, or made available to a
module or another org's solution. Only the posture exists — no automatic
updates, the designer propagates deliberately (the component rule the upgrade
bullet above refers to), and **pinning** as a term. Mechanism: unaddressed.

### Connection

- **Connection** — a **solution connector**: a hook in one solution that calls
  an activity in another. The target activity's attribute list *is* the
  contract ("give me these fields"); the committed source activity is the
  trigger; a small field mapping is the wiring. A vendor can pre-ship
  connectors between their own solutions.
- **External connection** — the same connector picture with one end outside the
  platform, a needed feature in both directions. **Inbound**: an external
  system calls a Fluxus activity — this is just the existing headless door,
  validated and logged like any caller; the missing piece is machine
  credentials (API keys with roles — today auth is user sign-in only).
  **Outbound**: a hook calls an external API through an HTTP service module —
  the service-module registry is the designed slot; the module isn't written.
  An org may put a thin **gateway solution** in front: its activities are the
  stable public contract, with internal connectors fanning out to the real
  operational solutions. Either way the Fluxus-side contract is always an
  activity, so every integration lands on the one audit spine.

Separate operations stay walled, and connect only the flows that must cross.
Org-wide reporting never forces them together, because the reporting layer is
org-scoped and looks across operations by design — which is what absorbs most
of the demand that used to be answered with composition.

On record: **nothing may assume record type ids are unique across solutions**,
and modules installed into one solution will need distinct ids within it.

The invariant behind all of it: **solutions exchange data only by calling each
other's activities, never by reading each other's records.**

## Apps — *Direction* (agreed 2026-09-28)

> **Superseded, 2026-10-04, 2026-10-15 and 2026-10-17.** The body below is the
> 2026-09-28 version, kept as history. Current direction (spec:
> [APPS_AND_INSTANCES.md](APPS_AND_INSTANCES.md), read it before building
> anything from this section). **Part 2 built in full 2026-10-18** (six steps):
>
> - **Pool — BUILT 2026-10-10.** Activities live in a solution-level pool; a
>   workflow is an ordered list of pool activities; a record type points to one
>   workflow; an activity runs only through a workflow. This reversed the
>   2026-08-08 storage ruling that activities stay inside their workflow. Its
>   check that an activity runs only on a record whose type's workflow includes
>   it was deferred on 2026-10-10 and is now Part 2's first step (the user:
>   "must not pass").
> - **Apps and the apps list (2026-10-17) — BUILT 2026-10-18 (step 2).** An **app** is the thing that is
>   built: it does something, with or without record types, with a UI or
>   (later) as an automation. For now a UI app is a page. The solution's apps
>   are simply its published pages. An operation admin picks apps into the
>   operation's **apps list** (seen in the Console only), giving each its name,
>   who may run it and its **definition** (what it needs set for this
>   operation); each app in the list has its own id and is a record of the
>   platform's `rt_sys_apps`. One page can be picked twice (a water scheduler
>   and a sewer scheduler). The **app menu** points at apps in the list and
>   holds no roles: a user sees only what they may run.
> - **One list per app — BUILT 2026-10-18 for activities (step 3) and reads (step 4).** An app's own workflow lists the activities and reads
>   it uses, pulled from the pool; it offers only what is listed. Each item may
>   carry a condition, which must pass along with the activity's own — the
>   record type's rules and the app's both hold.
> - **One way to open an app — BUILT 2026-10-18 (step 6)**, from a menu, a
>   link in a page or (later) a scheduled job: by its id in the apps list, with
>   params, through the same checks — `services.app.open(appId, params)` from a
>   page, or an `OpenApp` button naming the key in its app's definition that
>   holds the id. The author writes the link into the page; where the
>   target differs per operation, the page reads the id from its app's
>   definition (`context.app.definition.jobLinkId`), which the author also
>   designs. Making links correct is the author's job. **Removed:**
>   `services.page.open`, the `OpenPage` button and `page=` URLs, which opened
>   a page by its path (the page's only app in the operation, after step 2) —
>   a one-off script rewrote every existing link first.
> - **Every call checked.** Every call from the Runtime names its app, and
>   the activity, record type and record it is about. The server checks every
>   call — the browser cannot be trusted: the caller may run the app, the
>   activity is on the list, the call matches the model, the caller may read the
>   record and every record its reference fields send back, and both
>   conditions pass. An activity of the app's own names no
>   record and runs on the app's record, leaving its history there (BUILT
>   2026-10-18, step 5, with every script of a call through an app seeing it as
>   `context.app`). Only an
>   operation admin works on records without an app, from the Console.
>
> **Reversed 2026-10-17** (the user's rulings, revisiting the architecture from
> scratch rather than answering the 2026-10-16 cold review):
> - *"App" as a page set up in an operation* (2026-10-15). "App" is back on
>   the thing that is built; an operation's apps list holds the apps it uses.
>   The first 2026-10-17 draft called those "configs"; the user ruled the word
>   out the same day.
> - *A page registers record types and offers their whole workflows*
>   (2026-10-15). Replaced by an explicit list: an activity added to a workflow
>   later no longer appears on every page that works with that type.
> - *Menu fields on the app; the app's and the page's roles both pass*
>   (2026-10-15). The menu is a separate list of pointers with no roles; who
>   may run an app is set only on it in the apps list, the page carrying no
>   roles "for now".
> - *The solution's default menu, copied into each new operation as its
>   starting apps* (2026-10-15, and the inherit/override menu built 2026-07-26).
>   The default menu goes; an admin picks apps into each operation.
> - *GETs need no registration* (the 2026-10-16 cold review's
>   recommendation). Reads are linked to an app the same way as activities.
> - *Runs with no app allowed for anyone with Console access to the solution*
>   (2026-10-15). Now operation admins only: the operation is the data
>   boundary, and a solution's designer should not see an org's records by
>   default.
>
> **Reversed 2026-10-15** (the user's rulings):
> - *"The page is the app" and "instance"* (2026-10-04). "App" moved from the
>   page to the page set up in an operation, the thing users actually use; the
>   word "instance" was dropped as ambiguous. *Itself reversed 2026-10-17.*
> - *An app removes activities from either workflow* (2026-10-04). Dropped for
>   conditions: which activities are available changes with state, which a fixed
>   list of removals cannot express.
> - *A page's own activities run on the page's record too* (2026-10-04). For
>   now they run only on the app; an action one page offers on another type's
>   records goes in that type's workflow with a condition.

In short: the model's workflows list every activity that can happen, and an
**app** is what picks the ones it uses and puts them in front of people (as
pages) or runs them with nobody driving (as automations). What each thing is
called:

- **App**: a solution-level definition that picks which of the model's
  activities it uses and can narrow them further. It has pages, automations
  or both.
- **Page**: an app's user-facing part.
- **Automation**: an app's part with no user interface, run by a schedule, an
  event or an outside caller.
- **Activity run**: one run of an activity, whoever starts it: a page, an
  automation, the workbench or an outside caller. It replaces the older
  "app-triggered run".
- **Console / Runtime / Platform app**: the platform's own front ends, always
  named in full, so a bare "app" means the solution-level one.
- **Module**: a reusable unit installed into a solution (for example, a
  scheduler), with its own model and records. It replaces the glossary's old
  "App (module)".
- **Component**: a reusable page building block, for example `RecordList`.

**The workflow lists everything that can be done to a record type**: acts on
one record and acts on the collection. For example, in the projects solution's
shift reports, Submit and Raise Amendment act on one report, while Create Shift
Report or a bulk cancel act on the collection. Its rules (roles, show conditions, hook checks) say
when each is allowed, and they are the minimum every caller is held to.

**An app picks which of those activities it uses, and how.** It is a
solution-level definition with pages, automations, or both:
- **Page**: the app's user-facing part.
- **Automation**: the part with no user interface, run by a schedule, an event
  or an outside caller.

An app may add logic of its own, but it can only **narrow** (hide more, set an
order, pre-fill). It never loosens a workflow rule. A rule that is too strict
is changed in the workflow, and keeping the two consistent is the author's
job. The app's rules are stored on the server like everything else, so the
server can check them.

Several apps can then work over one model without copying activities between
them, which is the limit this removes. Under the current approach, each app is
its own record type with its own workflow, so, for example, a second app that
also creates shift reports would need a second create activity.

**What a page gains:** it can name a record type without naming a record, so
`RecordActivities` can offer that type's collection-level activities on a
dashboard. A page can also limit which activities it shows. That is display
only, separate from `show_condition`: the model says whether an act is
allowed, the page says whether it wants it here.

**Open:** how the server knows which app a run came through. If the browser
just reports it, a caller could claim a looser app or none and fall back to
the workflow's rules. That is harmless while the workflow is the true minimum,
and only matters if an app's extra narrowing must hold. Also open: where an
app definition is stored, and what an app's own logic is written in.

**Reversed 2026-09-28: "the record type is the app"** (CLIENT_TRUST_BOUNDARY
§1, 2026-08-09). The app is now its own definition. A record type that stands
for an app, with a record the page finds or creates when it opens, is kept
only where an app has state of its own (for example, a board's settings). Most dashboards
need no such record: a collection-level run's history lands on the records it
creates or changes. The page record mechanism (`PageDef.record`) stays.

**Naming:** "app" means this solution-level app. The platform's own front ends
are always named in full: Console app, Runtime app, Platform app. The
glossary's old "App (module)" entry is retired (a reusable scheduler is a
module), and so is "app-triggered run": it is just an activity run.

## Workflows — one kind — *Direction* (agreed 2026-12-21)

Settled while working out how a hook starts an activity (*Files and
automation entries*). **Everything done is an activity on a workflow, and
every workflow behaves the same** — the user's rule: common methods wherever
possible.

- **A workflow belongs to a record type, an app, or (later) an automation.**
  - A **record type's workflow** lists everything that can happen to records
    of that type — every way one is made, changed or deleted.
  - An **app's activity list** is what a person does through the app. It picks
    activities from the pool directly, across any record types — not record
    types. Allocate Inspector (an update in `wf_jobs`) and Create Job (a create
    in `wf_jobs`) can both sit on it.
  - An **automation** is what the platform does with no person driving. For
    now a hook starts any activity on the record type's workflow
    (`addActivity`); an automation as a workflow of its own comes later.
- **Any activity on any workflow may carry a condition**, which must pass
  along with the activity's own. *Reverses* the rule that only an app's
  activity list may carry one (`engine/src/validateModel.ts:277`, apps Part 2,
  2026-10): it made two kinds of workflow where one will do.
- **Kept strict: a create, update or delete belongs to a record type's
  workflow**, so that workflow stays the one place that says what can happen
  to the type. Variants that belong to the type are activities in its workflow
  (Create Standard Job, Create Minor Job). An activity in no record type's
  workflow — an app's own — logs on the app's record or reads; **its hooks may
  create or change anything**. So an app needing its own way to make a job,
  without adding to `wf_jobs`, has an activity of its own whose hook creates
  the job.
- **People reach activities through apps in the Runtime; an operation admin
  opens record types directly in the Console's workbench**, offered the record
  type's workflow under its conditions. Fine for now; the workbench, or
  something like it, comes to the Runtime later. The standard record UI is the
  same for every record type — anything different needs an app.
- **Hiding an activity from people** — Inspection Report, say — is a `false`
  condition on its item in the record type's workflow. **A run a hook starts
  skips conditions** (the activity's own and its items'), so the platform can
  still run it.

## The page header — *Built and Direction* (agreed 2026-09-23)

**Built:** `PageHeader`, a component an author places — a back arrow (the
host's history; in the Runtime, the browser's Back), a title and a subtitle.

**Direction: header, actions and tabs are placed components, and a new page
starts with them already laid out** (agreed 2026-09-24; spec
[AUTO_PAGE_COMPONENTS](../packages/page-runtime/docs/AUTO_PAGE_COMPONENTS.md)).
`PageHeader` gains a **status** label whose **colour follows its value** (the
platform's one set of colour words); `RecordActivities` is the actions,
unchanged; a new tab strip lists the slots that carry a `tabName`,
shows when more than one does, and scrolls to them (SAP's object page anchor
bar). A new page's layout is a top panel holding those three and a scrolling
bottom panel for content. **Errors are a page feature**, drawn at the foot of
every page and never placed or removed, reworded for end users: a refused
action is always shown in full. The page's own control over its actions is
deferred, to be specified separately. **Progressively, 2026-09-24:** the spec is parked and the pieces are built one at a time — the `Tabs` strip first (built); the header's status, and a new page starting with the standard top, are not yet built.

**Reversed 2026-09-24: the page drawing these itself.** Agreed the day before
(the page draws header, actions and tabs above its layout, from title/status
fields on the page definition, with no switch to turn the header off). Dropped
after the spec's cold review: a component drawn outside a slot loses what its
container gives every placed component (action runs, `{{ }}` filling, refresh,
error reporting), and each would have had to be rebuilt. Placed components plus
a standard starting layout give the same consistency for a fraction of the
work, and if the page ever draws them automatically, it draws these same
components.

## Performance logging — *Built (MVP 2026-09-25) and Direction* (agreed 2026-09-24)

**The platform times what it does, so it can be interrogated, and so standards
and publish checks can be set from real numbers.** One row per thing done —
an activity run and its steps, a GET and the database queries behind it,
config and snapshot loads, a page opening until every list on it has loaded,
the database connection itself — saying what it was, who and where (org,
operation, user), when and how long, how it ended, and what it touched
(records read / created / changed / deleted, rows returned, queries made).
Each row links to what it was part of (page open → its GETs → their queries),
in OpenTelemetry's trace/span shape so the data could later move to an
established tool. Measured at both ends: the server for time actually spent,
the browser for what the user feels.

- **Entirely disconnected from working data.** Never in a record's history,
  never audit, never projected to reporting; its own table, deleted after a
  retention period (30 days to start), and could be wiped without loss.
- **Switchable down to the operation**, whole or in parts — the platform
  plane's performance dashboard is where.
- **Viewed in the Platform app** (ours, above every org).
- **Publish checks, two kinds:** static ones possible now (GETs per page,
  unbounded lists), and measured ones once there is real traffic.
- **MVP first:** timing into one table, a simple dashboard usable immediately;
  budgets, checks and fuller screens once the numbers have been seen.

**Built 2026-09-25** ([PERFORMANCE_LOGGING.md](PERFORMANCE_LOGGING.md)): `perf_spans`
and `perf_settings`; a span for every request, and under it `host_load`,
`validate`, `engine`, `write_back` and `db_connect`; the browser's `page_open`
and `call`; switches platform-wide and per operation, in three parts; 30-day
retention; and one Performance screen in the Platform app. Still direction:
budgets and publish checks, timing *inside* the engine (gate, hooks, mapping),
a span per database query, sampling, charts and alerts.

## Components over their own backend — *Direction* (agreed 2026-08-04)

A component is model-blind UI wired per page. Today it reaches data one way:
`dynamic-data` props bound to FluxScript over the record roots, callbacks that
run activities. That covers everything the SDM models — and nothing else.

**The direction is a second door: a component may be wired to named server
functions instead of records**, through the existing **service registry** (the
DSL Phase 3 mechanism behind `notify` and `geo`, with its manifests and its
read-versus-effect purity). A service module whose implementation is a server
call, plus a component manifest declaring which services it needs, is the whole
of it. No new storage, no new transport, no bypass of the activity pipeline:
records still change only through activities, and this is for the things that
are deliberately **not** records.

Why it matters: the platform's own administration surfaces — users, admins,
orgs, billing — must live in real tables with real constraints, because
authorization data cannot sit inside the system that authorization gates (see
*Users and administration*, and RBAC_DESIGN §2a, ruled 2026-07-20). Without this
door those surfaces can only ever be hand-written app code. With it, they are
composed the same way a customer composes theirs, and the platform is built out
of its own parts without pretending everything is a record.

Two audiences, only one served at first. **Our apps reusing components:**
immediate. **Customers authoring or installing them:** needs registration,
versioning and sandboxing — that is the Catalogue and packaging story, and this
is a step toward it, not it.

Sequencing, deliberately: prove the seam on a **low-stakes** surface (org profile
or billing — list plus form, no security consequence) before bringing the
administration screens onto it. A bug in a users screen is a lockout, and the
recovery path is a script run against production. The known cleanup this work
should absorb: component registration is duplicated across three un-derived
registries (`componentManifests`, `SESSION_COMPONENTS`, `componentSchemas`) and
should be derived from the manifest.

Considered and rejected on the same day: **modelling users and administration in
the SDM itself** to get change history for free. It reverses the §2a ruling,
trades the database's structural enforcement (foreign keys, composite keys, a
grant that cannot exist without its target) for hook-enforced equivalents, and
makes the request path recursive — the resolver would read records to decide
whether you may read records. The audit benefit is separable and is being taken
directly, as an append-only change ledger over the admin tables. The SDM stays
the right home for the platform's own *business* objects — orgs, billing,
catalogue, approvals — none of which sit in the authorization path.

## Documents and email — *Direction* (agreed 2026-10-10)

The first solution to need them is inspections ([SPEC Part 2](../solutions/inspections/docs/SPEC.md#part-2--after-inspected)):
a report as a PDF, emailed to a customer who never signs in. Neither exists
today. `services.notify.email` writes to the server log and delivers nothing,
and there is no document output. Three additions, each needing its own spec:

- **Real email delivery.** `notify.email` sends through an email provider
  (Postmark or SES; not chosen). Emails come from the org's own domain, so the
  org adds the provider's DNS records once. An email can **attach a file saved
  on a record**. The server reads that file to attach it — a deliberate
  exception to the rule that file contents never pass through our server
  (files go browser ↔ storage directly). `queue` holds a send until the
  activity's changes are saved, but nothing then waits for it: on Vercel the
  function can stop before the send finishes, and a failure before the
  provider accepts the email reaches only the server log. **For now failed
  sends get no handling in the platform** — follow-up is human (a customer who
  does not receive an email calls).
- **HTML template → PDF, as a service called from a hook.** The hook gathers
  the data with ordinary queries and passes it with a template; the service
  fills the template (Handlebars placeholders), converts it, and returns the
  PDF. **The converter is hidden inside the service**, so swapping it changes
  nothing else: **DocRaptor (hosted Prince) now; long term our own Gotenberg
  container (Chrome)**, hosted outside Vercel — the report data stays with us
  and there is no per-document fee. Templates stick to plain HTML and CSS so
  the swap stays cheap. While DocRaptor is in place, every report's contents,
  customer details and photos included, go to it to be converted.
- **A service can save a file onto a record from the server.** Today files
  reach storage only by browser upload.
- **A page component that opens a file saved on a record** — a platform
  component, like `Photos`. Today the open/download control exists only inside
  activity forms.

**Templates belong to the solution**, not to an operation, so they travel with
it; operation-specific details (bank details, firm name) are passed in with the
data the hook gathers. How a solution stores a template is open: records belong
to operations, so a template is a new kind of solution content.

Considered and not chosen:

- **Chrome inside our server functions.** A full Chrome does not fit Vercel's
  250 MB function limit; trimmed builds fit but add seconds of start-up and
  want 1–2 GB of memory.
- **A page as the template.** The page runtime loads its data in the browser
  after the page mounts, so the server cannot simply turn a page into HTML, and
  our components are made for screens, not printed pages. Revisit if a second
  solution needs reports and its authors should not write HTML.
- **HTML converters with their own small layout engine** (print quality too
  poor for a professional report) and **pdfmake's document format** (light,
  but clumsy to write by hand).

Open: where Gotenberg is hosted.

**Settled 2026-12-14** ([PDF_SERVICE](PDF_SERVICE.md), draft): templates are
part of the solution's model (`sdm_templates`), loaded only when a PDF is made;
`services.pdf.render(template, data)`; dates and amounts formatted in the
template with the page columns' codes; a PDF left behind by a failed activity
run is accepted, and earlier reports are kept, not deleted. The every-page
header and footer use Prince-only CSS — **an exception to "plain HTML and
CSS"**, rewritten if Gotenberg replaces DocRaptor.

**Photo sizes, made on request and kept as a cache** (the user's design,
2026-12-14). Prince puts a photo into the PDF at full size, so photos reach the
converter as short-lived links to a smaller copy. The server makes a size the
first time it is asked for — from a fixed list of widths — keeps it in storage
under `sizes/`, and a storage rule deletes sizes six months old; a size still
in use is made again. The resizing sits behind one function, so Cloudflare's
image service can take it over if ours is too slow. **The upload rule is
restated**: uploads never pass through our server (a Vercel function takes a
request of about 4.5 MB); the server may read a photo from storage to make a
size of it.

**Built 2026-12-16:** templates in the model with the Console's Document
templates section, `services.pdf.render` with the `format` and `photo`
helpers, DocRaptor behind one function (test documents outside production;
a photo that does not download fails the document), the PDF value scripts can
only pass on, and one failure message for every activity. DocRaptor's limits
and retention were checked (PDF_SERVICE §5) — **its data retention must be
set to "as short as possible" by hand** (DEPLOYMENT.md). **Built 2026-12-23:**
the server-side file save (`services.files.save`, so the PDF is kept on a
record — see *Files and automation entries*). Still to build here: real email,
the file-open component.

**Later — a cleanup of stored files nothing points to** (the user,
2026-12-14). `attachments` shows them (rows still `pending`); nothing
deletes them yet.

## Files and automation entries — *Built* (agreed 2026-12-18, built 2026-12-21 to 2026-12-23)

**Built:** all five parts of the spec — entry ids, attachments' columns, files
held by id (dev data converted), all-or-nothing runs with `addActivity`, and
`services.files.save`. Not built, as below: the cleanup of `pending` rows, and
errors in automation no person is watching.

Reached while specifying the server-side file save. Spec:
[FILES_AND_AUTOMATION_ENTRIES](FILES_AND_AUTOMATION_ENTRIES.md) (draft
2026-12-18); it replaced the first file save spec (SERVER_FILE_SAVE, 083f402,
deleted).

**One table holds every stored file's details: `attachments`** — photos, PDFs and every other kind of file. An attribute
holding a file — in an activity history entry, a record field, a composite,
later a repeating row — holds only the file's **id** in that table. The
details live once, in the file's row:

| Column | Holds |
| --- | --- |
| `id` (uuid) | what attributes hold |
| `storage_key` | where the file is in storage |
| `name` | the file name people see |
| `mime`, `size`, `hash` | type, bytes, SHA-256 |
| `thumb_key`, `width`, `height`, `lat`, `lng`, `taken_at` | photos only |
| `added_by` | the user's id, or the automation marker |
| `operation_id` | the operation the file belongs to |
| `status` | `pending` → `committed` |
| `created_at` | when it was added |

New: `id` as a uuid, `name`, `thumb_key`, `added_by`, `operation_id` (names
approved by the user, 2026-12-18).

- **A row is written when the file is stored**, `pending`: when a browser
  upload is signed, or when the server saves a file it made. Its id goes into
  the attribute's value.
- **When an activity history entry holding that id is saved, the row turns
  `committed`.**
- **A row still `pending` after some time was never kept** — the activity run
  failed or the upload was abandoned — and the later cleanup deletes the row
  and its file. The row is written outside the activity run's transaction, so
  a run that fails cannot take the row with it and leave a file nothing knows
  about.
- **Showing a file means looking its id up in `attachments`.**
- **`operation_id` lets a download link be checked** against the operation
  the person is working in, which closes the gap reported 2026-12-14 (see
  *Storage per organisation*).

**Reversal** (of ATTRIBUTE_TYPES_FILES_SCALARS §4 and §8, July 2026). A file
attribute held the whole descriptor (key, name, type, size, hash, photo
details) by value, and nothing pointed at attachments, so a bug in a cleanup
could never damage history. Dropped because the details were copied into every
entry and field holding the file; the user wants one place for a file's
details, with attributes pointing to it. The cost: a cleanup bug could now
remove a file an attribute still points to, so the cleanup deletes only
`pending` rows.

**Hooks record automated data capture as activity history** (the user,
2026-12-18). All data comes in through activities, and so does what
automation produces:

- **On the current activity run's own entry** — a hook adds attributes for
  extra information (`attributes.x = …`; built).
- **As an activity run of its own** — a hook runs another activity, one
  defined in the model with its attributes, and supplies the attributes
  itself. **It runs as a person's run does** — its before hook, its record
  map, its after hook — and writes its own activity history entry, which
  carries an **automation marker in place of a person**, and **links to the
  entry that caused it**, so automated steps can always be traced back. It
  **skips conditions** (the user, 2026-12-21 — the simpler of two options;
  the other was an Automation role that conditions would name): an activity a
  person should never run by hand carries a `false` condition on its item in
  the record type's workflow (*Workflows — one kind*), and the platform runs it
  anyway. A condition guarding *when* an activity may run is skipped too, so a
  rule that must always hold goes in the started activity's before hook,
  which still runs. An activity already running in the chain cannot be started
  again (no loops). **Not built** — a hook cannot run another activity today
  (`invoke` runs GET activities only). *Reverses* "a workflow triggers another
  by creating a record, never by calling an activity" (CLIENT_TRUST_BOUNDARY
  §1, DATA_THROUGH_ACTIVITIES, engine SPEC), which follows from the user's
  2026-12-21 ruling that a hook runs the activity.
- **Activity history entries get an id of their own** — they have none today.
  An activity run's entry is written before the entries of the runs its hooks
  start, so the cause always comes first.

*Reversed 2026-12-21* (the user, after the spec's cold review): this said
"not running the activity: no gates, roles or hooks of its own" — an entry
written as a record only. Dropped because it made a second way for an activity
to happen; running it as a person's run does keeps one, and a setup mistake
(say, naming a create or delete activity) surfaces as an ordinary error.

Names (approved by the user, 2026-12-18): the entry's id is **`id`**; the
field linking to the entry that caused it is **`predecessorId`**; the
author of an automation entry is **`"automation"`**; the hook call is
**`context.record.addActivity('<activity id>', { …attributes })`**. The
platform fills in `id`, `author`, `predecessorId`, the activity's name and the
time. *Considered and dropped (the user, 2026-12-21):* also holding the id of
the record the causing entry is on. When the two are on different records,
those records are linked anyway, and the cause is found through that link; a
generic "show the cause" link would need it, and can add it if ever built.
Files of unknown origin (old entries made before sign-in) carry
`added_by` `"unknown"` (the user, 2026-12-21).

**An activity run is all or nothing** (the user, 2026-12-21). If any part of
it fails — its after hook included — nothing of it is kept: not its entry,
not what the person entered, not what its hooks did, not the runs its hooks
started. The person sees "<Activity> could not be completed: … Nothing was
changed.", which is then true. *Reversed:* a failing after hook used to undo
only its own changes while the entry and the record map's change were kept
("history stays truthful" — DSL_SPEC §6, PDF_SERVICE §6). Dropped because the
hook's work is part of what the activity means — Finalise Report is the status
change and the PDF together — and a half-done run is a state nobody designed.
The cost: the activity history no longer shows failed attempts; the person is
told, and that is enough for now. **What to do with errors in automation no
person is watching is decided when that is built.**

**The first case — Finalise Report** (inspections Part 2). The after hook makes
the PDF; saves it (storage, and a `pending` row); runs **Inspection Report** on
the job with the file as its attribute, which records the file on its entry
and, through its record map, sets the job's `report` field to the same id.
When the activity run's changes are saved, the row turns `committed`. The
job's `report` field is its latest report; the Inspection Report entries keep
every report made. If anything fails, nothing lands on the job and the row
stays `pending`.

## Operation time zone — *Direction* (agreed 2026-11-23)

**Each operation names its time zone** — a named zone such as
`Australia/Melbourne`, so daylight saving is handled. Today the server has no
zone: dates and times are stored in UTC and scripts compare and format them in
UTC, which the browser hides by converting to its own zone. Anything made on
the server shows it: a PDF prints an inspection entered at 9am on 23 November
as 10pm on 22 November, and an expiry date takes effect at 10–11am Melbourne
time instead of midnight. Found by inspections (Part 1 *Open*, Part 2's
report).

Considered and not chosen: **one zone for the platform** (e.g. Australian
Eastern) — wrong for a Perth firm, and a fixed offset ignores daylight saving.

Later, if needed: **a record's own zone** overriding the operation's, for an
operation working across zones — the place a thing happened is what counts.
Not built until someone needs it.

Spec: [OPERATION_TIME_ZONE](OPERATION_TIME_ZONE.md) (draft 2026-11-23).

## Operation settings — *Later* (agreed 2026-12-14)

A place on each operation for a short list of named values the operation's
admins can change — the time zone first, a maximum photo size next. Nothing
about an operation can be changed after it is created today (not even its
name), so this needs: where the values are kept, a Console screen, who may
change them, and how the server, the browser and scripts read them. Settings
only — never records. Built when the first setting is needed; the time zone
spec then uses it.

## Storage per organisation — *Later* (agreed 2026-12-14)

**Today one private bucket per environment (dev, prod) holds every org's
files**, and `attachments` records each file's size but not its org or
operation — so storage cannot be counted per org or per operation, and the 8 GB
limit is one total across everything. Billing will need the count.

**The direction: `attachments` records each file's org and operation**
(the upload request already knows its operation). That gives storage per org
and per operation, and closes a gap reported 2026-12-14: a download link is
signed for any stored file to anyone admitted to the solution, because nothing
says which operation a file belongs to (PDF_SERVICE, *Not in this spec*).
**Not a bucket per org** — a bucket and keys for every new org, which
`attachments` makes unnecessary; each org's files under its own folder in the shared
bucket is the middle ground, if exporting or deleting one org's files needs it.
Lands with usage and billing on the platform plane. *2026-12-18:* the
operation comes sooner, with *Files and automation entries* (`operation_id`);
the org follows from the operation.

## Loading the whole model — *Committed, after the inspections Part 2 build* (2026-12-14)

**Every request loads the solution's whole model** and builds an engine from
it — every record type, activity, workflow, function and role
(`getSolutionModel`, `server/src/host.ts:99-122`). Measured 2026-12-14: one
query, about 56 KB for inspections, about 40 ms on top of a round trip from a
developer's machine; the engine is built from it on every request too. It
grows with the solution. How it came about: the engine was first built for the
browser, which held the whole model, and the server host was built the same
way when activity runs moved to the server; on Vercel nothing stays in memory
between requests. **It breaks the platform's first rule** — *Loading only what a
request needs* (2026-09-25): that work fixed records, and named the model as a
caching candidate for later; nothing followed. The user does not accept it
(2026-12-14): **it is fixed, not left** — deferred only so the Part 2 build does
not stall.

Two ways, not yet chosen: **keep the model in memory between requests** while
a server instance stays warm, reloading only when the model has changed (small,
covers most requests); or **load only the parts a request needs** (much larger
— a hook can reach any part of the model). Templates already load on their own
(PDF_SERVICE).

## Building by AI assistance — *Direction* (agreed 2026-09-13)

Hand-crafting a solution — model, activities, pages, roles — takes too long to
be the way solutions get made. **The end goal is that a designer describes a
process to an AI assistant and the platform is built from that description.**
Everything below is direction; none of it is built.

Why the platform is unusually suited to it: the assistant generates over a
closed, validated vocabulary — a fixed component catalogue, one language, one
pipeline — and it emits stored, validated definitions rather than code. Rule 5
(*everything validates at save time*) and rule 6 (*pages are data, not code*)
are what make AI-authored artifacts safe, and they are already Built. The
assistant saves through the same activities a person does, so it gets no
privileged write path and lands in the same audit history.

**Shape:** a server-side agent in the Console with a small tool set — read the
model, list components, validate, save, run an activity — and context assembled
from the solution's SDM plus the component manifest. Two constraints:
it needs a scratch operation to try things in without touching live data, and
every save is put to the designer for approval, never committed straight to a
solution people are running.

### Spec first — no spec, no build

The SDM is already a spec that executes, but it holds what the model *is*, not
what the business *needs*. That intent — the process, the people, the rules —
is a **separate stored artifact, versioned per solution** alongside pages and
the model. It is what the assistant generates from, and regenerates from when
the business changes.

The gain is on the second and third pass, not the first. Initial authoring is
only somewhat faster; the win is six months later, when a change to the spec
lets the assistant re-derive what it touches and report what it cannot resolve,
instead of a hunt through pages, activities, hooks and roles. This only holds
while the spec stays the source of truth: once pages are hand-edited or an
operation holds live records, re-derivation becomes a diff put up for approval,
and beyond that it is the release/migration problem already flagged above.

### Scoring a spec

The assistant reports whether a spec is ready to build from. The number is
mechanical, not the model rating its own confidence, and it always decomposes
into a named list of gaps — a headline figure that does not is decoration.
Three parts:

- **Coverage** — the slots a working solution needs, filled or not: what one
  record of each type means, its fields, its lifecycle and when it is finished
  (`complete_when`), the activities on it and who may run them, roles, screens,
  retention.
- **Consistency** — defects derived *between* slots, which is where the real
  leverage is: an activity capturing an attribute with no matching custom field
  (silently dropped today), a status no activity ever sets, a required field no
  activity captures, a record type no page shows, a role with no activities.
  Each is computable, and each is a question to put to the designer rather than
  a guess to make.
- **Endorsement** — how much of the model a human confirmed versus the
  assistant inferred. The honest answer to "does it know enough": it never
  does, it has assumptions, and what matters is how many have been signed off.

**Scenarios beat the score.** A spec that names walkthroughs — tech logs
reading, supervisor approves, job closes — lets the assistant *run* them
against sample data in a scratch operation. That is pass/fail rather than an
estimate, and it catches the model that is structurally clean and
business-wrong, which no score will.

**The interview is inverted.** Nobody answers forty questions. From a thin
brief the assistant proposes a complete draft and the designer corrects it —
people react far better than they specify — and endorsement measures how much
of that draft has been accepted.

**Where the gate belongs:** publishing, not building. Try anything at any
score; do not cut a release with unresolved consistency defects.

### What this makes load-bearing

Work that reads as housekeeping today becomes the foundation of the assistant,
and should be done with that in mind:

- **The component manifest is the assistant's prompt.** Single-sourcing the
  three un-derived registries (`componentManifests`, `SESSION_COMPONENTS`,
  `componentSchemas`), already noted above as cleanup, is a precondition.
- **Validator errors must be structured** — path and reason, machine-readable.
  A model corrects from a rejection it can parse, not from a message meant for
  a person.
- **Docs are prompt material.** The static guidance an assistant needs is the
  same guidance a repo skill gives Claude working in this codebase — the
  cheapest dry run available, and the test of whether the SPECs are sufficient
  grounding at all.

Open, not settled: what the spec artifact is called and where it is stored, the
weighting behind the score, and how sample data is generated.

## AI before humans — *Idea* (noted 2026-11-03)

The section above is AI *building* a solution. This one is AI *doing the work*
inside a running solution, so that a person is involved only as a last resort.
Philosophy only; how to build it comes later.

- Fixed rules do as much of the work as they can.
- AI does the steps planned as AI steps (for example, fitting incoming data to a
  schema) and any case the fixed rules can't finish.
- A person gets only what the AI can't finish.
- Measurement decides each handover, not the AI's own view of how sure it is:
  checks with weightings, giving a score. The checks are unknown until real
  cases show what comes up.
- Every decision and its outcome is recorded and monitored, so the checks and
  weightings can be improved, possibly one day by AI.
- Cost is measured too, a person's against the AI's for the same work, to show
  which is more effective. The analysis is generic, built on principles, and
  each solution's setup is monitored against it.

Open: what the measurements are, and where each one applies.

## The commercial layer — *Direction*

Orgs subscribe to the platform (the org row, profile, and plan field are Built;
signup and billing are not). Providers publish solutions to the Catalogue; orgs
install them; **entitlement** — a record of who may run what — is the copy
protection, not DRM. Revenue share rides on entitlement. Nothing here is built
beyond the seams; it waits for a second party to exist.

## Core terms, in one line each

Canonical definitions live in [GLOSSARY.md](GLOSSARY.md); this is the working set.

| Term | Plain meaning |
|---|---|
| **SDM** | A solution's definition of its data and behaviour: record types, workflows, activities, hooks. |
| **Record type / record** | A collection definition (e.g. Assets) / one entry in it. |
| **Activity** | The unit of action and the only way data changes; headlessly, a callable function. |
| **Workflow** | The ordered set of activities available on a record type. |
| **Hook** | A FluxScript script on an activity: before = gate, after = effects. |
| **Module** | A self-contained, reusable unit installed into a solution — its own model, workflow and records, hidden from the solution, reached only through callbacks. Direction. |
| **Activity history** | The append-only record of who did what, with what inputs. The audit spine. |
| **FluxScript** | The one scripting language (expressions → queries → scripts). |
| **App** *(direction, 2026-10-17)* | The thing that is built: does something, with or without record types; for now a UI app is a page. Has one list of the activities and reads it uses. Picked into an operation's **apps list**, where each app has its own id, name, roles and definition (a record of `rt_sys_apps`); the app menu points at apps in the list. |
| **Page** | A stored, validated screen definition rendered by the page runtime; direction: for now, what a UI app is. |
| **Automation** *(direction)* | Work with no user interface, run by a schedule, an event or an outside caller — an app with no UI (2026-10-17); details, including what it runs as, later. |
| **Component** | A model-blind UI block wired to the SDM per page; reused, never rewritten. |
| **Solution** | The shippable design bundle: SDM + pages + roles. No data. (Its default menu went 2026-10-18: each operation sets up its own apps and menu.) |
| **Operation** | A running instance of a solution: its records, users, and roles. |
| **Org** | The subscribing business everything hangs under. |
| **Console / Runtime** | The builder's app / the end user's app. Always named in full, so a bare "app" means a solution's app. |
| **Release** *(direction)* | One numbered snapshot of a whole solution. |
| **Pinning** *(direction)* | An operation staying on a chosen release until it opts to upgrade. |
| **Solution connector** *(direction)* | A hook in one solution calling an activity in another. |
| **Catalogue / entitlement** *(direction)* | Where solutions are offered / the record of who may run what. |
