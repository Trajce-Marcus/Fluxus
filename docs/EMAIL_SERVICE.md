# Email service — spec

**Status: DRAFT 2026-12-24, rewritten the same day** after the first cold
review and the user's answers: emails now follow the attachments pattern, and
the person no longer waits for the send. Second cold review folded in (same
day); all names approved. **Part 1 BUILT 2026-12-24** (see *As built* at the
end). **Parts 3 and 4 BUILT 2026-12-24**; cold-tested together with Part 1
(the user agreed: one run in place of two), findings fixed (98ba0ac).
**Part 2 BUILT 2026-12-25** — first skipped (the user, 2026-12-24: the
reports are information nothing depends on), then built at the user's ask.
It reports nothing until an SNS subscription reaches a deployed server (a
local one has no public address); the dev topic and the configuration set's
event destination are set up. Cold-tested 2026-12-25: three low findings,
fixed. Direction: BLUEPRINT *Documents and email*. First user:
inspections Part 2 — Send Report Ready and Record Payment
(`solutions/inspections/docs/SPEC.md` *Emails*).

Wording: "the activity" is one doing of an activity, start to save; "activity
history entry" is the saved line it leaves on its record.

## What this adds, in one paragraph

`services.notify.email` sends real email through Amazon SES in Sydney.
**Emails work the way files do.** The call writes a row in a new table,
`messages` (shared with text messages later — SMS_SERVICE), as `pending`; the platform adds the row's id to the activity's
history entry; saving that entry turns the row `ready`. Once the activity is
saved the person gets their answer at once, and the email is sent in the
background. The row then records the outcome — sent or failed, how many
attempts — and later delivered, bounced or complained, as SES reports it. An
activity that fails is not saved, and its emails are never sent. An email can
attach files saved on a record. Emails show on the record they were sent
about, and an operation's emails, problems first, show to its operation
admins in the Console. Follow-up of a failure stays human.

## Rulings this spec rests on

The user's, 2026-12-24:

- **Amazon SES, Sydney region** — Sydney is required; of Postmark, Resend,
  Mailgun and SES, only SES offers it self-serve.
- **A record of every email and its outcome, in its own table, `emails`** —
  not an activity: the outcome arrives after the activity is saved, and
  activity history is never edited.
- **One table for every kind of message** (the user, later the same day, with
  the SMS spec): `emails` became **`messages`**, with a `channel` column
  (`email`, later `sms`) — a later kind is a new value, never a new table.
  Folded into Part 1 before anything was sent (SMS_SERVICE Part 1).
- **Emails parallel attachments**: a row of its own whose id the activity
  history entry holds; `pending` until the entry holding the id is saved.
  An email is **not** itself an attachment — it has details of its own (to,
  status, attempts); the files it carries are attachments, listed by id.
- **The id is added to the activity history entry by the platform**, not by
  the script.
- **The person does not wait for the send** — sent in the background right
  after the activity is saved (`waitUntil` on Vercel). Systems the user knows
  say "an email will be sent" and move on; an email failing must never mean
  redoing an activity.
- **Three attempts** to hand an email to SES, the count recorded.
- **Bounces reported by SES update the row.**
- **Shown on the record, and in one list for operation admins**; the
  workbench route is operation admins only for now.
- **An email outlives its record** — a deleted record's emails are kept.
- **An app's own activity sends email the same way** a record type's does.
- **Retention is needed**; rows are kept until the retention tool exists.
- **No per-org domains for the MVP** — one Fluxus address, under the org's
  name; replies go where the hook says. Per-org domains stay later direction
  (BLUEPRINT).
- **For now: SES's sandbox with the user's Gmail** as sender and recipient.
- **One shared definition of the notify service**, not hand copies.
- **Names approved** (§8).
- **Answers to the second review**: one SES configuration set and report
  topic per environment; email keys checked at model save (rule 5); an app's
  own activity's email shown in the Console's Emails list only; `queued`
  renamed `ready`; making email impossible to queue recorded as a reversal
  (BLUEPRINT Reversals log). How an email fits a particular solution's
  activities is looked at after the service is built.
