# @fluxus/runtime — Living Spec

Current design truth for the **Runtime app** — the runtime-plane app end users sign into: sign in, land on the operation's app menu, open the apps they may run. Updated in the same commit as any behaviour/design change (see root CLAUDE.md). Point-in-time build history lives in [phases/](phases/). The canonical schema is [SDM_Schema_Reference.md](SDM_Schema_Reference.md) — it wins on any conflict.

The package was `@fluxus/sdm` until the 2026-08-01 restructure. Two things left it and one thing stayed:

- **Gone to [`@fluxus/workbench`](../../workbench/docs/SPEC.md)** — the `<Workbench>` component and everything record-shaped: the UI tree, the attribute capture form and widgets (both moved on again to `@fluxus/page-runtime` on 2026-08-16, so a page opens the same form; the workbench supplies its host), the FluxScript form wiring (show conditions, required, validation, waivers, list datasources), the operation picker, the Schema Navigator, and the workbench's service composition. This package no longer exports a library face at all: **apps never import apps.**
- **Stayed here** — the Runtime app itself, plus the demo asset-maintenance config in [config/](../config/) (test fixture and reference only — nothing installs it) and the SDM/pipeline doctrine below, which is model-level truth rather than app behaviour.

## Model

Everything is driven by one logical config. The app reads it from the server; `packages/runtime/model/` holds a small one **for the tests only** — `attributes.json` and `functions.json` (shared pools) plus `entities/<name>.json` (record type + its workflow, always a pair) — merged into one `SolutionModel` by `src/model.ts` (typed by `@fluxus/engine`).

Those files were cut down on 2026-08-11 to exactly what `test/dsl-wiring.test.ts` and the server's `test/headless.test.ts` reach. Before that they were a fifteen-entity model that the pre-2026-08-05 seed script had installed into real databases, which then drifted from the files as each was edited on its own — one model with two copies and no authority. Nothing installs them now, and nothing left in them resembles a solution. Collections:

- **`attributes`** — standalone, reusable capturable inputs; activities reference them by `attribute_ref`.
- **`recordTypes`** — collections (`rt_<plural>`): custom fields (incl. `fk_ref` with `fk_record_type` / `fk_display_field`), optional constraints (`required`, `unique`, `immutable`, `indexed`), a `workflow_ref`.
- **`workflows`** — one per record type (`wf_<plural>`): ordered activities. One `record_map: CREATE` activity per workflow is the expected pattern; capture activities (no `record_map` — log-only unless hooks act) appear in the record-level activity strip. `record_map: "GET"` (query activities: attributes = parameters, `returns` expression = response, never mutates) is specified in DSL_SPEC §5a and **built 2026-08-09** — `act_get_work_orders` is the demo case; **logged light since 2026-08-11** (below). A GET is not offered in the record-level activity strip: it answers an app, it is not a button on a record.

Records are never edited directly. All mutation flows through activities; each run appends an `ActivityHistoryEntry` (exactly what the user entered). Attribute → custom field mapping is exact-key only; unmatched attributes are intentionally dropped (SDM §1.9.3 rule 2 — not a bug). Custom fields without a matching captured attribute seed from `default`.

Hooks (`before_hook` / `after_hook`) are FluxScript scripts (DSL Phase 2; string or array-of-lines in the JSON, joined on load). Fields like `status` change **only** via hooks — do not add a direct write path (SDM §7a); `act_complete_work_orders` is the pattern: no `record_map`, the after hook moves the status.

## Workbench surfaces (moved 2026-08-01)

The attribute-capture form wiring (`show_condition`, `required`, `validation`, `can_waive`, list datasources, composites), the file/photo/scalar widgets, and the workbench's service composition are UI and now live with their code: see [`@fluxus/workbench` docs/SPEC.md](../../workbench/docs/SPEC.md). The doctrine those surfaces implement stays below.

## Hooks (DSL Phase 2)

