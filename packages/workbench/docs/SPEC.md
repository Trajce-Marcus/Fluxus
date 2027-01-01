# @fluxus/workbench — Living Spec

Current design truth for the workbench UI. Updated in the same commit as any behaviour/design change (see root CLAUDE.md).

This package is UI over two contracts it does not own: the **SDM schema** ([`@fluxus/runtime` docs/SDM_Schema_Reference.md](../../runtime/docs/SDM_Schema_Reference.md) — canonical, wins on any conflict) and the **activity pipeline** ([`@fluxus/engine` docs/SPEC.md](../../engine/docs/SPEC.md)). Hook/pipeline doctrine, the pipeline-as-log direction and the compensating-activity ruling live in the [Runtime app's SPEC](../../runtime/docs/SPEC.md) and the engine SPEC, not here.

**History:** the workbench lived inside the SDM package (`@fluxus/sdm`, now `@fluxus/runtime`) through M15, which collapsed the cluster into a mountable `<Workbench>` component and moved it to the Console. It became its own package at the 2026-08-01 restructure — a file move plus a name, no behaviour change. Point-in-time build history for the pre-extraction phases is in [`@fluxus/runtime` docs/phases/](../../runtime/docs/phases/).

## The component contract

```tsx
<Workbench
  client                 // connected @fluxus/client — the scope, injected
  user?                  // ContextUser for ctx.user parity in expressions
  operationId?           // null = none picked
  operations?            // the pickable list
  onSelectOperation?     // omit and the picker hides (host binds the operation itself)
  operationError?        // why the last switch failed — rendered under the control
/>
```

- **The component builds its own engine** from the client it is handed: `createEngine` over `client.adapter` + `client.model`, notify + geo modules, optional `user` for `ctx.user` parity. Rebuilt when the host re-scopes the client.
- **Nothing above `<Workbench>` knows the record state exists.** `WorkbenchContext` holds selected type, selected record, `runActivity` and the adapter reads; the host's shell state stays the host's. That mixing *was* the coupling M15 broke.
- `runActivity` is async: it round-trips `client.runActivity` → server `activities.run` → re-fetch of what is held, then applies the workbench's UI reactions (deselect a deleted record via the result's `recordId`, console the returned after-hook warnings).
- **Which actions are offered is the server's answer** (2026-10-11, [ACTIONS_OFFERED_BY_SERVER](../../../docs/archive/ACTIONS_OFFERED_BY_SERVER.md)). `offeredActivities({ recordId } | { typeId })` in the context calls `page.activities` through the client; the server evaluates each action's condition with the designer's **real roles in the chosen operation** (until then the Console handed the workbench `roles: []`, so role conditions were false for everyone). `isActivityAvailable` is gone from the context. `AvailableActivities` and the grid's create button ask asynchronously — nothing is drawn until the answer for *that* record or type arrives — and ask again on every snapshot refresh (`snapshotVersion`, bumped by the adapter subscription, which a run's partition re-fetch triggers). The local engine still evaluates the capture form's own conditions and datasources.
- Two separate gets on type selection, kept separate for the future CQRS split: `getRecordTypeDef(typeId)` (def + workflow → grid columns, CREATE discovery, activity strip) and `getRecordTypeData(typeId)` (instances → grid rows).
- **Each screen fetches what it shows** (CONSOLE_RECORD_FETCHING, 2026-11-09) — the client holds no records at connect. `useHeldLists` / `useHeldRecord` (in `WorkbenchContext`) hold a list or a record while the screen shows it and let go when it closes or moves on, telling *loading*, *failed* and *loaded* apart; a new client after a model save fetches again. `RecordsGrid` holds its type (`records.list`, rows without history, reference **labels** beside them) — from selecting a type or the picker's `typeId`. `RecordView` holds whichever record is on screen **by id** — selected, created, followed by reference, a related row, back, forward — and shows nothing, so opens no form, until `isRecordFetched`: a list row brings labels, not the records its references point at. A record that cannot be fetched says so (the silent fall-back to the selected record is gone). `RelatedRecords` holds, per reverse reference, the rows whose field holds the record on screen (`records.list` with `fieldKey`/`value`). Expressions evaluated here that read `records.*` (a field show condition, the `geo` lookup) see only what is held, as in the Runtime.

**Styling travels in the tree, not in a stylesheet import.** `Workbench.tsx` exports its css as a string and renders `<style>{css}</style>` inside its own subtree (also exported as `workbenchCss` for a host with its own injection channel). A `.css` file import was the first cut and was **wrong**: the Console mounts its shell in a **shadow root**, which a bundler-injected document-level stylesheet never reaches. The failure mode was quiet — the workbench rendered its data as near-black text (`#0f172a`) on the Console's `#1e1e1e` shell with no background of its own, so it read as "no data". Same reasoning as `PageView`'s `<style>{pageRendererCss}</style>`; a `<style>` element applies in both a shadow root and the light DOM. All rules are scoped under `.workbench`. Known cosmetic: the workbench is light and the Console is dark — a themed workbench waits on the branding config (CONSOLE_RUNTIME_SPEC §10).

## UI tree

```
<Workbench client user? operationId? operations? onSelectOperation? /> — src/Workbench.tsx
├── OperationPicker (side menu, above the types — whose data am I looking at)
├── RecordTypeList (its own nav pane — retired from the Runtime shell at M15)
├── RecordsGrid — sort, search, count, CSV import/export, FK links, CREATE launch
│   (the first CREATE, shown when the server offers it with no record)
└── RecordView — owns back/forward nav state (viewedTypeId derived from record.typeRef)
    ├── AvailableActivities (what the server offers on the record; CREATE
    │   excluded — it runs with no anchor record, so the server would refuse it
    │   here; GET never offered — a query answers an app, not a button on a
    │   record; in the workflow's order — no sort_order since the activity
    │   pool, 2026-10-10)
    ├── RecordDetails (read-only custom fields; FKs via FkDisplay asLink)
    ├── RelatedRecords (reverse-FK index)
    └── ActivityHistoryList (who did it by name, from the client's
        `authorNames`; a visitor by email; the saved id on hover)
```

**The workbench picks its own operation (ruled 2026-07-31):** the workbench's *model* — record types, workflows, activities — is the solution's; its *records* are one operation's partition, and two operations running the same solution hold entirely different data. That split was invisible while the choice lived in the Console header, so the picker moved into the workbench's side menu, above the record types, and the header's **Data** picker is gone. `operationError` is not optional in practice: the `<select>` is controlled by the *committed* choice, so a re-scope that fails snaps it back to the previous operation and reads as a picker that does nothing — the host catches and passes the reason, which renders under the control. **Nothing is auto-selected** — with no operation the record types still list (they are the model), while the grid and the record pane say *"No operation selected — pick one above"* and no activity can run, because every activity writes into a partition. The choice stays **solution-wide**: the Console remembers it at `fluxus:page-builder:workbench-operation:<solutionId>` and the page preview reads the same one, so Console and Runtime never disagree about what exists (the M9 ruling, CONSOLE_RUNTIME_SPEC §3).

**Schema Navigator:** org-chart-style record-type relationship viewer — focal type centred, FK targets one side, reverse FKs the other, click to recentre; launched from the RecordView header.

**Panel layout** (July 2026 UX pass): each content panel is a fixed `panel-header` strip over a scrolling `panel-body`, so the grid toolbar and the record header stay pinned; the grid's column headers are additionally `position: sticky` inside the scrolling body (which requires `border-collapse: separate` — collapsed borders don't stick). The picker dialog reuses RecordsGrid without this structure (`pickerMode`).