- **No new attribute or field types for this.** Using attribute types as
  field types is the user's idea to explore separately, not here.

## Facts checked

- **No model on dev calls `services.notify.email`** (sdm_activities,
  sdm_functions, pages, page_versions searched 2026-12-24; two activities call
  `notify.user`). Its arguments can change without converting anything.
- **Service calls are checked for exact argument count** at model save
  (`dsl/src/validator.ts:305`) — no optional arguments.
- **The notify service is copied by hand three times**, each with
  `email(to, subject, body)`: `server/src/services/notify.ts`,
  `workbench/src/services/notify.ts`, `runtime/src/services/notify.ts`. Model
  save checks against the server copy (`server/src/host.ts:736`). Shared
  services already live in the engine (`buildGeoModule`, `buildTimeModule`,
  `buildMathModule` — `engine/src/index.ts:18-20`).
- **A service function is handed its arguments only** (`dsl/src/host.ts:235`).
  The activity's history entry id is made at the start of the activity
  (`engine/src/engine.ts:622`) and carried in `ScriptContext.entryId`, but
  `buildEvalHost` does not pass it on (`engine/src/bridge.ts:677-722`). The
  script context is built before a create activity's record exists
  (`engine.ts:639` vs `678`); the record exists when the after hook starts
  (`742`).
- **System values on an activity history entry** use reserved keys:
  `system_log` (`engine/src/engine.ts:452, 770`).
- **`queue`d calls start after commit and are not waited for**
  (`dsl/src/evaluator.ts:420`, `server/src/databaseStore.ts:188`). `commit()`
  calls each waiting function with no guard (`databaseStore.ts:186-190`);
  today's are safe only because the evaluator wraps them
  (`evaluator.ts:420-432`).
- **Nothing carries a per-request value to the services**: `vercel.ts` calls
  `app.fetch(request)` on an app built once (`vercel.ts:34-45`); `AppContext`
  (`trpc.ts:41-71`) has no `waitUntil`.
- **The validator learns only `params`, `kind` and `neverQueued` from a
  service** (`validator.ts:191`, which also turns `neverQueued` into `true`).
- **A hook may write any key onto its activity history entry**
  (`hookWritten`, `engine.ts:758-769`) — a reserved key included.
- **The workbench cannot open an app's record** (`records.get` refuses it,
  `router.ts:1207`).
- **`neverQueued`** refuses `queue` at save (`dsl/src/validator.ts:311-313`)
  and at run (`dsl/src/evaluator.ts:535-539`), with one fixed message.
  `validator.ts:314-318` warns on every unqueued effect in an after hook
  ("prefer 'queue …'"), including `pdf.render` and `files.save`, which cannot
  be queued.
- **Attachments are written on their own connection** only because their
  bytes reach storage, which cannot roll back
  (`server/src/services/files.ts:12-17`). An email reaches nothing outside
  until it is sent.
- **The server can read a file from storage** (`BlobStore.read`,
  `server/src/services/blob.ts:50`).
- **Fluxus owns no domain**: the server is `fluxus-server.vercel.app`
  (DEPLOYMENT.md). Vercel is the host; `src/lambda.ts` is kept as a deferred
  exit, not deployed (DEPLOYMENT.md, 2026-07-16).

## Part 1 — The call, the row, the send

### 1.1 The call

```
services.notify.email({
  to: job.customer_email,
  subject: 'Payment received — ' + job.address,
  body: '…',
  replyTo: firm.contact_email,
  attachments: [job.report]
})
```

**One argument, a map** — arguments are counted exactly and an email has
optional parts.

| Key | Required | Is |
| --- | --- | --- |
| `to` | yes | one address, as text |
| `subject` | yes | text |
| `body` | yes | plain text |
| `replyTo` | no | one address; where the customer's reply goes |
| `attachments` | no | a list of files saved on a record — the values file and photo fields and attributes hold. A multi-file value inside the list is taken as its files. |

The function's one parameter is named `email` (it shows in the argument-count
message: `email(email) takes 1 argument`).

