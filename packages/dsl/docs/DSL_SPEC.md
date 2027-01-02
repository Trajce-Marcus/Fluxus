# @fluxus/dsl — Language Specification

The one Fluxus scripting language (working name **FluxScript**). This is the founding spec, capturing the design settled in July 2026; it is the living truth and is updated as decisions change. Why the platform needs exactly one language is argued in [docs/VISION.md](../../../docs/VISION.md); how the language sits between the SDM and the page builder is in [docs/ARCHITECTURE.md](../../../docs/ARCHITECTURE.md).

## 1. Goals and non-goals

**Goals**

- As easy to learn as SQL. Business users who write SQL procs and functions today are the audience.
- A blend of JS and SQL readability — JS-like statements, SQL-like queries — without sacrificing loops and conditional logic.
- One language across every scripted surface: attribute show conditions and datasources, before/after hooks, page-builder bindings, headless workflows.
- Statically checkable against the SDM at config-save time.

**Non-goals**

- Not raw or sandboxed JavaScript (no lambdas, no async surface, no truthiness traps). This was decided decisively: the first language ships and gets locked in by user-authored scripts, so there is no cheap-start option.
- Not a UI/low-code expression builder. Text is the medium; tooling (validation, autocomplete, errors) is what makes text friendly.

## 2. One language, three tiers

| Tier | Contents | Used by |
|---|---|---|
| **Expressions** | values, comparisons, `and/or/not`, field access, function calls | show conditions, defaults, config values |
| **Queries** | expressions + `records.<type>.where(...).orderBy(...).select(...)` | attribute datasources, page bindings, lookups in scripts |
| **Scripts** | queries + `if/else`, `for each`, `let`, `fail()`, `queue`, mutations | hooks, headless workflows, named functions |

Each embedding point admits a tier: a show condition is an expression, a datasource is an expression that yields a list, a hook is a script. A user who can write a show condition already knows most of what a hook needs.

## 3. The four roots

The entire environment a script can touch, dependency-injected by the host at call time:

| Root | Contents |
|---|---|
| `context` | execution context: `context.user`, `context.record` (anchor record), `context.activity`, `context.workflow` |
| `attributes` | captured attribute values for the activity in flight, including attributes captured earlier in the same activity (basis of dependent attributes) |
| `records` | the project-scoped SDM data graph: `records.<record_type>` for query and mutation |
| `services` | global add-on modules: `services.notify.email(...)`, `services.geo.geocode(...)`, published functions |

Additional roots may be injected per embedding point (e.g. `callbackData` — the emitted value, `{ value }` — in page callback wiring; `value` in validation rules). Hooks get **no** extra root: `callbackData` was withdrawn from them 2026-08-09 ([DATA_THROUGH_ACTIVITIES §4](../../../docs/archive/DATA_THROUGH_ACTIVITIES.md)), because a value a hook may act on must be a declared attribute. The converse also holds: an embedding point may **withhold** a standard root when it cannot exist there — activity availability conditions run before capture begins, so `attributes` is banned and the validator rejects a reference at config-save time; page embedding points ban `attributes` for the same reason (no activity in flight).

**`model` — a fifth root, and a lookup alias rather than a new environment**
(BUILT 2026-09-22, `docs/archive/QUERYING_THE_MODEL.md`). The SDM's own collections —
record types, fields, attributes, workflows, activities, capture lists,
functions, roles — are ordinary record types in the **same type table**, named
`sdm_*`. `model.record_types` resolves `sdm_record_types` and returns the same
shape `records.<type>` returns, so every chain method, the record/row rule, FK
dereference and static validation apply unchanged. The prefix never appears in
a script, and `validateModel` refuses a solution record type that would
collide with it.

The four roots above are unaffected: `model` adds no new environment, injects
nothing new, and a host that does not declare the model types has none, so
naming one fails as an unknown collection. **It is supplied to the Console's
DSL Editor endpoint and nowhere else** — no hook, page binding, datasource or
GET activity has it, which is what keeps model queries out of stored scripts.
The model is read-only through it in every posture, including an after hook's
mutate mode.

**Every script is a function.** Inline scripts (hooks, conditions, datasources) receive the four roots implicitly. Named functions (see §8) may declare explicit parameters and still receive the roots implicitly. Scripts never construct their environment; the host always hands it in — which is why the same script runs unchanged in the browser, in Lambda, and inside the page builder.

**Scripts are scope-blind.** They never name an organisation, operation, or project. Scope arrives via injection. This invariant is locked now so that the future org → operation → project hierarchy changes no scripts.

## 4. Syntax

Formal grammar: [GRAMMAR.md](GRAMMAR.md) (EBNF, precedence, lexical rules, and the ⚑-flagged micro-decisions pending sign-off).