**CREATE selects its record:** after a successful Insert-row CREATE, the grid selects the new record via `RunActivityResult.recordId` (clearing any search filter that would hide it) and scrolls its row into view; the detail view follows the selection. CSV import deliberately leaves selection alone.

**CSV/JSON export** (`src/export.ts`): flattens record instances against their custom field defs.

## FluxScript wiring (DSL Phase 1)

The workbench executes FluxScript (see `packages/dsl`) for the attribute features below. Evaluation plumbing — `buildDslSchema` / `buildRecordsHost` / `buildEvalHost` / `coerceCaptured` / `joinScript` — lives in `@fluxus/engine`.

**Where the form lives (2026-08-16).** `AttributesForm` — the composer these rules run in — **moved to `@fluxus/page-runtime`** (`capture/`), because a page opens the same form and had been making do with a text-box imitation. The rules below are unchanged and still described here, where they were built; what this package now owns is the *host* the form asks. `WorkbenchContext` builds a `CaptureHost` (this workbench's engine for expressions, so `context.user` and the notify/geo modules are in scope; `client.query` for a datasource that names a GET; `client.uploads`; label resolution off the adapter) and `components/WorkbenchCaptureHost.tsx` adds the one part that is the workbench's alone — `RecordPickerDialog`, which browses the record snapshot a page does not have. The picker is added *there* rather than in the context module so that a context importing components which import the context back never becomes a cycle. **Since 2026-09-23 it is the no-datasource path only** — an attribute that names a `datasource` gets page-runtime's `SearchRecordPicker` on every host, because searching over a GET needs nothing the workbench has not already supplied — and **it supplies the label with the choice** (`onSelect(value, label)`), which the form used to resolve afterwards off the snapshot. Behaviour here is unchanged: the label is the record's own display field, or its id, which is what `resolveDisplayLabel` returned. `dslEvaluate` is gone from `useWorkbench`: the form was its only caller, and it reaches the same engine through `captureHost.evaluate`.

- **`show_condition`** on an activity's attribute usage (e.g. `"attributes.city is not null"`): evaluated live in AttributesForm; hidden attributes are excluded from submission. Evaluation errors leave the attribute visible (a broken condition must never make an input unreachable — the activity-level availability gate deliberately does the opposite and fails closed).
- **`required`** on an activity's attribute usage: blocks submission until captured (inline banner + `*` on the label). Per-usage, not per-attribute — a shared attribute can be optional in one activity and mandatory in another. Hidden attributes are exempt by construction.
- **`validation`** (+ optional `validation_message`) on a usage or attribute def (usage wins): a FluxScript rule that must evaluate `true` for the captured value, with the value injected as the extra root `value` — e.g. `"value <= now()"` on completed_date. Runs on submit for visible, non-empty attributes (empties are `required`'s job). Captured strings are **type-coerced** first (`date`/`int`/`bool` per the attribute's type; `coerceCaptured` in the engine's bridge), which also types `attributes.*` in show conditions and datasources. Date attributes render as native date inputs.
- **`can_waive`** on an activity's attribute usage: the user may declare the value unavailable — a **"Can't provide"** toggle replaces the input with a mandatory reason box. No fake data is entered to satisfy `required`. The waiver is stored on the history entry as `waived: { <key>: <reason> }` (presence of the key is the flag; only waived attributes appear), kept out of `capturedAttributes`. Waived attributes never write to record fields: on CREATE the field seeds from its default, on UPDATE the existing value is untouched ("can't provide it now" must never blank last month's value). Scripts see the attribute as null. Show conditions and hooks handle *predictable* branching; waivers absorb the unpredictable physical realities of data entry — and being recorded data (not silence or garbage), they can later power a data-gaps worklist. Sample: `serial_no` on `act_create_assets`.
- **`List` attributes** (`type: "list"`): `type_config.datasource` is a FluxScript expression yielding a list; `key_field`/`display_field` map items to options. Current form values are injected as `attributes` (empty strings read as null), so dependent pickers (city → suburb) re-evaluate as values change; stale selections self-clear. **Since 2026-08-16 the datasource may name a GET** (`invoke('act_get_crews', { region: attributes.region })`) — it is evaluated through the engine's rounds, briefly showing *Loading…*, and the server re-runs the same expression at submission ([DATA_THROUGH_ACTIVITIES step 4](../../../docs/archive/DATA_THROUGH_ACTIVITIES.md)). It is the only capture expression allowed a round trip: conditions and validation rules re-run per keystroke and stay local.
- **Composite attributes and sections** (2026-07-18): a composite renders as its question label with sub-attribute inputs stacked beneath (per-cell required/waive/show_condition); section markers render as headings with their description. Cell state is flat in the form (`attr.sub` keys); the engine owns nesting (see engine SPEC and SDM_Schema_Reference §1.5). **ActivityCard displays entry attributes in activity-definition order** — the stored entry is jsonb (key order not preserved), so the definition is the ordering truth; composite values display one row per cell under the dotted `attr.sub` key, unknown keys (system_log, hook extras) after. **Its author** shows the first 8 characters of the user id, or **"Automation"** for an entry a hook-started run wrote (author `"automation"`, FILES_AND_AUTOMATION_ENTRIES 4.2 — approved 2026-12-21).

## Attribute widgets: files, photos & scalars (2026-07-18)

The capture + display widgets for the file/photo/scalar types
(ATTRIBUTE_TYPES_FILES_SCALARS §10) **moved to `@fluxus/page-runtime`
(`capture/attributeWidgets.tsx`) on 2026-08-16** with the form that composes
them. Every widget is a **pure controlled component**: value in, `onChange`
out, config as props, the upload service injected — zero imports from any
host's stores or context, which is what made the move a re-export away. That
second consumer the restructure anticipated turned out to be the page runtime
itself, so they landed there rather than in a fourth library. This package
imports the display ones (`PhotoThumbs`, `FileChips`, `PhotoCountCell`) for the
grid, record view and history card.

- **Capture**: `PhotoInput` (messenger-style thumb grid + add tile, per-thumb
  remove, single or multi), `FileInput` (paperclip rows + add), `TextAreaInput`
  (`multiline` text), `DateTimeInput` (native picker; stamps the local offset,
  §1), `TimeInput`, `NumberInput` (int step 1 / decimal step from
  `decimal_places`). `ScalarInput` routes an attribute/cell to the right one;
  `reference`/`list` keep their existing picker/datasource widgets.
- **An activity history entry** is drawn by page-runtime's `HistoryEntry`, and its values by `ValueCell`, both
  shared with the `ActivityHistory` page component (2027-01-01, [ACTIVITY_HISTORY](../../../docs/ACTIVITY_HISTORY.md) §7). The
  lines are prepared here (`displayRows`): attributes by key, unformatted.
- **Display**: `PhotoThumbs`, `FileChips` (history + record details),
  `PhotoCountCell` (grid cell: first thumbnail + count badge). All resolve
  presigned GET URLs lazily through the injected service.
- **A field holding several values** shows them with commas between, in the
  grid, the record and its activity history (engine `listText`, 2026-12-31).
- **Form state** is `Record<string, unknown>`: scalars stay strings, but
  file/photo attributes hold descriptor objects (arrays when `multi`). The
  `isBlank` engine helper is the shared emptiness test (required / validation).
- **Upload service** is `client.uploads` (the `@fluxus/client` UploadService),
  memoised once in `WorkbenchContext` and injected via context; scope is pre-bound so
  widgets stay scope-blind. The full hash → EXIF → thumbnail → presign →
  direct-to-R2 PUT flow lives in `@fluxus/client` (client SPEC), not here.
- **Descriptor rendering** on records/history keys off the value shape
  (`isDescriptorValue`): a bag with a `storage_key` renders as thumbs/chips
  instead of `[object Object]`. A **geopoint** is a bag with no `storage_key`,
  so the grid and the record view print it through the engine's `geoPointText`
  (`-37.9003, 144.6614`) — same reason, same one-line treatment (2026-09-22). Custom fields stay dumb storage — a photo maps
  to a field only by exact-key, else it lives in history alone.

**Since 2026-12-30 ([PHONE_VIEW](../../../docs/PHONE_VIEW.md) §6)**, from the shared widgets:

- **Opening a photo or file** opens the tab on the click and gives it the address
  when that arrives, so an empty tab shows for a moment. If the address fails, the
  tab closes and a line says it could not be opened; if the browser refuses the
  tab, a link shows instead.
- **On a touch screen** the form's `PhotoInput` has two buttons, "Take photo" and
  "Choose photos". With a mouse it keeps the one tile.
- The form's **phone sizes do not apply here**, however narrow the window: they are
  for `ActivityFormModal`'s box, and this package has a dialog of its own.

## Services (DSL Phase 3)

The engine and `services.time` are given the operation's time zone (`client.timeZone`, 2026-12-31), so a condition here reads dates as the server does.

`WorkbenchContext` composes two service modules (DSL_SPEC §7a) into its engine, registered with both the evaluator and the validator:

- **`notify`** (effect) — the engine's one definition (`buildNotifyModule`, EMAIL_SERVICE 1.5, 2026-12-24 — this package's copy removed) over `notifySink(log)`: `user(message)` and `email({ to, subject, body, … })` both land in this package's `NotificationLog` (`src/store/NotificationLog.ts`, localStorage-backed, capped at 200, subscribe pattern). Nothing is sent and no email row is written — that needs the database.
- **`geo`** (read) — `suburbsOf(city)`: suburb records for a city id, ordered by name, over whatever city/suburb records the operation holds (nothing until they are created — the SDM ships no records since seeds were removed 2026-08-05). Backs the suburb `List` datasource (`services.geo.suburbsOf(attributes.city)`), so the city → suburb dependent picker exercises a service call end to end. The implementation lives in `@fluxus/engine` (Store-backed and host-agnostic — the workbench imports `buildGeoModule`).