**The keys are checked at model save** (BLUEPRINT rule 5): a service function
may declare the keys its map argument takes — **`mapKeys`**, `{ required,
optional }` — and the validator checks a literal map against it: an unknown
key (`subjet`) or a missing required one is refused at save. A map built some
other way (a variable) is checked when the activity runs.

**In an after hook, without `queue`.** It answers nothing the script needs;
the call writes the row, and the send waits for the save by itself. `queue`
on it is refused (1.6). Before hooks, expressions and pages refuse it, as any
effect today.

**Mistakes in the script fail the hook; problems with the email go on the
row.** Failing the hook fails the activity (all or nothing).

- Fails the hook (where save could not catch it): not a map; an unknown
  key; `subject` or `body` missing or not text; `attachments` not a list; an attachment that is not a file value,
  has no row, or belongs to another operation; more than the limits (1.7).
- Goes on the row: `to` blank — written as `failed`, "No address to send to",
  and never sent; SES refusing the address or the message (1.4).

### 1.2 The `messages` table

*Renamed for the shared table, the user 2026-12-24, see SMS_SERVICE.md* —
designed as `emails`; `channel` added, `subject` made optional, SES's id
column named `provider_message_id`, the entry key named `system_messages`,
the handle's `addMessage`, the Part 3–4 routes and lists renamed. No change
to how email works.

One row per email (`channel` `email`), **written inside the activity's transaction** — unlike an
attachment, nothing has left the platform yet, so an activity that fails
takes its emails with it and leaves nothing to clean up.

| Column | Holds |
| --- | --- |
| `id` (uuid) | what the activity history entry holds |
| `channel` (text) | `email` (later `sms`) |
| `operation_id` (text) | the activity's operation |
| `record_id` (text) | the record the activity is on (an app's own activity: the app's record — see Part 4) |
| `entry_id` (uuid) | the activity history entry that holds the id |
| `to_address`, `reply_to` | as given |
| `subject`, `body` | as given (`subject` optional in the table — a text message has none; an email always has one) |
| `attachment_ids` | jsonb list of attachment ids, in order |
| `status` | below |
| `attempts` | how many times it was handed to the provider (0 until tried) |
| `error` | why it failed, bounced or was complained about — or null |
| `provider_message_id` | SES's id once accepted; how its later reports find the row |
| `created_at` | when the activity wrote it |
| `sent_at` | when SES accepted it |
| `outcome_at` | when the last report from SES arrived |

Indexes (`messages_*`): `(operation_id, created_at)`, `(record_id)`, `(provider_message_id)`.
Migrations `0029` (creates `emails`, as first built — already applied to Neon dev) and `0030` (renames it `messages`: `channel`, optional `subject`, `provider_message_id`, the indexes). Drizzle runs a migration only when its journal date is newer than the last applied, so an applied migration is never edited or renamed — a change is a new one.

| Status | Means | Set by |
| --- | --- | --- |
| `pending` | written by the call; the activity not yet saved | the call |
| `ready` | the activity is saved; waiting to be sent | saving the entry |
| `sent` | SES accepted it | the send |
| `failed` | not sent: no address, SES refused it, or three attempts failed | the call or the send |
| `delivered` | the customer's mail server took it | SES report |
| `bounced` | the customer's mail server refused it | SES report |
| `complained` | the customer marked it as spam | SES report |

**`pending` is never seen saved** in practice — the entry and the flip are
written in the same transaction. It is kept so the sender's rule is one line:
**only `ready` rows are sent**, exactly as only `committed` files are kept.

### 1.3 The id on the activity history entry

- **The platform adds it**, under the reserved key **`system_messages`** — a
  list of email ids, in the order sent — beside `system_log`. **The platform
  always sets it**: a value a hook wrote under that key is removed, and the key
  is left off when the activity sent nothing.
- **The internal link**: a service function may declare `takesRun`; the
  evaluator then passes, after the script's arguments, a handle for the
  activity in progress — `{ entryId, recordId, addMessage(id) }` — from a new
  `EvalHost` member that scripts cannot read (not the `context` root:
  `bridge.ts:425-428` keeps the entry id out of scripts). **The handle is made
  for the after hook**, when the record exists — a create activity has no
  record at its start. `notify.email` is its only holder. A started activity
  (`addActivity`) has its own entry and its own handle.
