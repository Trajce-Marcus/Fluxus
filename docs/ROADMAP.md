# Fluxus — Roadmap

What has been built, in order, and what comes next. What each thing *is* lives
in [BLUEPRINT.md](BLUEPRINT.md); how it was built lives in each package's
`docs/phases/` and in the finished specs in [archive/](archive/).

*Reset 2026-12-24. The July 2026 status table and phase diagram it replaced are
in git history.*

## Next

1. **Inspections Part 2** — the report: Finalise Report makes the PDF, keeps it
   on the job, and emails it ([inspections SPEC](../solutions/inspections/docs/SPEC.md)).
2. **Stop loading the whole model on every request** — committed, due straight
   after inspections Part 2 (BLUEPRINT *Loading the whole model*).
3. **The AI assistant, workflows first** — reviewing, chat, and proposing changes for a person
   to approve are built (2026-12-31); next is trying it in the Console, then a cold test:
   [AI_ASSISTANT](AI_ASSISTANT.md) (BLUEPRINT *Building by AI assistance*). It does not wait for test operations (the user, 2026-12-30).

## Agreed, not scheduled

- Read conditions — [RECORD_READ_CONDITIONS](RECORD_READ_CONDITIONS.md),
  GETs filtered at the source since 2026-12-27.
- Public access — [PUBLIC_ACCESS](PUBLIC_ACCESS.md): built (2026-12-28/29).
- Signing in with a code, and accounts made by the platform —
  [CODE_SIGN_IN](CODE_SIGN_IN.md): built 2026-12-29, a real code sign-in works;
  sign-up is off at Neon on dev, not yet on production. Cold-tested 2026-12-30.
  Before it goes live: sign-in with a one-time code and proof of email on password accounts (§4 C), rate limits (§4 D), and
  Amazon SES production access with a domain of ours (DEPLOYMENT *Amazon SES*)
  — until then codes and links reach only addresses verified in SES.
- **A custom field marked `indexed` gets a database index** (the user,
  2026-12-27). Today the flag is declared (`engine/src/types.ts:36`) and does
  nothing: `records` is indexed only by operation and type, so every filter on
  a field — query filters and read conditions alike — reads every record of
  that type in the operation. Fine at thousands, slow at hundreds of thousands.
  The index alone is not enough: the SQL written for a filter wraps each comparison
  (`COALESCE`) and sends field names as parameters, and neither can use one, so
  `recordQuery.ts` changes with it. Finding a record by its `id` was the same and
  was fixed 2027-01-02.
- **Fetching related records together** — [RELATED_RECORDS](RELATED_RECORDS.md): spec
  written 2027-01-02, not built. A list showing names from other records sends one
  statement for each of them; it would send one for each kind.
- Activity history on a page — [ACTIVITY_HISTORY](ACTIVITY_HISTORY.md): built and cold-tested
  2027-01-01, first used on the inspections Job page. Hiding single attributes is
  for later, if it is needed.
- Workflow viewer — [WORKFLOW_VIEWER](WORKFLOW_VIEWER.md), built 2026-12-29,
  cold-tested 2026-12-30.
- **Testing and deploying a solution** — [TEST_AND_DEPLOY](TEST_AND_DEPLOY.md),
  guiding design agreed 2026-12-30. Next: try the three-way comparison, then two
  specs, the test operation first. The workflow testing view follows, with its own
  spec.
- Operation time zone — [OPERATION_TIME_ZONE](OPERATION_TIME_ZONE.md): built
  and cold-tested 2026-12-31. Changing it waits for operation settings
  (BLUEPRINT *Operation settings*).
- A non-local dev deployment — among other things so SES's reports
  ([EMAIL_SERVICE](EMAIL_SERVICE.md) Part 2, built) have a server to reach;
  and a page component that opens a file saved on a record (BLUEPRINT
  *Documents and email*).
- Text messages — [SMS_SERVICE](SMS_SERVICE.md), after email.
- Cleanup of `pending` attachments (BLUEPRINT *Files*).
- Page header status label and the standard starting layout (BLUEPRINT *The
  page header*).
- Performance budgets and publish checks (BLUEPRINT *Performance logging*).
- Save for later — [SAVE_FOR_LATER](SAVE_FOR_LATER.md), on hold.
- Prod: unused since the 2026-12-23 merge to main; clear it and redeploy the
  hosts when it is needed (DEPLOYMENT.md).

## Waiting on something

Reporting (parked by the user), data retention, releases and pinning, modules,
connectors and machine credentials, components over their own backend, the
Catalogue and the commercial layer, building by AI assistance. Each is in the
blueprint with what it waits for.

**Configuration change management** (raised by the user, 2026-12-28; not yet
discussed): a review-then-deploy process for configuration changes — what
applies to orgs, people and operations (adding or removing roles, grants, how
things are set up) — as code changes have for the platform. Releases and
pinning (blueprint *Versioning and upgrades*) cover a solution's model and
pages, not these settings.

**Rename `rt_sys_apps` / `wf_sys_apps` → `sys_rt_apps` / `sys_wf_apps`**
(the user, 2026-12-28, after the `sys_` first rule): 9 code files, a migration
for stored app records, and a check that no model on dev names them in a
script. After public access.

## Known defects