**The workbench's notify sink is dormant, deliberately.** Hooks (and their `queue services.notify.*`) execute server-side since backend stage 2, where the sink is the process console — nothing reaches this log, and no workbench surface lists notifications. It stays wired so the manifest validates and the DSL keeps type-checking. The Runtime app has its **own** copy of `NotificationLog` + `notify` behind its shell bell, which *is* read; the two were one file while the workbench lived inside that package and split at the extraction because they are different things — a dormant stub here, a live shell feature there. The unified-log design (pipeline-as-log, see the Runtime SPEC) replaces both with a server-side log; neither is worth sharing until then. The `fluxus:sdm:notifications` storage key is unchanged from the pre-extraction file on purpose — renaming it is a storage change, not a package move.

**Messages** (EMAIL_SERVICE Part 3, built 2026-12-24). The record view shows a **Messages** list above its activity history (`components/MessagesList.tsx`): the messages sent about the record — emails and text messages (SMS_SERVICE, 2026-12-24) — newest first, with when, **sent by** (the activity), kind, to, subject (a text message: the start of its body) and status, a problem status (failed, bounced, complained) in red. Clicking one opens it in a dialog: sent by (the activity and when it ran), kind, to, reply-to, subject, status and attempts, why it failed or bounced, when written and sent, its attachments (as a file field shows them) and its body. No messages: nothing shown. Read through `fetchMessages` (`messages.forRecord`, operation admins only), not the snapshot, and read again whenever the snapshot refreshes, since a status changes after the activity is saved; a read that fails shows nothing. **The activity card** does not list `system_messages` as raw ids: an entry holding some shows "✉ N messages", opening those messages, each with its status, in a dialog. **Sent by** is looked up from the record's own activity history by the entry id the message holds (`sentByHistory`) — no extra read; "—" when that entry is not in it. Added 2026-12-24 at the user's ask: the list and dialog otherwise could not say which activity sent a message. `ValueCell` (file/photo values as chips/thumbs) is shared by both, from page-runtime since 2027-01-01. **`openRecordId`** (a `Workbench` prop, EMAIL_SERVICE Part 4): a record for the workbench to open — fetched by id (`fetchRecord`, held until the workbench unmounts or is given another), then its type and it selected. The Console passes it once, at mount, from an operation's Messages list.

`validateModel` passes the registry, so the shipped config is checked strictly: unknown service modules/functions, wrong arity, and effect calls outside after hooks are startup errors.

## Next

1. Activity run/test console — a UI to invoke *any* activity type headlessly (pick activity → enter parameters → see gate/warnings/result/history), independent of the record view; becomes the natural home for GET activities when they land.
2. Toast/banner slot for after-hook `warn()`s (currently console-only; before-hook warnings already prompt Continue/Cancel).
3. Data-gaps worklist — records with waived (`can_waive`) attributes and their reasons, so known-missing values get chased.
4. A themed workbench (branding config, CONSOLE_RUNTIME_SPEC §10) — today it is light chrome inside the Console's dark shell.