- **`takesRun` implies never queued** — the queued path (`evaluator.ts:546`)
  has no handle to pass; the validator refuses a function declaring
  `takesRun` without `neverQueued`.
- **Saving the entry** turns every id in `system_messages` from `pending` to
  `ready` (`failed` rows stay `failed`) — one more step in
  `appendHistoryEntry` (`server/src/databaseStore.ts:616-640`), beside the
  attachments' flip to `committed`, in the same transaction.

### 1.4 The send

**After the activity's transaction commits**, the store hands each `ready`
email of the activity to the sender, in order, **without the request waiting
for it**:

- **How the send reaches `waitUntil`**: per request, through the app.
  `vercel.ts` passes Hono an execution context —
  `app.fetch(request, env, { waitUntil })`, `waitUntil` from
  `@vercel/functions`; `app.ts` copies `c.executionCtx.waitUntil` into
  `AppContext`; the router hands it to `loadOperationHost` in its extras,
  beside the sender (a test injects both). The store's after-commit step hands
  the send's promise to it. **Without one** (local dev, tests) the send simply
  runs on; tests can wait for the outstanding sends. `lambda.ts` (not
  deployed) is left as it is — its sends may be cut short. Whether
  `@vercel/functions`' `waitUntil` works with `vercel.ts`'s Node handler is
  **checked first at build**; if not, the same seam takes Vercel's
  request-context equivalent.
- **The person's answer does not depend on the send.** `commit()` guards
  each after-commit function: a throw or a rejected promise is logged, never
  passed on, and the next one still runs. Anything that goes wrong in the
  send — SES, the database update, reading an attachment — is written to the
  row where possible and to the server log, never to the person.
- **SES v2 `SendEmail`**, region `ap-southeast-2`, with a configuration set
  so SES reports events (Part 2). `@aws-sdk/client-sesv2` — the same SDK
  family as the R2 client in use.
- **From**: `"<org name>" <FLUXUS_EMAIL_FROM>` — the org's name from `orgs`,
  encoded for non-ASCII characters and quotes.