- **Roles are saved under the `default` org whatever the operation's**
  (found 2026-12-29). `userRoles.put` (`routers/users.ts`) passes no org:
  harmless while the lookup ignores it, but `expireUser` then misses them. The
  rest of this defect is fixed: entering an operation looks in its own org, and a
  first sign-in is written in every org that has the email (2027-01-01).
- **Uploads that never happen fill the storage limit** (found 2026-12-28,
  not fixed). Asking for upload permission records an attachment row with the
  size the browser declares (`insertPendingAttachment`), before any upload;
  the platform-wide 8 GB limit sums every row's size (`usedStorageBytes`,
  `host.ts:250`; checked at `router.ts:1085`, `services/files.ts:103`), and
  nothing removes rows whose upload never came. ~410 permissions declaring
  20 MB and never used refuse uploads for every org ("storage limit
  reached") until cleared by hand. Reachable by any signed-in user today; by
  anyone once public forms exist (PUBLIC_ACCESS §8).

- **A file can be swapped after its size is checked** (found 2026-12-28, not
  fixed; from reading the code, not tried on R2). An upload address works for
  5 minutes (`services/blob.ts`), so a visitor can upload again over a file
  already checked and attached (`checkVisitorFiles`), at any size; a photo's
  thumbnail is never size-checked. It costs storage, not anyone's data.

## Built, in order

| When | What | Record |
|---|---|---|
| 2026-07 | DSL Phases 1–3: expressions, queries, hooks, the services registry | `packages/dsl/docs/phases/` |
| 2026-07 | The activity engine extracted into `@fluxus/engine`; page wiring in FluxScript; `validatePage` | `packages/engine/docs/phases/EXTRACTION_Build_Summary.md` |
| 2026-07-12 – 16 | Backend: activities as the API (`@fluxus/server`), `@fluxus/client`, pages on the server | `packages/server/docs/phases/PHASE4_*` |
| 2026-07-17 | Prod on Vercel + Neon | [DEPLOYMENT.md](DEPLOYMENT.md) |
| 2026-07-18 | Composite attributes; file, photo and scalar attribute types | `packages/engine/docs/phases/COMPOSITE_ATTRIBUTES_Build_Summary.md`, [archive](archive/ATTRIBUTE_TYPES_FILES_SCALARS.md) |
| 2026-07-19 | `@fluxus/page-runtime` extracted | `packages/page-runtime/docs/phases/` |
| 2026-07-19 – 20 | Sign-in and RBAC stage 1 | [archive](archive/RBAC_COMPACT.md) |
| 2026-07 – 31 | Console and Runtime apps, M1–M17 | [archive](archive/CONSOLE_RUNTIME_SPEC.md) |
| 2026-08-01 | Restructure into apps, libraries and core | ARCHITECTURE |
| 2026-08-02 – 04 | Users model and the Console Users UI | `packages/server/docs/phases/USERS_MODEL_Build_Summary.md`, `packages/console/docs/phases/` |
| 2026-08-03 | Platform plane — `@fluxus/platform` | `packages/platform/docs/phases/` |
| 2026-08-08 – 09 | The model stored as tables; the client's model trimmed by role | `packages/server/docs/phases/CLIENT_TRIM_Build_Summary.md` |
| 2026-08-09 – 16 | GET activities, pages naming GETs, page records, one capture form | [archive](archive/DATA_THROUGH_ACTIVITIES.md) |
| 2026-09-18 – 26 | Platform-issued record ids; `delete()`; a blank is null | BLUEPRINT |
| 2026-09-22 | Querying the model (`model.*`) and the Console's DSL Editor | [archive](archive/QUERYING_THE_MODEL.md) |
| 2026-09-25 | The server reads only what a request needs; record queries as SQL | [archive](archive/SERVER_DATA_LOADING.md) |
| 2026-09-25 | Performance logging MVP | [archive](archive/PERFORMANCE_LOGGING.md) |
| 2026-10-10 | The activity pool (apps Part 1) | `packages/server/docs/phases/ACTIVITY_POOL_Build_Summary.md` |
| 2026-10-11 – 12 | No role, no access; actions offered by the server; "Record access denied" | [archive](archive/ACTIONS_OFFERED_BY_SERVER.md) |
| 2026-10-18 | Apps Part 2: apps list, app menu, every call checked, `services.app.open` | [archive](archive/APPS_AND_INSTANCES.md) |
| 2026-11-03 | Apps Part 3 (example definitions, expiring apps, default roles); "config" → "model" | [archive](archive/APPS_AND_INSTANCES.md) |
| 2026-11-09 | The Console fetches only what each screen shows | [archive](archive/CONSOLE_RECORD_FETCHING.md) |
| 2026-12-14 – 16 | PDF service: templates in the model, `services.pdf.render`, photo sizes | [archive](archive/PDF_SERVICE.md) |
| 2026-12-21 – 23 | Entry ids, `attachments`, files held by id, all-or-nothing runs, `addActivity`, `services.files.save` | [archive](archive/FILES_AND_AUTOMATION_ENTRIES.md) |
| 2026-12-28 | Pages get only what a GET returns: the page's record GET, activity values, no whole record through an app | [PAGE_RECORD_DATA](PAGE_RECORD_DATA.md) |