### 4.1 Expressions

```
context.record.status != 'Closed'
attributes.qty > 0 and attributes.qty <= 100
context.record.contract_id.contact_email      ← FK auto-dereference
```

- **Comparison is SQL-style `=`** (and `!=`; `==` and `<>` accepted as aliases). In statement position `=` is assignment (`let x = 5`, `x = 5`); in expression position it is comparison — context-resolved, as SQL users already expect from `SET x = 5` vs `WHERE x = 5`.
- **`and` / `or` / `not`** — words, not symbols. `in` and `between` supported.
- **Case-insensitive throughout**: keywords, identifiers/field names, and string comparison (`status = 'open'` matches `"Open"`), SQL-collation style. An `exact(a, b)` function covers the rare case-sensitive comparison. FK resolution and record identity are engine-internal and always exact.
- **Null-safe navigation by default**: a dotted path through a null yields null rather than an error.
- **FK auto-dereference**: the SDM knows a field is `fk_ref`, so dotting past it (`contract_id.contact_email`) transparently fetches the target record.
- **No visible async**: calls that wait (e.g. `services.geo.geocode(addr)`) look synchronous; the interpreter awaits internally.

### 4.2 Queries

```
records.resources
  .where(rest_type = 'Labour' and status = 'Active')
  .orderBy(name)
  .select(id, name, rate)
```

- Inside `where(...)`, **bare field names are scoped to the queried record type** — the SQL trick that removes the need for lambdas. Roots (`context`, `attributes`, …) remain visible for the other side of comparisons: `where(city_id = attributes.city)`.
- `select(...)` projects and **aliases**: `select(id, title: code, start: due_date)`. Aliasing is the adapter that maps SDM fields onto a consumer's expected shape (page-builder ports, service payloads).
- Chain set (initial): `where`, `orderBy`, `select`, `first`, `count`. Extended (later, as needed): `top/limit`, `sum/min/max`, grouping.
- **What a query means** — declared field types, blanks as null, dates in the operation's time zone, the null rules, order by id — and the forms a filter may not hold are in GRAMMAR §4.5 (2026-09-25, SERVER_DATA_LOADING §5). The save check refuses those forms (§9).

### 4.3 Statements (scripts tier)

```
if attributes.wo_resources.count = 0 {
  fail('Select at least one resource')
}

for each r in attributes.wo_resources {
  records.wo_resources.create({
    work_order_id: context.record.id,
    resource_id: r.id,
    qty: 1
  })
  services.notify.sms({ to: r.contact, body: 'Assigned to ' + context.record.code })
}
```