- **Attachments**: each file's bytes read from storage at send time
  (`BlobStore.read`) — the stated exception to files reaching people as links
  (BLUEPRINT *Files*). **An attachment that is not `committed` at send time
  fails the email** ("<name> was not saved") — a file saved in the same
  activity is committed by then; one only on a field stays `pending`
  (FILES_AND_AUTOMATION_ENTRIES 3.5) and may be cleaned up. Simple content vs
  a raw MIME message (`nodemailer`'s `MailComposer`) is **checked at build**
  — fewer dependencies wins.
- **Three attempts**: the SDK's retry (`maxAttempts: 3`, standard mode)
  retries what can succeed on retry — throttling, network, server errors —
  not a refusal. `attempts` from `$metadata.attempts`; where an error carries
  none (raised before any request) counts as 0 — it never reached SES (checked at build, see *As built*).
- **Accepted** → `sent`, `sent_at`, `provider_message_id`. **Not** → `failed`,
  the error in `error`.
- **Stuck**: a row `ready` for more than 15 minutes means the server stopped
  before sending; Part 4 shows it as a problem.

**Not configured** (no `FLUXUS_SES_*` variables — local dev without them,
tests without a fake): the row turns `failed`, "Email is not configured", and
the email goes to the server log as today. Tests inject a sender (as
`pdfConverter` is injected).

### 1.5 One shared notify service

The three copies become **one definition in the engine**, beside geo, time
and math, with the same manifest everywhere — scripts stay portable across
hosts. **The engine owns the manifest and the shape check** (the keys, the
types, a file value in `attachments`); **each host owns what happens next**,
through a sink of two functions:

```
interface NotifySink {
  user(message: string): void;
  email(email: EmailRequest, activity: RunHandle): unknown;  // shape already checked
}
```

- **Server**: `email` checks each attachment's row (exists, this operation),
  writes the `messages` row (1.2) on the activity's connection, calls
  `activity.addMessage(id)`, and registers the send. `user` writes to the
  server log, as today.
- **Workbench and runtime** (in-memory, the Console's and the browser's):
  write both to the notification centre log, as today. The row checks need
  the database and are not made there; nothing is sent, no row written.
  `MemoryAdapter` has no commit step and needs none.

Today's `NotifySink` / `NotificationEvent` users move to it: `AppContext.sink`
(`trpc.ts:43`), `putModel(…, sink)` (`host.ts:736`),
`server/scripts/apps-step3.ts:36`, `check-model.ts:34`,
`check-query-filters.ts:46`, and the server tests that use a sink (headless,
query, perf, databaseStore — `headless.test.ts:249` checks it).
`notify.user` keeps its single `message` argument, unchanged.

### 1.6 `queue` and the warning

- **`neverQueued` may carry its own reason** — `true` or a message, kept as
  given when the validator builds its schema (`validator.ts:191` turns it into
  `true` today) — so the refusal fits: for `notify.email`, "services.notify.email is sent
  once the activity is saved, by itself — call it without queue". `pdf.render`
  and `files.save` keep today's message.
- **The "prefer 'queue …'" warning is not given for a function that cannot be
  queued** (`validator.ts:314-318`) — today it is noise on every correct
  `pdf.render`, `files.save`, and now `notify.email` call.
- **The before-hook refusals** — at save (`validator.ts:317`) and at run
  (`evaluator.ts:1158`), both mentioning `queue` — read "call it in the after
  hook" for a function that cannot be queued.

### 1.7 Limits

- **Attachments**: at most 10 per email, **25 MB together** — SES allows a
  40 MB message, and attachments grow by a third when encoded (SES limits from
  memory, **to confirm at build**).
- **Body**: plain text. HTML email — possibly from a document template — is
  later.
- **One address** in `to`; no cc.

## Part 2 — Reports from SES

SES reports through **Amazon SNS**: the configuration set sends Delivery,
Bounce and Complaint events to an SNS topic in Sydney, which posts each to
the server.

- **`POST /ses/events`** on the server, outside tRPC (an `app.post` in
  `createApp`, `server/src/app.ts`; Vercel routes every path to the function).
- **The SNS signature is checked** before anything is read; a failing message
  is refused (403). An established library behind one function, chosen at
  build.
- **Subscription confirmation** accepted only for the configured topic
  (`FLUXUS_SES_TOPIC_ARN`).
- **Events update the row by `provider_message_id`**: Delivery → `delivered`;
  Bounce → `bounced`, `error` = bounce type and the server's reason;
  Complaint → `complained`. `outcome_at` set.
- **Order**: `sent` → `delivered`, `bounced` or `complained`; `delivered` →
  `bounced` or `complained`; `bounced` and `complained` are final. A report
  that would go backwards is ignored.
- **One configuration set and SNS topic per environment** — dev reports to
  dev, prod to prod (§6) — so an id not found is never another environment's
  email.
- **A report for an id not found** answers 500, so SNS tries again later —
  it can arrive before the `sent` update is saved. SNS's retry schedule for
  HTTPS is **to confirm at build**.

SES suppresses bounced and complaining addresses on its own; a later send to
one comes back as a bounce, so the row shows it.

## Part 3 — Messages in the workbench

- **The record view gains a Messages list** beside activity history: newest
  first — when, kind, to, subject, status. Opening one shows the body, the reply-to,
  the attachments (as links, the way a file field shows) and, when it failed
  or bounced, why. No emails: nothing shown.
- **An activity history entry with `system_messages`** shows "N messages";
  clicking it opens those emails, each with its status (a `failed` one
  included). **Until Part 3 lands**, Part 1 keeps the workbench's activity
  card from listing `system_messages` as raw ids (`ActivityCard.tsx:28-29`
  lists keys it does not know).
- **Route `messages.forRecord(operationId, recordId)`** — operation admins only,
  as every workbench read without an app (`router.ts:139-143, 157-159`). Added
  to the list of calls that need no app (`router.ts:131-134`) and the server
  SPEC.

## Part 4 — An operation's messages (Console)

The Console's operation view gains a **Messages** section (with a kind column) for **operation
admins**: every email of the operation, newest first, with **problems shown
first** — `failed`, `bounced`, `complained`, and `ready` for more than 15
minutes. Each row: when, to, subject, status, and the record it was about (opening it
in the workbench), or "record deleted". **An email from an app's own
activity** shows the app's name, with no link — the workbench does not open an
app's record (`router.ts:1207`); it appears only here, not in Part 3.

- **Route `messages.list(operationId)`** — operation admins only; the newest 200.

## 5. Time and failure

- **The person waits only for the row write** — one insert inside the
  activity's transaction, plus the flip when the entry is saved.
- **The send runs after the answer**, inside the same function's time limit.
  Vercel's limit is **to confirm** against the worst case (three attempts with
  a report attached).