`runActivity` is the write pipeline: **availability gate → before hook → record_map mapping → activity history append → after hook**. `runQuery` is its read counterpart for GET activities: the same gate and the same before hook, then the `returns` expression, and nothing persists. Since the Extraction milestone it lives in `@fluxus/engine` (`createEngine({ store, config, services })`); hosts build an engine over a client and wrap `runActivity` with their own UI reactions (the workbench's are in [its SPEC](../../workbench/docs/SPEC.md)). The behavioural doctrine below is model-level truth, unchanged by either move.

- **Availability gate** — activity-level `show_condition` (on the activity def, e.g. `"context.record.status <> 'Completed'"` on `act_update_work_orders` / `act_complete_work_orders`): whether the activity is offered and invocable at all. Strict boolean — only `true` makes it available. Evaluated before capture, so `attributes` is banned (the validator rejects it at config load); `context.record` is the anchor, null for CREATE. The UI draws only the activities the server offers (`page.activities`, 2026-10-11 — [ACTIONS_OFFERED_BY_SERVER](../../../docs/archive/ACTIONS_OFFERED_BY_SERVER.md): a page's `RecordActivities`, the workbench's record activity strip, the grid's New button and with it CSV import), evaluated there with the signed-in user; the check inside `runActivity` is still the enforcement point — headless callers skip the UI. **Evaluation errors fail closed** (deliberately opposite to the attribute-level `show_condition` rule, which leaves the attribute visible — workbench SPEC): this is an access rule, and a broken gate must not wave the activity through. Availability ("does this activity apply to this record right now") is this gate's job; validating the captured payload is the before hook's. Role-style conditions on `context.user` work through the same mechanism, but a real permission model is a platform-tier concern — this complements it, it doesn't replace it. Server-authoritative re-check when the backend lands, same doctrine as the rest of the contract.
- **Before hook** — the gate. Runs with the captured attributes (type-coerced) before anything persists, in read-only mode: mutations and `queue` are rejected statically and at run time. `fail('msg')` rejects the submission with that message in the form; a runtime error in the hook also blocks (a broken gate must not wave submissions through). `warn('msg')` is a **soft stop**: `runActivity` returns `needs-confirmation` with the messages and persists nothing; the form locks its fields, shows the warnings with **Continue anyway / Cancel**, and Continue re-submits the *frozen snapshot* that was validated (edited values can never ride through on an acknowledged submit). CSV bulk import acknowledges warnings up front; `fail` still rejects rows. **Acknowledged gate warnings are recorded on the activity history entry** (`warnings` field — "warned X, continued anyway" is audit), kept separate from `capturedAttributes`. Entry attributes carry what the user entered plus anything hook logic wrote (Extraction stage 2 ruling: immutable means users never edit them; hooks legitimately write them — see engine SPEC). When the backend lands, the same gate re-runs server-side authoritatively with the same protocol.
- **After hook** — the effects. Runs after the record mutation persists, with `context.record` refreshed to the target record (the created record for CREATE); since Extraction stage 2 the history entry is appended *after* the hook (one write carrying user input, hook-written attributes, and the `system_log`). **A run is all or nothing** (2026-12-23, [FILES_AND_AUTOMATION_ENTRIES](../../../docs/archive/FILES_AND_AUTOMATION_ENTRIES.md) Part 4): a failing after hook leaves no entry and the server rolls the whole run back, so "Nothing was changed." in the failure message is true. The in-memory store has no transaction: there the record map's change stays. *Reversal:* until then a failing after hook still got its entry appended, and the record map's change committed with it ("the activity is recorded, no changes were applied" — only the hook's own changes were undone). Mutations stage during the run and commit atomically via the adapter; `queue`d service calls dispatch only after the commit. After-hook `warn`ings are informational (the commit already happened): console only, until the workbench grows a toast slot. DELETE activities run only the before hook.
- **Staging seam** — the adapter splits its writes for the transaction: `buildRecord`/`insertRecord` (createRecord ≡ both) and `validateUpdate`/`updateRecord`, so hooks validate constraints at staging time and persist on commit. Script `Date` values serialize to `YYYY-MM-DD` (midnight in the operation's time zone) or full ISO strings.
- **Named functions** — `config/functions.json`, bodies as array-of-lines (joined on load); callable from every scripted surface. Config validation enforces the governance floor: mandatory description, flat namespace, declared name matches the entry.

Acceptance (in `test/dsl-wiring.test.ts`): `act_complete_work_orders` — the availability condition hides/blocks it once Completed, the before hook warns when never started, the after hook sets `status`/`completed_date` via the staged commit. ("Already completed" moved from a before-hook `fail` to the show_condition when the availability gate landed — it is applicability, not payload validation.)

Plumbing: the DSL bridge (`buildDslSchema` / `buildRecordsHost` / `buildEvalHost` / `coerceCaptured` / `joinScript`) and `validateModel` moved to `@fluxus/engine` at Extraction — see the engine SPEC. Each host triggers the config-save-time check via `engine.reportModelFindings()` at boot ("save time" while the SDM is file-edited); diagnostics go to the console. Covered by `test/dsl-wiring.test.ts`.

**Services in the demo config (DSL Phase 3).** Two modules back the shipped scripts — `notify` (effect: `user`, `email`) and `geo` (read: `suburbsOf`, implemented in `@fluxus/engine`; it backs the suburb `List` datasource, so the city → suburb dependent picker exercises a service call end to end). `validateModel` passes the registry, so the config is checked strictly: unknown service modules/functions, wrong arity, and effect calls outside after hooks are startup errors. Sample wiring: `act_complete_work_orders`' after hook ends with `queue services.notify.user('Work order ' + context.record.id + ' was completed')` — visible proof of the outbox: the notification dispatches only when the hook commits; a `fail`/soft-stop-Cancel dispatches nothing. Since backend stage 2 that hook runs **server-side**, so the dispatch lands on the server's notify sink (process console), not this app's bell — see the dormant-bell note under Architecture. Acceptance in `test/dsl-wiring.test.ts` ("DSL Phase 3 — services through the SDM wiring"). Since 2026-12-24 `notify` is the engine's one definition (EMAIL_SERVICE 1.5); each host supplies only a sink — this app's is `notifySink(notificationLog)` in `src/store/NotificationLog.ts` (its `src/services/notify.ts` copy removed); the workbench keeps a separate dormant log ([workbench SPEC](../../workbench/docs/SPEC.md)).

**No seeds (2026-08-05).** Entity files used to carry a `seeds` block — sample records loaded into any store that had none of that type, cities/suburbs among them so the location picker worked out of the box. It is gone: config, `SolutionModel.seeds`, the `MemoryAdapter` loader, and the server's `seedOperationRecords`. It was a second write path into records, straight past activities, for demo convenience only — the one thing the invariant below forbids. An operation now starts empty and every record in it arrives through an activity; a store built from config alone holds nothing. Tests that need data build it themselves (`test/dsl-wiring.test.ts` pins a location fixture; the server's headless test raises its anchors through their own activities).

**And nothing else is prepopulated either.** The same day, the removal went the rest of the way: the seed script is deleted (with `npm run seed` / `npm run seed:server`), so nothing pushes this package's config or any page into a database, and no migration installs a demo org. [config/](../config/) is **test fixture and reference material** — the source of truth for a solution is the database, authored through the Console. Full account in the [server SPEC](../../server/docs/SPEC.md) under "Nothing is prepopulated".

Reference data (cities, suburbs, checklists) therefore has to be entered like anything else. If loading it in bulk is worth solving, it gets built deliberately as an import that runs activities — not by reviving a bypass. A "create a sample solution" action may be built later; the rule is that it runs when asked for by name, never on its own.

## The pipeline is the log (design direction, agreed July 2026 — not yet built)

There is no logging subsystem and there will not be one. Warnings, notifications, service dispatches, and observability are all **ordinary history data in the one pipeline**. Agreed in discussion 2026-07-10; lands physically with the backend (Postgres history table); nothing here is implemented in the workbench yet.

**The invariant.** All data operations happen via activities within workflows, and every workflow anchors to a record — no exceptions without prior discussion. The platform in one sentence: records have workflows; workflows have activities; activities are the only way anything happens; some record types are the system's own.

**Class: `direct` vs `system`.** Record types are classed — *direct* (business truth: work orders) or *indirect/system* (apps, no-UI workflow anchors, notifications). History entries inherit class by a rule nobody applies per-entry:
user-authored submissions on direct types = `direct`; engine-authored entries = `system`; everything on indirect types = `system`. Retention promise, precisely: **no entry of either class is ever edited; direct history is never trimmed; system history is retention-managed** by a visible governed policy (management tooling later — not MVP).

**Recording what a run did.** A run that executes an after hook appends up to two entries to the record's history:

1. *Submission entry* (`direct`, user-authored — exists today): `capturedAttributes` = exactly what the user entered; acknowledged gate warnings ride on it.
2. *Execution entry* (`system`, engine-authored — the after-hook run recorded like a human's run): its attributes state plainly what the machinery did — "record XYZ created", "email sent", after-hook warnings. **Appended only when there is something to say.** This replaces both the "activity log stream" and the "outbox table" ideas — deleted from the vocabulary.

No linking key between the two: every activity runs against a record, so both entries already sit on the same record's history. If real usage ever shows a tracing gap, a link can be added then — not before.

**Entry shape rulings (2026-07-12, land with the backend; the browser POC keeps its current fields until then):**
- *An entry is its attributes.* System-produced values use reserved attribute keys rather than special fields: `system_log` (hook log lines — implemented in the engine already) and `system_warnings` (acknowledged gate warnings — replaces the entry's separate `warnings` field).
- *Waivers:* one attribute, one row/entry — never a separate line. The waived attribute's value stays `null` (typed consumers see exactly "missing") and the mandatory reason is recorded **alongside the attribute** as `waive_desc`; its presence is the flag. Replaces the separate `waived` map.
- *Class is never stored per entry:* declared on the record type; an entry's class is derived from (type class, author). Entries store the author.

**Notifications — OPEN, deliberately deferred (July 2026).** The candidate shape is "notifications are records on an indirect record type" (created through the pipeline; delivery outcomes appended as activities), but this is *not agreed*: what notifications the platform actually needs is unknown yet, and designing their storage before knowing their use is premature. What IS agreed: no bespoke store survives long-term — the workbench's current `NotificationLog` + bell is a disposable stand-in either way. Added 2026-07-12: the notification centre conflates two roles, and only one is its own. The *audit* role (a record of what hooks sent) belongs to the pipeline — every `notify.*` call originates inside an activity run, so the fact of sending rides the history entry as attributes, same as `system_log`. The *delivery* role is the survivor: a notification is addressed to a **user**, not a record, and an inbox needs per-user addressing and read/unseen state — user state the pipeline shouldn't hold. Endgame: pipeline holds the truth of sending; the notification centre is a thin delivery view/inbox stub whose own storage is ephemeral UI state, never a second source of truth. Related deferred question, same discussion: history entries that need to **move/re-anchor from one record to another** (e.g. a notification arising on one record but belonging to another) — to be worked through against the never-edited promise (the archiving move-never-edit precedent is the likely key).

**GET requests are logged light** — **BUILT 2026-08-11** (DATA_THROUGH_ACTIVITIES step 3): params, caller, outcome, duration — **never the returned data**. (This deliberately supersedes the earlier "GET writes nothing": system-class + governed retention resolves the objection that killed logging then.) As built: one ordinary history entry on the anchor record, with the parameters as its attributes and the reserved keys `system_outcome` / `system_duration_ms`; a read with no anchor leaves no trace, and a read a hook invoked is subsumed by the run that asked, per the rule below. The **class** part is still unbuilt — record types carry no class, so a read entry is not yet distinguishable as `system` and nothing is retention-managed. That is what makes reads the first entry class whose volume is driven by browsing rather than by doing, and therefore the thing likely to force retention tooling first.

**Read service calls are not logged individually** (datasource-evaluation volume); they're subsumed by the activity/GET that triggered them. Effect dispatches are always recorded (execution entry + notification-style records).

**`watch` is the single escalation valve** — a per-activity dial that captures more when needed: validation failures, individual read calls, payloads. One mechanism; no ad-hoc logging switches.

**Not logged / parked (decisions, not accidents):** UI errors — not logged, accepted. Rejected submissions (gate `fail`) leave no trace — watchable when needed. SDM config edits live outside the pipeline — the platform-to-build-the-platform spiral is deliberately not entered.

**Sequencing:** MVP-first — ride the pipeline, take the free wins (uniform audit, AI-legible stream, zero logging concepts for solution builders), build retention tooling when real usage provides metrics.

## Cancelling a mistaken activity (doctrine, decided July 2026)

Activity history is append-only and never edited, so **cancel can never mean delete — it means compensate**: post a new activity that reverses the effects and references the mistake, the way accounting posts a reversal instead of erasing a journal entry.

- **No generic platform "undo".** Auto-inverting `record_map` effects is unsound: after hooks and `queue`d service calls are not invertible (a sent notification stays sent), and later activities may have overwritten the same fields — an automatic revert restores neither correctness nor truth.
- **Cancellation is modeled, not built in.** Where a workflow needs it, the SDM author defines a compensating activity (`act_cancel_...`, `act_correct_...`) whose hooks implement what "undo" means in that domain; its own availability `show_condition` governs when cancelling is allowed. The Phase 2 DSL is already sufficient.
- **Future nicety (not built):** a `cancels`/`corrects` reference on `ActivityHistoryEntry` linking the compensating entry to its target, so the UI can badge cancelled entries and audits can trace the pair.
- **Ruled out permanently:** any admin surface that edits or removes history entries — it would break the never-edited promise the spine is built on. (Pre-commit, the before-hook `warn` soft stop already catches the "obvious mistake"; compensation is the post-commit answer.)

## Architecture

```
config/{attributes,functions}.json + config/entities/*.json
  └── config.ts (merges to one typed SolutionModel — the tests' model only,
        installed nowhere; the running app reads config from the server)

src/host.ts (backend stage 2): FluxusClient.connect() →
        the operation's model + published pages, and NO records: since
        2026-08-16 signing in no longer ships the operation's data to a
        browser that renders pages (DATA_THROUGH_ACTIVITIES step 5). The
        MemoryAdapter starts empty and fills as pages ask — GET activities
        for what they show — a page's record from its record GET — and
        client.activityValues for what an activity opened on a record needs
        (PAGE_RECORD_DATA, 2026-12-28) — never a whole record;
        createPageRuntime({client}) — the @fluxus/page-runtime handle; one
        throwaway engine for reportModelFindings() at boot (since M15 the app
        renders pages only, so nothing else here needs one); main.tsx awaits
        initHost() before rendering (server unreachable → boot error screen,
        no fallback)
        └── context/RuntimeContext (shell state: session/auth, the identity
              line's three names, the open app and its record)
              └── components/ (MenuNav, PageView, NotificationCentre)
                    read via useRuntime()
```

The package has **no library face** since the 2026-08-01 restructure: `src/index.ts` and `"main"` are gone with the workbench, and no package imports this one. Apps never import apps.

- The Store-contract seam paid off at backend stage 2 (2026-07-12): hosts swapped `LocalStorageAdapter` for a fetched `MemoryAdapter` snapshot (`@fluxus/client`) with the UI untouched — reads and FluxScript evaluation stay local and synchronous; every mutation is a server-side `activities.run` (hooks + persistence live there only) followed by a refresh. **Since 2026-08-16 this app holds no partition at all** — it connected with `records: 'none'` (the only behaviour since 2026-11-09, when the option went), so the refresh re-reads only the records in hand, and what a page shows comes from GET activities. *The partition remained what the Console's workbench ran on until 2026-11-09, when it moved to fetching what each screen shows (CONSOLE_RECORD_FETCHING) and `records.partition` and the `records` connect option were removed.* This package keeps the demo config (as test fixture), the Runtime shell, and its own `NotificationLog` + notify sink (`notifySink` in `src/store/NotificationLog.ts`; geo moved to the engine at DSL Phase 4, the notify module on 2026-12-24).
- **Notification bell is dormant since stage 2**: hooks (and their `queue services.notify.*`) execute server-side, where the sink is the process console. The bell + `NotificationLog` stay wired (manifest still validates) and come back to life with the unified-log design.

## UI

The app is `main.tsx` → `App.tsx`: the operation's apps and nothing else. The record
surface is [`@fluxus/workbench`](../../workbench/docs/SPEC.md), mounted by the
Console — not by this app (M15).

**One app means no menu (2026-12-30).** When the caller's menu holds a single app
(one inside a group counts; `onlyMenuApp`, `src/onlyApp.ts`), it opens by itself
and there is no side panel, no ☰ and so no "Powered by Fluxus" line. It goes by
the person, not the app: a customer whose menu is their portal, an inspector
whose menu is My Jobs. An address naming an app they may run still opens it (a
record's page, say); one naming none, or one they may not run, opens the only
app. That **rewrites** the address (`landedApp`), so Back does not return to an
empty screen. The solution's name in the top bar opens the only app: without a
menu, it is the way there from a page opened from a bookmark. An empty menu, or
two apps or more, is as before.

```
Runtime app — src/App.tsx
Header (identity line, notification bell, user menu)
├── Side panel — MenuNav (the caller's app menu, built on the server)
└── Content — PageView for the open app's page, else the empty state
      ("Nothing is set up for you here yet" / "Nothing open"), or
      "This app is not set up for this operation" for an id the caller may not run
```

**On a phone (2026-12-30, [PHONE_VIEW](../../../docs/PHONE_VIEW.md) §7).** The top
bar holds the **organisation's** name and Sign out: no solution name, operation,
bell or person's name. That name opens a person's only app, as the solution's does
on the desktop; a public page shows it too. The menu lies over the page: open at
first only when no app is, closed by a tap on an app, ☰, a tap outside (the top bar
included) or Escape, and whenever another app opens by any other way,
and not remembered, so `fluxus:sdm:nav-open` stays the desktop's. What a phone is
comes from page-runtime (`usePhone`); `App.css`, a plain file, repeats the line.
`index.html` has the viewport line, without which a phone shows the desktop shrunk.

**Apps, since 2026-10-18 (APPS_AND_INSTANCES Part 2 step 2, §2.7).** At
connect the client fetches `apps.user`: the apps the caller may run (each with
its id, name, page and definition), their published pages, the app menu built
from them on the server.
`MenuNav` draws that menu (a leaf shows its app's name). Opening an app —
from the menu, `services.app.open(appId, { recordId })` or an `OpenApp` button in a page, or a link —
sets `client.appId` before anything on its page can make a call, so every call
the page makes names its app, and the server checks it. An id the caller may
not run says the app is not set up for this operation. **Removed in step 6
(2026-10-18): the old way** — `services.page.open(page, record)`, OpenPage
targets and RecordList action columns named a page and opened the operation's
only app made from it (`appIdForPage`); the step 6 script rewrote every link to
open an app by its id, read from the app's definition. `PageView` is
keyed on the app, so two apps made from one page start the page afresh, and
passes the app to the page as `context.app` (its definition parsed from JSON;
one that will not parse reads as empty). **Reversed: the no-menu fallback**
(`PagesList`, the list of every openable page shown when an operation had no
menu) — a page not in the operation's apps list cannot be opened there, so an
empty menu says nothing is set up.

**What is open, in the URL (2026-08-11; `app=` since 2026-10-18):** `?app=<appId>&record=<recordId>` beside `?operation=`. `app` is the id of an app in the operation's apps list; `record` names the record its page is about (a pure view has none). Both are read at boot, so a link opens where it says; picking another app rewrites `app` and drops `record`, which belonged to the app it was opened in. **`page=` went with `app=`**: until step 6 an old link carrying `?page=<path>` opened that page's only app in the operation; since step 6 (2026-10-18) it opens nothing. **Each page opened is a history entry** (2026-09-23): a menu pick or a page opened from a page pushes one — re-opening what is already open pushes none — and Back/Forward reopen what the URL then names. The entry was replaced until then, so Back had nothing inside the app to return to. Each entry carries its depth in the app (`history.state.fluxusDepth`, 0 for the page the tab landed on), because the browser will not say whether Back would leave the app — that is what greys `PageHeader`'s back arrow on the first page. **Each entry also keeps where the reader was** (2026-09-26): the page's panel scroll and, where its tab strip switches sections, the tab showing — `history.state.fluxusScroll` — written into the current entry 200 ms after scrolling stops (browsers limit how often an entry may be rewritten) and at once before another page is opened. Back and Forward hand it to the page, which puts the reader back (page-runtime SPEC § Rendering); a page opened from the menu or another page is a new entry and starts at the top. A reload keeps the entry, so it returns to the same place too. The operation param is a different thing — it establishes *which operation this app runs* before any of this, and it is the client-trust operation handle that will eventually retire it, not this addressing.

**Which operation it runs (2026-07-26):** `?operation=<id>` in the URL selects it (`initHost` reads the query string and passes `operationId` to `FluxusClient.connect`); absent ⇒ the client's default operation, so existing links keep working. This is how the Console's Operations list launches the app — Console's **Open** on an operation opens `${VITE_FLUXUS_RUNTIME_URL}/?operation=<id>` in a new tab — and it makes an operation a plain bookmarkable address.

**Pages (2026-07-19, extended M15):** pages render via `@fluxus/page-runtime` (`PageView` — plain `<style>` tag for the renderer css, no shadow DOM). The "Pages" listing that introduced them was the no-menu fallback until 2026-10-18, when it went; `MenuNav` addresses apps. The open app lives in `RuntimeContext` — since M15 there is no record selection beside it to return to.

**Public apps (2026-12-28, PUBLIC_ACCESS Part 2):** boot reads `?app=<id>` with no `?operation=` and tries `initPublicHost` first — `FluxusClient.openPublic`, no sign-in. A public app renders `PublicApp`: the solution's name, the operation chip and the app's page; no menu, no user menu, no navigation (`openApp` throws). Not available (not public, missing, expired — one answer) → the normal boot, sign-in first. The session a right code starts (Part 3, `client.onSession`: its token and the email confirmed) is kept for the tab in `sessionStorage` (`fluxus:runtime:access:<appId>`). A form's code step is the capture form's (page-runtime); the Turnstile site key is `VITE_FLUXUS_TURNSTILE_SITE_KEY`.

**Magic links (2026-12-29, PUBLIC_ACCESS Part 4):** `?access=<key>` comes before everything else at boot and renders `MagicLink`. Its code screen sends a code as soon as the Turnstile check passes (at once with no site key), and the right one opens `PublicApp` about the link's record. The session — app id, record id, token — is kept for the tab under `fluxus:runtime:access:<key>`, so a reload asks for no code (`openKeptMagicLink`). When the session ends (`client.onLinkSessionEnded`) the code screen comes back over the page: after a refused send the page and its form stay; after a refused read the page is opened again. Under it the page is `inert` and Escape does not reach its dialogs. A failed Turnstile check offers "Send a new code"; a link whose record is gone says "This is no longer available".

**Signing in (2026-12-29, docs/CODE_SIGN_IN.md):** two screens, chosen by the address. `SignIn` — email and password, and *Set your password*, which is a person's first one and "forgot password" too; nobody creates an account here. `CodeSignIn` at `?operation=<id>&sign-in=code` — a code emailed to them, for people given that address. `sign-in=code` stays in the address, so a bookmark and a sign-out return to it. Either screen sends the address's operation with its request for a code, so the email can name it (docs/SIGN_IN_EMAILS.md). An account whose email is not proven is signed out; `SignIn` then opens at *Set your password* saying why.

**Signed in, but not a user here (2026-12-30):** a connect the server refuses (`isRefused`) shows `NoAccess` — who they are signed in as, that they have no access or are suspended, and Sign out — not the "Can't reach the server" screen. A sign-out that fails says so, here and in the user menu.

**A visitor who becomes a user (CODE_SIGN_IN §5):** `client.onBecameUser` drops the tab's visitor session, puts their email in `sessionStorage` (`fluxus:runtime:access:new-user`), and **replaces** the page with the code screen, so Back does not return to a dead one. Boot reads the email once (`takeNewUser`): `CodeSignIn` sends their code at once and says they now have an account; a reload sends no other. Someone else signed in in that browser is signed out first.

**Runtime shell (M10, 2026-07-26 — CONSOLE_RUNTIME_SPEC §4):** the app is chrome around the effective menu. Top bar: a ☰ toggle (nav collapse, persisted at `fluxus:sdm:nav-open`), the identity line (below), then the notification bell, and (auth configured) a user menu — signed-in name + Sign out (`hostAuth.signOut()` then reload, so boot re-runs the sign-in gate; `host.ts` exports `currentSession`/`hostAuth` for it). Nav: `MenuNav` — the caller's app menu as the server built it (`client.menu`, since 2026-10-18; it was the role-filtered effective menu, `client.visibleMenu()`, with the pages listing as the no-menu fallback). *Amended M15:* the record-type list is gone from this nav entirely — it belongs to `<Workbench>` now — and so is the "Workbench" menu item.

**Identity line (M13, 2026-07-27):** the header answers who you work for, which app you are in, whose data it runs on, who you are, and whose platform this is. Left: **org name** `·` **solution name** (`.app-org` / `.app-header-sep` / `.app-title`). Right, before the toggles: the **operation name** as a context chip (`.op-chip`) — display-only, since switching operations in-session needs a memberships list that does not exist. All three come off `FluxusClient` (`orgName` / `solutionName` / `operationName`, resolved at connect from `operations.get`). Platform attribution is one **"Powered by Fluxus"** line pinned to the foot of the nav (`.powered-by`; `.side-panel` is now a column with a scrolling `.side-panel-nav`) — at the edge, never competing with the tenant's branding in the bar. Names come from the tenancy's own rows — nothing installs a demo org, solution or operation any more (2026-08-05), so each is whatever its admin named it, falling back to the id when a row is missing.

**The page area is `.page-view` (2026-08-20).** `PageView` had been styling itself with `.panel` — a workbench class, scoped under `.workbench`, which this app stopped mounting at M15. The rule simply did not exist here, so the open page had no box: no `flex`, no height, and `min-width`/`min-height: 0` missing, which is what makes a flex item refuse to shrink below its content. A page therefore sized itself to whatever it contained and its panels were squeezed from the outside — found through a work order list whose action buttons had nowhere to be. The Console's own preview was never affected; `.pe-preview-content` has always been a proper flex box.

**Workbench out of the Runtime app (M15, 2026-07-27 — BUILT; CONSOLE_RUNTIME_SPEC §4):** the Runtime app renders published pages only. Raw record access, running any activity, CSV import and the schema navigator are design-plane work, so the whole cluster collapsed into `<Workbench client user? />` and moved to the Console, where it mounts as a solution-level tab against the M9 data operation. What changed here:

- **`AppContext` is gone**, split in two. `context/RuntimeContext` holds this app's shell state (session/auth, the identity line's three names, published page paths, the open page); the workbench's own context holds everything record-shaped. Nothing above `<Workbench>` knows the record state exists — that mixing *was* the coupling.
- **Consequences, by design**: no "Workbench" menu item, no record-type list in the Runtime nav, and an operation whose solution has no published pages shows an empty app. The escape hatch is gone deliberately.
- **Package shape, since 2026-08-01**: the cluster is its own package, [`@fluxus/workbench`](../../workbench/docs/SPEC.md) — which owns its component contract, its css-as-a-string rule, the operation picker, the Schema Navigator and its panel layout. M15's interim shape (`src/index.ts` + `"main"` exporting `<Workbench>` from this package) is gone: apps never import apps.

**UAT component labels: removed 2026-08-01.** The header "Labels" toggle and `context/UatLabels.tsx` overlaid each region with its component name for UAT feedback. Deleted along with every `ComponentLabel` usage and the `fluxus:sdm:uat-labels` key.

## Naming conventions

Collections are plural: `rt_<plural>` / `wf_<plural>` / plural display names. Activity IDs `act_<verb>_<plural>`; activity display names singular (they act on one record). Rationale: types and workflows name collections; an activity acts on an instance.

## Adding a record type

Add a workflow (with one CREATE activity) and a record type (`workflow_ref` pointing at it) to the config. Rules: attribute keys matching custom field keys are written on create; unmatched dropped; unmatched fields seed from `default`; constraints enforced by the adapter.