- `let x = ...`, `if/else`, `for each x in <list>`. No `while` initially — scripts provably terminate.
- `fail('message')` — abort with a user-facing message (see hook semantics, §6).
- `warn('message')` — non-blocking message to the invoking surface.
- `queue <service call>` — fire-and-forget; see §7. The validator rejects any use of a `queue`d call's return value.
- **A stored date is read as a date** when compared or moved (2026-12-31, the user's ruling, in place of requiring `date(…)` round it): GRAMMAR §3.3.
- Mutations: `r.update({...})` on the record itself; `records.<type>.create({...})` at collection level; bulk `.where(...).update({...})` as a chain terminal. Records are read-only values — field assignment errors, pointing to `.update`.
- **Two people at the same moment** (2026-12-31): an update or delete written on a filter, `records.<type>.where(...).update({...})`, `.where(...).delete()`, or `.where(...).first.update({...})`, asks the host to hold the rows it finds (`RecordQuery.lock`). On the server a row someone else is changing is waited for, and left out if it no longer fits, so the count is the rows really changed: `if taken = 0 { fail('That time has just gone.') }`. A list kept with `let` was read earlier and is not held. In memory there is nobody else, and the host ignores it.
- **`delete()`** (2026-09-21): `r.delete()` on a record, `records.<type>.where(...).delete()` in bulk, returning the count. It takes no argument, refuses a whole collection without a filter (`.where(true)` says it out loud), and refuses projected rows — they have no identity. It is a mutation like any other: after hooks only.

  **What a delete means here.** It destroys the record and its history. That is the whole point of having it: anything worth keeping is *marked* instead — a field the author declares and their queries filter on, which is what the projects solution does with `expired`. A delete is for a record that should never have existed. Ruled by the user 2026-09-21, after the alternatives (a parallel DELETED record type, one DELETED type for everything, a platform-owned live/deleted flag) were weighed and dropped: a record type is a definition of shape and behaviour, not a place to put things, and a platform flag would take a decision that belongs to the author.

  **The audit lives on the actor.** The deleted record's history goes with it, so what survives is the entry on the record the deleting activity was anchored to — the ids it named and, if the author asked for one, the reason. A delete activity must therefore be anchored on something that outlives the run; anchoring it on what it deletes destroys its own audit trail.

  **A delete is refused while something still points at the record.** The check runs over the whole set the script deleted, once, at its end — at commit for a staging host, when the script finishes for a write-through host (§7) — so a subtree deleted in one statement is allowed, because the children holding the reference are themselves going — and the error names the holders. Records come out from the bottom up.

  **One thing deliberately left open:** reporting rows projected from a deleted record's history are not purged (deferred). There is no environment gate and none planned — "no deletes in production", gated by an operation lifecycle state, was ruled and reversed the same day (2026-09-21): publishing governs the SDM and pages, data does not, and a solution ships the tools to manage its own data. Delete is guarded by being an activity (availability, roles, hooks) and by the referential check.

## 5. Attributes and datasources

The `List` attribute type (replaces separate valueList / record-lookup variants): its **datasource is any expression that yields a list** —

```
['Sydney', 'Melbourne', 'Brisbane']                            ← inline literal
records.resources.where(rest_type = 'Labour').orderBy(name)    ← query
services.geo.suburbs(attributes.city)                                ← service-backed
```

Scalars render as a simple picker; records/objects as a grid picker driven by `type_config` (`selection: single|multi`, `columns`, `key_field`). A row with `not_available: true` is shown grey and cannot be picked (2027-01-02). A datasource referencing `attributes.<earlier key>` creates a dependent attribute (city → suburb) and re-evaluates when that value changes.

`show_condition` (expression tier) decides whether an attribute is presented (UI) or applicable (headless). In headless mode the datasource doubles as validation: a submitted value must be in the datasource's result set.

Per-usage settings on an activity's attribute list: `show_condition`, `required` (hidden attributes are exempt), and `validation` — an expression that must evaluate `true` for the captured value, injected as the extra root **`value`** (e.g. `value <= now()`), with an optional `validation_message`. Captured values are coerced to their attribute's declared type before scripts see them. Attribute validation is per-field; cross-record rules belong to before hooks (§6). In headless mode the same three settings define the parameter contract. A fourth setting, `can_waive`, lets the user declare a required value unavailable with a recorded reason instead of entering fake data — an SDM-level concern (see the sdm SPEC); scripts simply see the attribute as null. A fifth, `default_value` (2027-01-02), is an expression for the attribute's default value, worked out as the form opens, which the person can change. It may not read `attributes`. An update specifies none: each attribute's default value is the current value of the record's field.

`show_condition` also exists one level up, **on the activity itself** — the availability condition: whether the activity is offered (UI) or invocable at all (headless / pipeline gate), e.g. `context.record.status <> 'Completed'`. It is evaluated before capture begins, so `attributes` is withheld (§3) and `context.record` is the anchor — null for CREATE activities, whose conditions can only use the other context members. Two deliberate contrasts with the attribute-level setting: evaluation errors **fail closed** (an access rule must not wave the activity through; a broken attribute condition instead leaves the input visible), and hiding the button is courtesy while the host's pipeline gate — re-running the same expression as the first step before the before hook — is the enforcement. Division of labour: whether the activity applies to this record right now is the availability condition's job; validating the captured payload is the before hook's job. Enforcement details live in the sdm SPEC ("Hooks").

Storage is unchanged from the SDM runtime: captured attributes persist to activity history as primitives or JSON — exactly what the user entered, untouched by any script.

## 5a. Query activities — `record_map: "GET"`

**Built 2026-08-09** (DATA_THROUGH_ACTIVITIES step 1): the engine's `runQuery`,
the server's `activities.query`, the client's `query()`, and the `invoke`
built-in below. **First caller 2026-08-10** (step 2): a page's dynamic prop
names a GET with `invoke` instead of carrying its own query, which needed no
language change — only the page host supplying `EvalHost.invoke`. Logging (the
third bullet) landed **2026-08-11** (step 3): a GET records one light entry on
its anchor record, and a GET reached through `invoke` from a hook is subsumed
by the run that asked rather than recorded twice. All of this section is live.

The read path (settled July 2026). Alongside CREATE/UPDATE/DELETE, a **GET** activity answers a question: its attributes are its parameters (validated by the trio), and a `returns` expression produces the response:

```json
{
  "id": "act_get_top_invoices",
  "name": "Get Top Invoices",
  "record_map": "GET",
  "attributes": [
    { "attribute_ref": "how_many", "required": true, "validation": "value between 1 and 100" }
  ],
  "returns": "records.invoices.orderBy(amount desc).top(attributes.how_many).select(id, code, amount, customer)"
}
```

- **Everything is an activity** — user capture, commands, and data gets share one authoring concept, one pipeline, and one invoke surface (`invoke(name, params)`). Apps call GET activities instead of ad-hoc APIs.
- **GET never mutates**: the validator enforces purity (no mutations, no `queue`). Responses are cacheable.
- **GET is logged like every activity** — parameters, caller, duration, outcome — giving out-of-the-box observability and an AI-legible uniform stream. Built 2026-08-11 as one ordinary history entry on the anchor record (`system_outcome` / `system_duration_ms` beside the parameters), which means the append is **synchronous** in the current build — since 2026-09-25 one statement at the end of the GET, which holds no transaction (SERVER_DATA_LOADING §4.3); the asynchronous append, the per-activity logging level and the retention/archiving module are all still ahead. A read with no anchor record has nowhere to land and is not logged.
- Null `record_map` remains "log only": the activity and its captured attributes are recorded; any behaviour comes from hooks.
- Named functions (§8) are script-level helpers for reuse inside expressions and hooks — they are **not** an app-facing surface; GET activities are.

**`invoke(activityId, params?)`** is the built-in that runs one. It reaches
GET activities only, so it is read-only by construction and therefore legal
everywhere — expressions, before hooks included; a hook that guards a
submission by re-asking the model is the point (DATA_THROUGH_ACTIVITIES §3).
The language declares the built-in and nothing more: which ids exist is the
host's knowledge, supplied through `EvalHost.invoke`, and a host that runs no
activities leaves it absent so `invoke` fails loudly instead of answering
null. The host also refuses re-entry, so a GET whose gate invokes itself
fails rather than hangs. Literal ids are resolved at config-save time by the
engine's `validateModel` — the DSL stays scope-blind. A host whose answer is a
round trip away rather than in hand supplies `invoke` all the same and waits
outside the evaluator: the page runtime re-evaluates the expression in rounds
until nothing new is asked for (page-runtime SPEC). The language does not know
the difference, which is the point of the built-in being host-supplied.

Since 2026-08-16 a **list attribute's `datasource`** may name a GET the same
way (DATA_THROUGH_ACTIVITIES step 4). `validateSubmission` supplies `invoke`,
so the producer that filled the input is re-run when the submission arrives and
the submitted value is checked against its answer — one declaration used twice,
the second time on the server. In the browser the same expression needs the
round trip, so a form whose host cannot reach a GET reports the failure rather
than offering an unchecked list.

## 6. Hooks

**Before hook = gate.** Runs on activity submission, before anything persists. May read anything (`context`, `attributes`, any `records` query, read-only service calls). May `fail('msg')` — the activity is rejected, nothing persists — or `warn('msg')`. **Validate only**: before hooks never modify `attributes` or records. Derived/prepped values are the after hook's job, which keeps activity history a truthful record of user input.

**After hook = effects.** Runs after the activity persists. Contains the data logic: loops, conditional mutations, service calls, invoice-style derivations.

**`context.record_before`** (2027-01-02) is the record as it was before the update, in an update's after hook only: `context.record` has the new values by then, so `if context.record.home != context.record_before.home` tells what changed. The script's own changes do not alter it. Anywhere else it is refused at save.

Failure semantics: a runtime error in a before hook blocks the activity exactly like `fail` (a broken gate must never wave submissions through). A failing after hook **fails the activity run: nothing of it is kept** — no entry, no record-map change, none of the hook's mutations, nothing a run it started did (all or nothing, the user 2026-12-21 — FILES_AND_AUTOMATION_ENTRIES 4.1; *reversed*: until then a failing after hook did "not un-record the activity", and the entry and record-map change committed). The guarantee is the server's; on the in-memory store, which has no transaction, the record-map change stays. The surface says "<Activity name> could not be completed: <reason>. Nothing was changed." (one wording for every activity, 2026-12-16 — PDF_SERVICE §6).

## 7. Transactions and `queue`

After-hook record mutations are **atomic**: if the hook fails midway, none of its mutations apply. Constraint checks (`required`, `unique`, `immutable`) run at the mutation's statement, so a violating mutation fails there — before anything of the hook persists.

Within the running script, **reads see its own writes**: a query, `context.record`, or FK deref reflects the script's own mutations; snapshots taken earlier keep their values (D11). A record returned by `create` carries its final committed id, usable immediately for FKs.

**`r.addActivity('<activity id>', { attribute: value, … })`** (FILES_AND_AUTOMATION_ENTRIES 4.2, 2026-12-21) — an after-hook mutation on one record (never a list): runs another activity on it as a person's run does — its conditions skipped, its before hook (a `warn()` continues and is kept on its entry), record map and after hook — and answers the record it ran on, read fresh (for a create, the new record). `context.record` reads it too when it is the hook's own record. Its entry is written after the causing run's, with author `"automation"` and `predecessorId` the causing entry's id. Refused: delete activities (use `r.delete()`), GETs (use `invoke`), an activity already running in the chain, an app's record, and any host that does not write through — it runs only on the server. Any failure in the started run fails the whole activity run. *Reverses* "hooks never start another activity" (CLIENT_TRUST_BOUNDARY §1).

How a host gets there is one of two ways (SERVER_DATA_LOADING ruling 10):

- **Staged** — the browser's `MemoryAdapter`, and every host that does not say otherwise. Mutations are held by the evaluator and committed together when the script completes; reads lay the staged writes over what the host answers. A staged delete is not hidden from the script's later reads.
- **Write-through** — a host that declares it (`WriteThroughMutationHost`; the server's database store). Each mutation goes to the database as it happens, inside an undo point the host opens at the script's first write (a savepoint in the run's transaction); the evaluator stages nothing, and the script's reads see its writes because the database does — its deletes included. At the end the host checks references across everything deleted and keeps the writes; a failing script is undone by the host.

`queue`d service calls are **dispatched only if the writes commit** (outbox pattern) — eventually to a separate queue/process; arguments are evaluated at the `queue` statement (snapshot), the call itself runs after commit. On a staging host that is when the script completes. On a write-through host it is later: after the **request's** transaction commits, and never if it rolls back. Hook fails → no records changed, no messages sent. Business users get transactional behaviour without learning the word. A queued call that itself fails at dispatch becomes a warning (staging host) or reaches the host's `onQueuedFailure` (write-through host, where the script has long returned) — never an error: the commit already happened.

## 7a. Services registry (Phase 3)

The `services` root is backed by a **registry of modules**, not an untyped bag. A module carries a manifest alongside its implementation (`ServiceModuleDef` in `host.ts`): name, description, and functions, each declaring `params`, a mandatory `description`, and a **`kind`**:

- **`read`** — a pure query (`services.geo.suburbsOf(city)`). Callable from every tier: datasources, show conditions, before hooks, after hooks.
- **`effect`** — does something to the world (`services.notify.user(…)`). After hooks only, and preferably `queue`d where it can be. A *waiting* effect call in an after hook is the §7 non-transactional exception — the validator lets it through with a **warning** (not given for a function that cannot be queued — `neverQueued` — since there is nothing better to do; 2026-12-24); anywhere else it is an **error**, statically and at run time. One carve-out: the validator's **`callback` mode** (page-builder callback scripts, 2026-07-12) accepts waiting effect calls silently — UI effects like `services.page.setContext(…)` are the norm there — while record mutations stay errors: mutations flow only through activities. At run time callback hosts get the same posture by running `mutate` mode against a records host with no mutation surface.

The manifest feeds the validator: `DslSchema.services` (derived via `servicesSchema(modules)`) makes unknown modules, unknown functions, and wrong arity **config-save-time errors**, and enforces the purity rules above. A schema without a registry keeps the old behaviour — `services.*` passes through untyped (for hosts that haven't adopted the registry).

**Async posture (decided July 2026, built 2026-09-25):** service functions may return Promises — the registry API was async-shaped from day one. The **waiting** evaluator (the server's, §10) awaits them: the "interpreter awaits internally" promise of §4 is kept, with no script, manifest, or module signature changed. The **immediate** evaluator (the browser's) handles a Promise only on `queue` dispatch (fire-and-forget; a rejection lands on the host's `onQueuedFailure` hook, since the script has already returned); a *waiting* call that returns one there is a runtime error pointing at `queue`.

**More flags on a function** (PDF_SERVICE §2.3, 2026-12-16; EMAIL_SERVICE 1.1–1.6, 2026-12-24):

- **`neverQueued`** — `queue` is refused, at save (validator error) and at run. `true` gives the general reason — its result is the point: a queued call runs after the activity run, where nothing can use what it returns (`services.pdf.render`; DocRaptor would still charge for a queued call). A string is the function's own wording, kept as given in the schema (`services.notify.email`: "… is sent once the activity is saved, by itself — call it without queue"). A before hook calling one is told "call it in the after hook", not "queue it", at save and at run.
- **`takesPdf`** — it accepts a **PDF value** among its arguments.
- **`mapKeys`** — `{ required, optional }`: the keys its first argument, a map, takes. A literal map is checked at save — an unknown key or a missing required one is an error; any other map is checked when the call runs. Keys compare without case, as identifiers do (the parser lowers `replyTo:` to `replyto`).
- **`takesRun`** — the evaluator passes, after the script's arguments, the host's handle for the activity in progress (`EvalHost.runHandle`, not a root — scripts cannot read it). Implies `neverQueued` — a queued call has no handle to pass; `servicesSchema` throws for a function declaring one without the other. Its holders are `services.notify.email` and `services.notify.sms`, whose handle lets the server put the message's id on the activity's history entry, and `services.users.add`, which puts the person added there.

**The PDF value** (`PdfValue`, `host.ts`) is what `services.pdf.render` returns: a value of its own kind that a script can hold in a variable and pass to a function that `takesPdf` (the server-side file save, once built) — **and nothing else**. The evaluator refuses it in a record field (`create`/`update`, anywhere inside the value), in `=`/`!=`/ordering/`in` and `exact()` (added 2026-12-16, cold test), in text (`+`), and as an argument to any other service; the engine's field serialisation and the server's result wire refuse it as a last line. So a mistake can never write megabytes into a record and, through it, into history.

`notify` is one definition in the engine since 2026-12-24 (EMAIL_SERVICE 1.5) — the same manifest on every host, each host supplying a sink: `user(message)`, `email({ to, subject, body, replyTo?, attachments? })` and `sms({ to, body })` (SMS_SERVICE Part 2, 2026-12-24 — an Australian mobile, the body at most 300 characters), which the server sends through SES or AWS SMS once the activity is saved and the in-memory hosts write to their notification centre. `geo` (read — suburbs lookup backing the suburb datasource) is the engine's too.

## 8. Named functions

Scripts can be named, stored in the SDM as a first-class collection (like `attributes`), and reused by attributes, workflows, and apps:

```
function calcInvoiceTotal(resources, rate) {
  let total = 0
  for each r in resources {
    total = total + r.hours * rate
  }
  return total
}
```

Named functions declare explicit parameters and still receive the four roots implicitly. Function calls are **lexically isolated**: a body sees its parameters and the roots, never the caller's variables. Creation is open to users (SQL proc/function users adapt readily); the governance floor shipped with Phase 2 — **mandatory description, flat namespace (duplicate names rejected), declared name must match the collection entry, bodies schema-validated at config-save time**; versioning/permissions remain future enablers. Bodies are validated permissively (as if in an after hook) because the same function may be called from any surface; the evaluator enforces the calling surface's rules at run time (a function that mutates fails when called from a before hook or datasource).

Functions live in a top-level `functions` collection in the SDM, sibling of `attributes` / `recordTypes` / `workflows`:

```json
{
  "id": "fn_assignable_resources",
  "name": "assignableResources",
  "description": "Active resources assignable to a WO …",  // mandatory
  "body": ["function assignableResources(wo) {", "  …", "}"]
}
```

Canonically `body` is a **single string**; the JSON serialization also accepts an array of lines (joined on load) as a hand-editing convenience while the SDM is still edited as a raw file. The distinction is invisible above the loader: authoring happens in a code editor UI (Monaco, language id `fluxscript`), and once the SDM moves behind the backend the body is simply a text column. Scripts and config reference functions by `name`; `id` exists for stable references across renames. Bodies are parsed and schema-validated at config-save time like every other script. This collection is also the answer to multi-line script storage: hooks beyond a line or two use the same string/array-of-lines form inline or delegate to a named function.

The division of labour with the expressions tier: **expressions ask, functions think.** Show conditions and datasources are single expressions; the moment one needs intermediate variables, it is promoted to a named function and the config becomes a one-line call.

## 9. Validation and safety

- **Schema-aware static validation at config-save time** — the defining feature. Every script parses and checks against the SDM: unknown record types/fields, type mismatches in comparisons, `queue` return-value misuse, service module/function existence + arity + purity (§7a), and (once manifests carry shape contracts) query projections checked against page-builder port shapes. Errors surface when the config is saved, not when a user runs the activity.
- **The rows a service returns** (2026-12-31, docs/CALENDAR.md §5): a function that returns a list of rows declares their fields (`ServiceFunctionDef.rowKeys`), and `where`, `orderBy`, `select`, `values` and `.first.<field>` over them are checked like a `select`'s rows. Without the declaration the result is not known to the check, and a bare name in a method over it is refused.
- **A read-only type** (2026-10-18, APPS_AND_INSTANCES step 5): a host may mark a record type in the schema `readOnly` (`TypeSchema.readOnly`); `update()` and `delete()` on its records — `context.record` included — are errors at save, "<type> records never change through a script". Reads are untouched. The engine marks the platform's `sys_apps` (an app in an operation's apps list), and refuses the same at run time.
- **Record-query filters that cannot become SQL are errors at save** (2026-09-25, GRAMMAR §4.5): a service, named function or `invoke` taking a field of the row, list-field indexing and membership, reading inside a photo/file/geopoint/composite value, a reverse reference or a nested query reading the outer row, comparing a photo-like field, `iif` with branches of different types. Only the part of a chain the database takes is checked; a list held in a variable is not. One walk (`queryFilter.ts`) serves the save check and the run.
- **Runaway protection from day one**: max loop iterations, max rows per query, execution timeout — quotas enforced by the interpreter. The row quota counts **a query's result**, not the whole type, and `.count` is not limited (2026-09-25, SERVER_DATA_LOADING ruling 16). The timeout (`timeoutMs`) counts **evaluation only** since 2026-09-25: time the waiting evaluator spends waiting on the host — the database, a service — does not count (SERVER_DATA_LOADING ruling 20). It exists to stop runaway scripts, not slow databases.

### Scale strategy (large result sets)

Fetch-all-then-filter does not survive production data volumes. The measures, layered:

1. **Quotas are the fuse, not the fix** — a query over the row cap fails fast with a clear error rather than silently grinding.
2. **`.top(n)` in the chain set** — scripts can and should bound their result sets; datasources feeding pickers should always end in a `top`.
3. **Query pushdown — built 2026-09-25** (SERVER_DATA_LOADING §5). A chain's `where*` / `orderBy?` / `top?` / `.count` / `.first` goes to the host as one description (`RecordQuery`); the server's store answers it with one SQL statement, so `.count` is `COUNT(*)` and `.first` is `LIMIT 1`. References in a filter become joins. The rules both sides follow are GRAMMAR §4.5; a test table refereed both hosts at the build. No field indexes yet (ruling 6). `select` still fetches whole rows.
4. The in-memory host answers the same description by filtering — the browser's path, where nothing is refused.

## 10. Implementation

Own grammar, hand-rolled parser, **tree-walking interpreter in TypeScript** — one implementation running in the browser (datasources, show conditions, page bindings) and on the server (hooks, headless, GET `returns`).

**One evaluator, two drivers (built 2026-09-25, SERVER_DATA_LOADING §4.1).** The interpreter's internals are generator functions: every records read, mutation, service call and `invoke` passes its answer through a `yield` when that answer is a promise, and a driver resumes the interpreter:

- the **immediate** driver — `evaluateExpression`, `evaluateAst`, `executeScript`, signatures unchanged — is never handed a promise: one arriving is a runtime error naming what answered asynchronously. The browser runs this, over memory, exactly as before;
- the **waiting** driver — `evaluateExpressionAsync`, `evaluateAstAsync`, `executeScriptAsync`, each returning a promise — awaits it. The server runs this, over the database.

A plain answer is never yielded, and literals, names, member access and operators over them are answered without a generator at all, so evaluation over memory costs what it did (measured at the build: a 50,000-row `where` at parity or faster; a 20,000-iteration script loop ~15% slower). The language surface stays synchronous. Babel's `gensync` uses the same technique; no dependency was added.

Hosts integrate by implementing the root providers (`RecordsHost` — whose reads and mutations may answer with a promise, and which reports each type's declared fields and their types through `declaredFields`, for record queries — context, service registry) and calling the entry points above.

**Record queries (built 2026-09-25, SERVER_DATA_LOADING §5).** The evaluator recognises a query chain on the syntax tree (`chain`), takes the longest part the database can run (`where*`, `orderBy?`, `top?`, then `.count` / `.first` if nothing else followed), works out every row-independent part of each filter now (`resolve`, walking `queryFilter.ts`'s analysis) and hands the host a `RecordQuery`: the type, filters and sort keys as `QueryExpr` trees whose values are already converted to the field types, a limit, a count flag and `maxRows`. The rest of the chain runs in memory over the answer.

- `RecordsHost.query` (optional) answers it — at most `maxRows + 1` rows, or the count; the evaluator raises the quota. A host that has it gets only filters that can become SQL; the rest are refused when they run, naming why (ruling 14). It is not used while the script holds staged writes it could not see.
- A host without it has the evaluator answer the same description in memory, by GRAMMAR §4.5 (`answerInMemory`), where a part that cannot become SQL runs per row as ordinary DSL instead of being refused.
- A host that declares no fields for a type (`declaredFields` absent or null) keeps the older behaviour for that type: the whole type read, filtered per row by the ordinary rules, the quota counted on the type.
- `answerQuery(query, records, host)` is the in-memory answer for a host that answers queries itself but keeps some types in memory — `withModelTypes`, for the model collections.


## 11. Phases

1. **Phase 1 — expressions + queries.** ✅ Done. Grammar, interpreter, validator. Proven in the sdm workbench: `show_condition` and `List` datasources with `attributes.` dependencies (city → suburb is the acceptance test). Entirely client-side.
2. **Phase 2 — scripts.** ✅ Done (July 2026). Statements, `fail`/`warn`, `records` mutations, transactional after hooks, `queue`, named functions — built and wired into the sdm hook slots (Complete Work Order is the acceptance case: before gate + after-hook status move). The `run activity` page-builder callback (payload as `event` root) was re-scoped out to the **Extraction** milestone (root ROADMAP): it is blocked on the page builder hosting the SDM store, not on any language work.
3. **Phase 3 — services registry.** ✅ Done (July 2026). Module manifests (`params`/`description`/`kind`) behind the `services` root, read/effect purity enforced statically and at run time, registry-strict validation (existence, arity), async-shaped API with the sync-evaluator posture of §7a. Two live modules in the sdm workbench: `notify` (queued from Complete Work Order into the notification centre) and `geo` (service-backed suburb datasource). Async evaluator deliberately deferred to the backend phase.
4. **Phase 4 — headless invocation.** ✅ Done (2026-07-12), with **zero language change**: activities as the API surface live in `@fluxus/server` (tRPC → engine `validateSubmission` → the one pipeline → Postgres). The deferred async evaluator turned out unnecessary *then* — the backend snapshotted the scope's partition into an in-memory Store per request and ran the sync evaluator against it. **Reversed 2026-09-25** (SERVER_DATA_LOADING): that load grew with the operation, so the evaluator gained its waiting driver (§10) and the server reads on demand. GET activities (§5a) were deliberately not in this cut (their logging posture awaited the unified-log design); they **landed 2026-08-09** with one language addition, the `invoke` built-in, and were **logged from 2026-08-11**.

## 12. Open items

- Page-builder `run activity` callback — with the **Extraction** milestone (root ROADMAP): needs the page builder to host the SDM store; no language work involved.
- Delete semantics (`record_map: DELETE`, `records.x.delete`) — needs SDM-level decisions first.
- Aggregations/grouping in queries — add when a real case demands them. **One arrived 2026-09-14** (a WBS wanting a budget total) and was written as a named function looping over the rows, per "expressions ask, functions think" — which then hit the next item.
- **~~No text → number cast, so stored money cannot be added up~~ — RESOLVED 2026-09-22.** The diagnosis was half right and the cause was in the wrong package. A `decimal` field did persist as text, but not because the language lacked a cast: `runActivity` wrote the **raw captured bag** into the record while coercing a separate copy for the hooks, so the number never reached storage. Fixed where every write goes through — `memoryAdapter.coerceFieldValues` — and the 18 stored values converted by `packages/server/scripts/numeric-fields-to-numbers.ts`. Stored numbers now add: the projects solution's total GETs, built and broken since 2026-09-14, return real figures without a line of script changing. **Still absent, and now genuinely language-level:** a `number(text)` builtin for text that is honestly text, and `sum` on the chain (the named-function `for each` loop stands in). See `solutions/projects/docs/PROJECT_PROFILE_PAGE.md` §8-5.
- **~~A declared field absent from a record throws rather than reading as its default~~ — RESOLVED 2026-10-11** (the user's call: "do both" — a backfill for the inspections operation, and this fix). Every row that predates a new field lacks the key, and two places still looked only at the keys a record holds: a field read (`record.field`) and the bare-name scope of the chain steps that run in memory (`select`, `values`, an in-memory `where`/`orderBy`). Both now follow ruling 13, as record queries already did: **a declared field the record lacks reads null**; an undeclared name is still `'<type>' has no field` / `Unknown name`. It reads **null, not the field's default** — defaults are still applied on create only. Found again in the inspections solution, where the property facts and the finding's access broke the Job page for every job created before them. `test/query.test.ts`.
- **Combining record types in one query** (raised 2026-09-21, building the DSL
  Editor). A query has one root collection, with FK auto-dereference reaching
  outward along declared foreign keys. Joining types that are not FK-related,
  unions, and grouping across types have no expression. Ad-hoc investigation is
  where the lack is felt first — the editor exists to ask questions the
  workbench cannot, and "one root type" is the next wall after that.
- `warn(...)` surfacing: before-hook warnings are a **soft stop** (Continue/Cancel in the form — see sdm SPEC "Hooks"); after-hook warnings are informational and still console-only, pending a toast/banner slot.
- ~~Named-function governance constraints~~ — floor shipped with Phase 2 (§8); versioning/permissions later.
- ~~Multi-line script storage in the SDM JSON~~ — settled: the `functions` collection with array-of-lines bodies (§8); inline hooks use the same array form.
- ~~Formal grammar (EBNF)~~ — written: [GRAMMAR.md](GRAMMAR.md); D1–D14 all resolved.