- **A failed send never undoes the activity**, and is never reported to the
  person who did it; the row shows it.

## 6. Setup (DEPLOYMENT.md gains these)

- SES in `ap-southeast-2`. **For now: the sandbox**, with the user's Gmail
  verified as sender and recipient; mail sent "from" Gmail through SES may land
  in spam — accepted for testing. **Before customers**: a domain of ours
  verified (DKIM, SPF, DMARC records) and **production access** requested.
- **Per environment** (dev, prod): a configuration set, and an SNS topic with
  an HTTPS subscription to that environment's server at `/ses/events` — prod
  `https://fluxus-server.vercel.app/ses/events`; dev at the dev server's
  fixed address, set at setup. Local dev has no public address and receives
  no reports — its rows stay `sent` (accepted).
- An IAM user allowed only `ses:SendEmail` (and `ses:SendRawEmail` if raw).
- Server variables: `FLUXUS_SES_ACCESS_KEY_ID`, `FLUXUS_SES_SECRET_ACCESS_KEY`,
  `FLUXUS_SES_REGION`, `FLUXUS_SES_CONFIGURATION_SET`, `FLUXUS_SES_TOPIC_ARN`,
  `FLUXUS_EMAIL_FROM`.
- Pricing: new SES use in Sydney starts on the Essentials plan; no free tier.

## 7. Changes by package, by part

| Part | dsl | engine | server | workbench / runtime / console | docs |
| --- | --- | --- | --- | --- | --- |
| 1 | `takesRun` + the hidden `EvalHost` member; `mapKeys` check; `neverQueued` reason; the warning and before-hook wording (validator and evaluator) | shared `buildNotifyModule` + shape check; the handle for the after hook; `system_messages` always set by the platform | migration `messages`; server sink; flip in `appendHistoryEntry`; SES sender; `waitUntil` through `vercel.ts` → `app.ts` → `AppContext` → host; guarded `commit()`; scripts and tests on the shared module | workbench and runtime use the shared module (their copies removed; `runtime/test/dsl-wiring.test.ts`); activity card skips `system_messages` | server, engine, dsl SPECs; DSL_SPEC (38, 231, 244); GRAMMAR (320); engine SPEC (88); server SPEC (195, 1443); DEPLOYMENT; inspections SPEC (*Emails*: 735-755, 958, 1006-1008, 1018, 1027) |
| 2 | — | — | `/ses/events`; signature check | — | server SPEC; DEPLOYMENT |
| 3 | — | — | `messages.forRecord` | workbench record view Messages list; entry "sent N emails" | workbench SPEC |
| 4 | — | — | `messages.list` | Console operation Messages section | console SPEC |

The migration takes the next free number when built (0029 unless another
lands first). Each part: build, tests, its SPECs in the same commit; the committed bundle
`server/api/index.mjs` rebuilt as usual. Cold review before Part 1; cold
tests after Part 2 and after Part 4. BLUEPRINT's built list and ROADMAP when
done.

## 8. Names

Approved by the user, 2026-12-24: the spec file name; the call's keys `to`,
`subject`, `body`, `replyTo`, `attachments`; the `emails` columns;
`takesRun`; `/ses/events`, `emails.forRecord`, `emails.list`; the environment
variables in §6.

Then: status `pending`; the reserved key `system_emails`; status **`ready`**
(renamed from `queued`, which sat beside the refused `queue` keyword).

Then: `mapKeys` (1.1); the parameter name `email`. None waiting.

Then, **renamed for the shared table, the user 2026-12-24, see
SMS_SERVICE.md**: table `messages`, column `channel` (`email`, `sms`),
`provider_message_id`, entry key `system_messages`, `addMessage`, routes
`messages.forRecord` and `messages.list`, lists titled "Messages". The names
above that these replace stand as history.

## 9. Decided while writing — check these

Claude's calls, not discussed:

- **The row is written inside the activity's transaction** (1.2), not on its
  own connection like an attachment — nothing has left the platform yet, so a
  failed activity simply leaves no row.
- **A blank `to` is written `failed` and never sent; other script mistakes
  fail the hook** (1.1) — so a missing customer address never stops a payment
  being recorded.
- **An attachment not `committed` at send time fails the email** (1.4).
- **Stuck = `ready` for more than 15 minutes** (1.4, Part 4).
- **`waitUntil` reaches the send through Hono's execution context and
  `AppContext`** (1.4), not by calling `@vercel/functions` inside the sender —
  explicit, and tests inject it like the sender.
- **Photos can be attached** as well as files (1.1).
- **Local dev receives no SES reports** (§6).
- **A report for an unknown id answers 500 so SNS retries** (Part 2).
- **Delivered is recorded** as well as bounced and complained (Part 2).
- **The sender's name is the org's name**, not passed by the hook (1.4).
- **The admin list: problems first, newest 200** (Part 4).
- **No resend button** — follow-up is human; a resend is a new activity.

## As built — Part 1 (2026-12-24)

What the build found or decided where this spec said "checked at build":

- **`waitUntil`**: `@vercel/functions` 3.12.2 (the newest release over two
  weeks old). Its `waitUntil` reads Vercel's per-request context, which the
  Node runtime sets too, and is a no-op elsewhere — so it works with
  `vercel.ts`'s Node handler. Passed as Hono's execution context, as planned.
- **Simple content, not raw MIME**: SES v2 simple content carries attachments
  (`Content.Simple.Attachments`), so no `nodemailer`. The IAM user needs only
  `ses:SendEmail`.
- **Attempts**: the SDK's retry sets `$metadata.attempts` on every request
  error, network failures included. An error raised before any request (bad
  configuration) carries none and is counted as **0, not 3** — it never
  reached SES.
- **Keys compare without case.** The parser lowers identifiers, so a script's
  `replyTo:` arrives as `replyto`; `mapKeys` checks (save and run) and the
  engine's reading of the map ignore case, as the language does everywhere.
- **`mapKeys` applies to the first argument.**
- **The server's caller-supplied sink is the `user` half only**
  (`UserMessageSink`, `ctx.sink`, `putModel(…, sink)`); the `email` half is
  always the server's own, built per request in `loadOperationHost`.
- **A blank address** is written `failed` with the hook going on; **a call
  with no activity in progress** (no handle) fails the hook on the server.
- **Still to confirm**: SES's message size limit (the 25 MB attachments cap
  rests on 40 MB from memory) and Vercel's function time limit against the
  worst case (§5). No live send has been made yet.
- Bundle `api/index.mjs` grew from 2.1 MB to 3.3 MB (the SES client).
- **The shared table is migration 0030, not a rewritten 0029**: 0029 had already been applied to Neon dev (empty), and Drizzle skips a migration whose journal date is not newer than the last applied — it does not compare names (the user chose 0030, 2026-12-24). On Postgres 18 (Neon) the table's NOT NULL constraints keep their `emails_*_not_null` names; PGlite has none to rename.

## As built — Part 3 (2026-12-24)

- **Route `messages.forRecord`** answers `MessageRow`s (server, re-exported by
  the client, `fetchMessages`); attachments come with their details.
- **The workbench's Messages list sits above Activity History**, the problem
  statuses in red; a text message (later) shows the start of its body where an
  email shows its subject.
- **The list is read from the server, not the snapshot**, and read again on
  every snapshot refresh — so the status right after an activity may still be
  `ready`; it is current the next time the record view refreshes.
- **"Sent by"** — the activity that sent it, from the record's own history by
  the message's entry id — in the list and the dialog (the user, 2026-12-24,
  after seeing the list: nothing said what had sent a message).
- **Order within one activity** (cold test, 2026-12-24): a message's
  `created_at` is the clock when it was written (`clock_timestamp()`), not the
  transaction's start, and its id is a UUIDv7 made by the server; both lists
  sort by `created_at`, then id — so the messages of one activity show in the
  order sent even where the clock does not tell them apart (PGlite's has
  milliseconds only).
- **The entry shows "✉ N messages"** (the SMS spec's wording, not "N
  email(s)"), opening those messages in a dialog.

## As built — Part 4 (2026-12-24)

- **A Messages tab** on the Console's operation view, between Apps and Menu —
  not a section on the Overview — with a problem count, **Refresh**, and a
  "Sent by" column as in the workbench.
- **"Open" goes through the shell**: the Console opens the message's solution
  with its operation, goes to the workbench, and hands it the record id once
  (`openRecordId`); the workbench fetches the record and selects it.
- **A `ready` row past 15 minutes reads "not sent (stuck)".**
- **Attachments show by name only** in the Console's dialog; links stay the
  workbench's (the Console's admin client has no upload service).
- **Every problem is listed even past 200**: the 200 are taken after sorting
  problems first.

## As built — Part 2 (2026-12-25)

- **The signature check is AWS's own library**, `sns-validator` 0.3.6
  (github.com/aws/aws-js-sns-message-validator, no dependencies): the signing
  certificate must come from an SNS host (`sns.<region>.amazonaws.com`), and
  the message must verify against it, signature version 1 or 2. Types are
  declared locally (`server/src/types/sns-validator.d.ts`).
- **One receiver for any SNS topic** (`services/sns.ts`,
  `receiveSnsMessage(body, topicArn)`): signature, then topic, then kind —
  a subscription confirmation for the configured topic is confirmed by
  fetching its `SubscribeURL`, an unsubscribe confirmation acknowledged, a
  notification's `Message` parsed. SMS reports (SMS_SERVICE Part 3) will
  reuse it.
- **The SES part** is `applySesEvent` in `services/email.ts`, the one file
  naming SES. It reads `eventType` (configuration-set events) or
  `notificationType` (identity notifications). A bounce's `error` is
  `<type>/<subtype>: <diagnostic code>` (the action or status when there is
  no code); a complaint's `Complaint: <feedback type>`. Only an email row
  (`channel` `email`) is matched.
- **Answers**: a bad signature or another topic 403 — nothing else; no
  topic configured (`FLUXUS_SES_TOPIC_ARN` unset) 503; a Delivery, Bounce or
  Complaint for an email not found 500 (SNS retries); a subscription
  confirmation whose `SubscribeURL` cannot be fetched 500 (SNS retries the
  confirmation); a report that would go backwards, an event type not
  recorded (email known or not), or a genuine notification whose `Message`
  is not JSON, 200 and nothing changed. A `failed` row is never moved.
- **Tests inject** the signature check and the confirmation
  (`createApp({ sesEvents: { topicArn, verify, confirm } })`); the real check
  is tested refusing a certificate off an SNS host, which needs no network.
- **Still to confirm**: SNS's retry schedule for HTTPS endpoints (from
  memory: three retries about 20 seconds apart by default, which a report
  racing its `sent` update easily survives). No live report has been
  received: that needs a deployed server subscribed to the topic.

## Not in this spec

- **Per-org sending domains** — later (BLUEPRINT).
- **HTML email and email templates.**
- **Retention of `messages` rows** — with the retention tool; the rows hold
  customer details and are not to be kept forever. That tool is designed per
  record type and archives; a table outside records needs a place in it.
- **Retrying later** (minutes or hours) — needs a scheduled sender. SES keeps
  retrying delivery itself once it has accepted an email.
- **In-app notifications** (`notify.user`) — unchanged.
- **Emails in the runtime** (a page component) — later, if wanted.
- **Inbound email** — replies go to the firm's own address.
- **Using attribute types as field types** — the user's idea, its own topic.
