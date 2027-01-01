# Public access — build spec

Direction agreed with the user 2026-12-26 to 2026-12-28; rewritten as the
build spec 2026-12-28 and folded after its cold review the same day.
**All parts built: 1, 5, 2 and 3 on 2026-12-28, 4 and 6 on 2026-12-29.** Reversals are in BLUEPRINT's Reversals log; earlier drafts in git
history (996366f, 4b8a009, 25ff7b3).

**Still to check before going live** (not before building): §4 C and D.

## 1. What this builds

The inspections pitch has customers enquire through a web page with no
account; today nothing in Fluxus is reachable without signing in
(`server/src/auth.ts`: with sign-in configured every call needs a valid
session). This adds:

- A built-in role, **Public user**. An app whose only role is Public user is a
  **public app**; the **Runtime** opens it without sign-in.
- Everyone on a public app is a **visitor** — signed in or not.
- A visitor confirms their email with a **one-time code**, which starts a
  **2-hour session** for that browser tab.
- The record a visitor's create activity made gets a **magic link**: emailed
  automatically, it opens **the same page** about that record, after a fresh
  code.
- A hook may turn a visitor into a user, with the roles it names.

Public access is for lightweight, one-off cases. Each enquiry stands alone —
its own record, its own link, nothing tying a visitor's enquiries together.
Anything more and the person becomes a user (the user, 2026-12-28).

## 2. The rules (the user's unless marked)

**Public user**
- Built in: exists in every solution undeclared; a solution may not declare a
  role with its id. On an app it must be the only role.
- **Never on a record type's read list** — the server refuses it. A visitor
  gets a record only two ways: the one record a magic link points to, or a GET
  marked **Reads all records** (`reads_all_records: true`,
  RECORD_READ_CONDITIONS §4a).
- Never granted to a person. A page may carry it as its default role.
- **Public apps never appear in a signed-in user's menu** (2026-12-28).

**One page** (2026-12-28)
- A public app's page opened from its public address, with no record, shows
  what needs no record — e.g. the enquiry form, or a price list.
- Opened from a magic link it is **the same page, about the visitor's
  record** — e.g. their enquiry, its quote, Accept Quote, becoming a user.
  What shows in each case is the author's: with no record, `context.record`
  is null (public apps only; elsewhere such a page is still an error).
- No second page, no setting naming one.

**Visitors**
- On a public app, signed in or not makes no difference: the caller's own
  roles are never used, only Public user.
- A visitor's calls are **refused unless listed** (§7.2) — in code, never a
  list of forbidden calls kept up to date.
- Roles are never looked up by a visitor's email; a visitor never falls back to
  the demo user; the sign-in setting stays "configured" (with it off every
  check falls open: `gates.ts:21-24`, `apps.ts:223`, `projection.ts:46`).
- **`context.user`**: before the code — `id` `visitor`, no email, roles Public
  user only. After the code — `id` and `email` both the confirmed email,
  `name` empty, roles Public user only. Activity history author and a file's
  `added_by` are that email.

**The code and the session** (2026-12-28)
- A one-time code lasts **10 minutes**; unused, it lapses and the visitor asks
  for another. 5 wrong tries clear it.
- A right code is used up at once and starts a **2-hour session** for that
  tab. Within it no more codes: uploading files, sending the form, sending it
  again after "please confirm these warnings" or a failed hook, coming back to
  the page. When the session ends, a fresh code.
- **Forms:** the author adds an attribute named **`access_email`**; the code
  goes there. A create activity on a public app needs it — checked when the
  app is saved and when its page is published, and again when it runs.
  Activities about a record need none (they run only from a magic link), nor
  do GETs or pages that only read.
- Sending a code saves nothing; the browser keeps the form and the picked
  files.
- If the email belongs to a **user of this operation**, the email says the
  function is not available to existing users of the operation, only to the
  public — no code — and nothing more happens. The page always says a code was
  sent. Anyone else is an ordinary visitor.
- The code email holds only the code — never the visitor's text.

**The magic link**
- Made automatically when a visitor's create activity saves: on **the record
  that activity created** (not records its hooks create).
- It opens the app the visitor submitted through, about that record.
- Emailed by the platform in standard wording. Expires 30 days after last
  emailed or used, renewed each time. Each use asks for a fresh code to the
  row's email (or, if that email is now an operation user, says it is not
  available to existing users).
- **A page about a record needs a magic link.** Only the link's record can be
  reached (§7.3). Once the enquiry exists, the session belongs to it: creates
  are refused, so a second enquiry needs a new code — the form asks for one.
  A visitor may make as many enquiries as they like, each with its own link.
  Deleting the record
  deletes the row: the link dies.
- No menu, no navigation.

**Reading**
- A public page's GETs return nothing to a visitor unless marked Reads all
  records — or the GET is anchored on the session's record and is in that
  record's type's workflow. A GET marked
  Reads all records should return only the fields it needs; what it returns is
  the author's (authors are trusted).
- **Files:** after the code, the visitor can open every file on the page — a
  file opens by its storage key, which holds a random id no one can guess, so
  a visitor holds only the keys their page returned. The same rule as for
  signed-in users.
- **Reference fields are not read-checked, for anyone:** a reference on an
  activity's form may name any existing record of its type; an update form
  shows the referenced name whatever the caller may read.

**Files uploaded by a visitor**
- Picked files wait in the browser and upload after the code, in the session.
- Each file is checked against the maximum — 20 MB on the platform, or less
  where the field sets its own — and its **real size** is checked after upload;
  a file too big is refused.
- A visitor may attach only their own uploads, or files already on the
  session's record.

**Becoming a user**
- A hook calls a platform service that adds the person to this operation with
  **the roles it names, beside any they hold already** (2026-12-30; it was
  exactly the roles named) — any declared role but Public user; what to
  name is the hook author's. No guard; authors are trusted. A deliberate
  exception to the admin tiers (`gates.ts:1-15`).

**Email records**
- Code, not-available and magic link emails are saved in `messages` with the
  code / link blanked out.

**Abuse**
- Rate limits at the hosting layer (§4 D); CAPTCHA (Cloudflare Turnstile) on
  sending a code; hook-sent emails from a visitor activity are authoring;
  visitor GETs leave light activity history entries like everyone's.

## 3. Facts checked (2026-12-28)

- **Sign-in:** Neon Auth (Managed Better Auth). `createContext` verifies the
  bearer JWT before any procedure (`app.ts:73-98`); a missing or invalid token
  throws UNAUTHORIZED for the whole batch (`auth.ts:155-166`).
- **No user means the demo user:** `AppContext.user` absent ⇒ the demo stub
  (`trpc.ts:64-69`); `ctx.user ?? DEMO_USER` in `resolveUser` (`router.ts:109`)
  and elsewhere. Every operation call goes through `resolveUser` →
  `requireOpUser` (`router.ts:113`, `gates.ts:129-137`), which refuses anyone
  not in `op_users`. Op admins count as users of the operation
  (`users/op-users.ts:58-68`).
- **Calls with no check beyond the session:** `operations.list`,
  `operations.get`, `solutions.list`, `orgs.get`, `userRoles.roles`,
  `perf.record`, `perf.settings`, `me` without `operationId`. The client's
  connect calls the perf switches (`client/src/index.ts:923`).
- **Apps are records** of `rt_sys_apps`, ids UUIDv7 (`apps.ts:160-170`,
  `engine/src/memoryAdapter.ts:413`). `records`' key is `(operation_id, id)`,
  index `(operation_id, type_ref)` only (`db/schema.ts:465-475`).
- **App roles:** `putApp` refuses an undeclared role (`apps.ts:150-152`);
  `mayRunApp` needs one of the app's roles (`apps.ts:220-225`); `menuFor` drops
  items for apps the caller can't run (`apps.ts:332-337`, `384-389`). The
  Console's page default-roles picker drops undeclared ids
  (`console/.../page-builder/persistence.ts:144-148`).
- **An app's list** comes from its published page (`appListOf(app.pageId)`,
  `apps.ts:269`) and includes GETs (`router.ts:1655`).
- **Read lists:** `computeReadable` (`projection.ts:41-57`). The model a
  caller receives drops unreadable record types with their workflows and
  activities (`projection.ts:258-266`); `projectModel` already takes
  `appLists`. page-runtime finds activities through record types' workflows
  (`page-runtime/src/runtime.ts:124-137`).
- **GETs are not filtered.** RECORD_READ_CONDITIONS is not built;
  `reads_all_records` exists nowhere in code (PAGE_RECORD_DATA §5).
- **Anchors:** `activities.run` and `activities.query` refuse an anchor of a
  type the caller can't read (`router.ts:1433`, `router.ts:1676`). GET inputs
  are not read-checked.
- **Submitted references:** refused if the type is unreadable
  (`router.ts:1462-1464`, via `validateSubmission.ts:62-68,320`), and app
  records are refused there too.
- **A run:** `status: 'done' | 'needs-confirmation'`, `recordId`; no entry id
  (`engine/src/types.ts:422-438`). `needs-confirmation` rolls the run back
  (`router.ts:1485-1488`).
- **Uploads:** `files.presignUpload` checks size limits (`PLATFORM_MAX_BYTES`
  20 MB, the field's `max_size_mb`) and the storage fuse, records
  `added_by = user.id` (`router.ts:1028-1121`). The widget uploads when a file
  is picked (`page-runtime/src/capture/attributeWidgets.tsx:179-195`).
  `fillSubmittedFiles` throws on unknown ids (`files.ts:160-162`) and accepts
  any file of the operation. `attachments` has no record column
  (`db/schema.ts:507-526`). `files.presignGet` takes a storage key and checks
  only that it is this operation's (`router.ts:1122-1146`); keys hold a random
  UUID (`blob.ts:72-78`).
- **Messages:** `record_id`, `entry_id` NOT NULL (`db/schema.ts:542-543`);
  `messages.list` stringifies both (`router.ts:1322,1332`); `MessageRow`,
  `OperationMessageRow` and the Console's `OperationMessagesSection` assume
  them. `sendReadyMessage` sends the **stored** body
  (`services/messages.ts:134-151`).
- **Activity history entries** store `author` only, no roles
  (`engine/src/types.ts:456-471`); a signed-in user's author is their sign-in
  id (`auth.ts:172`).
- **Users:** `inviteUser`, `addOpUser`, `putUserRoles` (replaces) take `Db`
  (`users/pool.ts:50`, `users/op-users.ts:33`, `users/roles.ts:29-39`). A DSL
  effect without `neverQueued` draws "prefer queue"
  (`dsl/src/validator.ts:344-353`); model save's services list is
  `host.ts:805-812`.
- **Runtime:** boots to SignIn when sign-in is configured and there is no
  session (`runtime/src/main.tsx:15-21`); `?app=` with no `?operation=` means
  the default operation (`runtime/src/host.ts:113-118`); the address is
  `?operation=&app=&record=` (`RuntimeContext.tsx:34-46`). The capture form
  handles a run's outcome (`page-runtime/src/capture/AttributesForm.tsx:326`).

## 4. Settled, and to check

**A. GETs for visitors (settled 2026-12-28).** GET filtering by read
conditions is not built. This build adds only the `reads_all_records` mark;
for a visitor an unmarked GET is refused unless it is anchored on the
session's record and in that record's type's workflow. Signed-in users unchanged until RECORD_READ_CONDITIONS.

**B. The model a visitor receives (settled 2026-12-28).** Only what the public
app needs: its list's activities with their attributes, those workflows
trimmed to the list, the record types they run on with only the fields used,
the functions those reach, the GETs its forms call, and the page record's
type. No hooks, no access rules. The app's definition comes with the app. The page
comes without what the server works out (each slot's `serverProps`, 2027-01-01).
**The user extends this to every app** — a signed-in user's Runtime would
then load each app's model when it opens, not one model at sign-in. That is
its own short spec, after this build.

**C. Sign-in links** — *replaced 2026-12-29 by sign-in with an emailed one-time
code, which Neon Auth supports; [CODE_SIGN_IN](CODE_SIGN_IN.md), built the same day.* Was: whether Neon Auth offers emailed sign-in links. Not
checked. Affects Part 6 only: until then a visitor made a user signs in the
way users do today.

**D. Rate limits** — whether our Vercel plan's firewall covers per-path
limits. Not checked; before the first public app goes live.

## 5. The `public_access` table

One row per visitor access, from the moment a code is asked for.

| Column | Holds |
| --- | --- |
| `id` | uuid |
| `operation_id` | the operation |
| `app_id` | the public app the visitor came through |
| `email` | the visitor's email, lower-cased |
| `code_hash` | the current code's hash; empty once used or after 5 wrong tries |
| `code_expires_at` | 10 minutes after the code was sent |
| `code_tries` | wrong tries on the current code |
| `record_id` | the record; empty until the create saves |
| `key_hash` | the magic link key's hash; unique index |
| `key_expires_at` | 30 days after last emailed or used |
| `session_hash` | the session token's hash; unique index |
| `session_expires_at` | 2 hours after the code was confirmed |
| `created_at` | when the code was first asked for |

- Foreign key `(operation_id, record_id)` → `records`, on delete cascade.
- **Lifecycle:** (1) code sent — email, app, code; (2) right code — code
  cleared, session token; (3) the create saves — record id and key, in the
  run's transaction; (4) each use of the magic link — a fresh code, then a new
  session.
- **Using a code is one conditional UPDATE** (code matches, not expired, tries
  under 5 → clear it, set the session), so two sends of one code cannot both
  win.
- **One session per row:** confirming in a second tab ends the first tab's.
- **Hashes:** SHA-256. Key and session token: 32 random bytes, base64url. The
  code's hash includes the row id; the code never leaves the server.
- **Clean-up:** rows with no record whose code — or, once it is used, session —
  expired over a day ago are
  deleted when the next code row is made in that operation — no job.
- New migration (hand-written, auto-applied on connect).

## 6. Part 1 — Public user, public apps, the mark

1. **The role** (`sys_role_public`, §12) known to every solution: accepted by
   `putApp`, `pages.appDefaults`, the Console's app role picker and the page
   default-roles picker; refused as a solution's declared role id, in
   `putUserRoles` and every grant, and on a record type's `access.read` at
   model save.
2. **At app save** (`putApp`): an app carrying Public user carries no other
   role; every create activity on a public app's list has `access_email`.
   **At page publish**: the same check for each public app made from the page
   (the list comes from the page).
3. **`reads_all_records`** on a GET activity: saved with it, a checkbox in the
   Console's activity editor. No effect for signed-in users in this build.
4. **Finding an app by id alone:** a partial index on `records (id)` where
   `type_ref = 'rt_sys_apps'`.
5. **Menus:** unchanged — a signed-in user never holds Public user, so
   `menuFor` already leaves public apps out.

## 7. Part 2 — Visitor calls

### 7.1 Who is a visitor

- `AppContext` gains a **visitor** identity, separate from `user`: absent user
  no longer means the demo user once sign-in is configured.
- A call with **no `Authorization` header** passes `createContext` with no
  user; only the visitor calls (7.2) accept it — everything else answers
  UNAUTHORIZED as today.
- The Runtime never sends the sign-in token on a public app (7.4), so a
  signed-in user there is a visitor. A call that does carry a valid token and
  names a public app is still treated as a visitor's.
- Visitor calls skip `resolveUser` / `requireOpUser`. Their `context.user` is
  §2's, built by the server from the session — never from a token or an email
  lookup.
- The session token travels in a header (`x-fluxus-access`, §12).

### 7.2 The visitor calls (everything else refused)

| Call | Session needed? | For |
| --- | --- | --- |
| `publicAccess.open` (new) | no | open a public app by its id: operation, the trimmed model (§4 B), the app, its published page — replaces connect's calls |
| `publicAccess.sendCode` (new) | no | the form (validates, emails a code, makes the row) or a magic link key (a fresh code); CAPTCHA |
| `publicAccess.openPage` (new) | no | a code → the session token; with a key, also the page about the record |
| `activities.query` | GETs marked Reads all records: no; GETs anchored on the record: yes | §4 A |
| `activities.run` | yes | through a public app |
| `activities.activityValues` | yes | the session's record |
| `page.activities` | no record: answers empty; a record: yes | |
| `page.activityHistory` (2027-01-01, [ACTIVITY_HISTORY](ACTIVITY_HISTORY.md)) | yes | the session's record, and only the activities the page's expression answers; who did something is a name, never an email |
| `files.presignUpload` | yes | §8.4 |
| `files.presignGet` | no | a file of this operation by its key (§2) |

A procedure is visitor-callable only if marked so, in one place; unmarked
procedures refuse a visitor before any work. `perf.*` is not marked: the
visitor client does not call it.

### 7.3 A page about a record

The session's row gives the app and, once the enquiry exists, the record.

| Call | Rule |
| --- | --- |
| Any | names the row's app |
| Any call naming a record (run, GET anchor, `page.activities`, `activityValues`) | it is the row's record — which passes the anchor read check (`router.ts:1433`, `1676`) for that record only |
| A create activity | refused once the row has a record |
| An unmarked GET | also in the workflow of the record's type |
| `page.activities` on another record | answers empty, as for anyone who may not read it |
| Other GETs | marked Reads all records |

### 7.4 The client and the Runtime

- `FluxusClient.openPublic` (§12): `publicAccess.open`, no sign-in token, no
  perf switches; holds the session token once given and sends it on every
  call.
- Runtime boot: `?app=<id>` with no `?operation=` → `publicAccess.open` first;
  "not available" (not public, missing, expired — one answer) → the normal
  boot and sign-in. `?access=<key>` (§12) → `publicAccess.sendCode` with the
  key → the code screen → `publicAccess.openPage` → the app's page about the
  record. No menu in either case. The token is kept for the tab
  (`sessionStorage`); expired → the code screen again.

## 8. Part 3 — The code, the form, files, emails

### 8.1 Submitting a form

1. The visitor submits. The browser calls `publicAccess.sendCode` with the app,
   activity, attributes and CAPTCHA token. The server checks the CAPTCHA,
   validates the attributes, waived ones by their reason, **except file
   fields**, composite cells included (their files are not
   uploaded yet; the form checks a required one has a file picked), reads
   `access_email`, and either emails a code and makes a row, or — the email is
   an operation user — emails "not available" and makes none. It always
   answers a `publicAccessId` (§12): a made-up one when no row was made.
   Nothing runs, nothing is saved.
2. The page asks for the code — in a dialog of its own over the capture form,
   which holds the form and the files (`AttributesForm.tsx`; a line under the
   form's fields until 2026-12-29, too easy to miss). Back, or Escape, returns
   to the form; submitting again sends a new code. The dialog and the Turnstile
   widget are page-runtime's.
3. The visitor enters it: `publicAccess.openPage({ publicAccessId, code })`. A
   wrong code, an expired one or a made-up id all get the same answer; tries
   count on real rows, each before the code is compared. Right → the session
   token.
4. The browser uploads the files (8.4), then `activities.run` with the session.
   The server checks the submitted `access_email` equals the row's email — on
   any activity a visitor runs, not only the create, and in a composite too
   (blank is allowed except on the create) — and passes the row's email on in
   its place, so spaces and capitals typed are never saved. A form with another
   email than the
   session's asks for a new code.
   Warnings, a failed hook: the visitor sends again, in the session.
5. A create that saves: in the same transaction the row gains the record id
   and the key; after commit the magic link email goes (9.1). From then on the
   session is about that record.

### 8.2 The emails

- **Code email:** the code only, standard wording.
- **Not-available email:** standard wording, settled with the user at build.
- **Magic link email:** 9.1.
- None is sent by an activity: each is a `messages` row with status `ready`,
  `entry_id` empty, `record_id` empty (code, not-available) or the record
  (link), the code / link blanked in the stored body. The real body is passed
  to the send (§3: `sendReadyMessage` reads the stored one).
- Migration: `messages.record_id` and `messages.entry_id` nullable;
  `messages.list` / `forRecord`, `MessageRow`, `OperationMessageRow` and the
  Console's `OperationMessagesSection` handle empty ones.

### 8.3 A magic link

`publicAccess.sendCode({ key, captchaToken })`: the row by key hash — none
(the record was deleted) → NOT_FOUND, "This is no longer available"; the key
expired, or its app cannot be opened → no email; the row's email an operation user → not-available email; else a
fresh code in the row (tries reset), code email. The last three get the same
answer.
`publicAccess.openPage({ key, code })`: checks and uses the code — a right one
whose email has since become a user of the operation starts no session and
says so on the page, on a form's code too; renews
`key_expires_at`; answers the session token with the app, its page, the record
id and the trimmed model.

### 8.4 Files

- On a public app the upload widget keeps picked files and uploads them at
  submit, after the code (one that fails is retried without the rest) (`attributeWidgets.tsx:179-195` gains a deferred mode).
- `files.presignUpload` from a visitor: in a session; the size limits as
  today; `added_by` = the visitor's email.
- **Real size:** when a visitor's run attaches a file, the server reads the
  stored object's size; over the limit, or not the declared size → refused,
  and the object deleted.
- **Attaching:** from a visitor, a file id is accepted only if its `added_by`
  is that visitor's email, or it is already on the session's record (its
  current field values) — so an update form's prefilled files go back.
- **Only in a file attribute:** a file sent in any other attribute is refused,
  for everyone — it would be attached with none of these checks.
- The storage fuse defect is the platform's (ROADMAP *Known defects*).

### 8.5 CAPTCHA

Cloudflare Turnstile on `publicAccess.sendCode` (form and key): the server
verifies the token with Turnstile before anything else. Keys by env (§12).

## 9. Part 4 — The magic link

### 9.1 Making it

In the run's transaction, after a visitor's create activity saves — unless the
visitor is by then a user of the operation, whether this activity or an
administrator made them one: the link could only tell them to sign in — a
32-byte key; the row gains `record_id` (the run's `recordId`), `key_hash`,
`key_expires_at` (+30 days). After commit (`waitUntil`), the link email:
standard wording with `?access=<key>`, a `messages` row with the record id and
no entry id, the link blanked in the stored body.

The link starts with the Runtime's address, which the server is told by
`FLUXUS_RUNTIME_URL` (§13). Unset, a form is refused before its code is sent,
and a visitor's create before it runs. A failure sending the email after the
commit is logged, never answered: the record is saved.

### 9.2 The page

The app's ordinary page, opened about the row's record, through 7.3's rules.
Its forms and actions are the ordinary ones; the code screen before it is the
Runtime's.

- **The session ends while the page is open:** the code screen comes back over
  the page. If sending was refused, the page and its half-filled form stay; if
  reading was, the page is opened again.
- **A create form on this page** (a new enquiry) asks for its own code and runs
  in its own session; once saved, the page is back in the link's session. Left
  unfinished after its code, the page answers "Record access denied" until it
  is reloaded.

## 10. Part 5 — Reference fields not read-checked

For everyone: the type check on submitted references goes
(`router.ts:1462-1464`, `validateSubmission.ts:62-68,320`); existence and the
app-record refusal stay. `activities.activityValues` sends the referenced name
whatever the caller may read. RECORD_READ_CONDITIONS §4 and PAGE_RECORD_DATA
§4 lose their "direction, not built" notes.

## 11. Part 6 — Becoming a user

`services.users.add({ email, name, roleIds })` (§12), one map like
`notify.email`: `kind: 'effect'`, `neverQueued`, `takesRun`; server-only; added
to model save's services list. It runs `inviteUser`, `addOpUser` and
`putUserRoles` for this operation **in the run's transaction** (variants of
those functions taking the run's connection); the roles named, added to any
held already (2026-12-30), any declared role but Public user. The entry records it under `system_users`
(§12, after `system_messages`) as `{ <email>: [role ids] }`. The person's
`public_access` sessions end; a call in one then answers "You are now a user
of <operation> — please sign in and use your apps instead", and their links
answer "not available to existing users" from then on.
Sign-in: §4 C.

**For authors:** the email a visitor confirmed is `context.user.email`, and
any `access_email` they submit equals it. An email from any other attribute is
only what they typed.

## 12. Names

**All approved (the user, 2026-12-26 to 28):** Public user, `sys_role_public`,
`public_access` and its columns, `access_email`, `reads_all_records`, magic
link, sign-in link, `publicAccess.sendCode`, `publicAccess.openPage`, and:

| Name | What |
| --- | --- |
| `publicAccess.open` | open a public app by its id |
| `publicAccessId` | the row id `sendCode` answers |
| `captchaToken` | the Turnstile token `sendCode` takes |
| `FluxusClient.openPublic` | the client's visitor connect |
| `?access=<key>` | the magic link address |
| `x-fluxus-access` | the header carrying the session token |
| `services.users.add` | the becoming-a-user service |
| `system_users` | the entry key recording an added user |
| `FLUXUS_TURNSTILE_SECRET_KEY`, `VITE_FLUXUS_TURNSTILE_SITE_KEY` | CAPTCHA keys (the `FLUXUS_` convention) |

Platform-owned ids start with `sys_` (CLAUDE.md *Naming*, ruled 2026-12-28);
renaming `rt_sys_apps` / `wf_sys_apps` to match is a separate change, later.

## 13. Decided while writing

Approved by the user 2026-12-28: 5 wrong tries clear the code; unconfirmed
rows deleted a day after expiry, on the next code request; SHA-256 hashes;
`sendCode` answers a made-up id when no row was made; the submitted
`access_email` must equal the row's.

Made while building Part 2 (check these): the `public_access` table and the
session check landed with Part 2, so §7.3 is enforced before Part 3 writes
rows; `page.activities` never offers a visitor a CREATE on their record (the
ordinary path does); a call naming a record with no session answers "Your
session has ended — confirm your email again" (UNAUTHORIZED); with sign-in
off, a public app's visitor calls still go the visitor way.

Made while building Part 3 (check these): the "not available" email
(wording OK'd by the user: name the activity, not "form", and keep it short)
— subject "Please sign in instead", body "Your email address was just entered
in <activity name> of <operation>. As a user of <operation>, please sign in
and use your apps instead. If this was not you, ignore this email." (since
CODE_SIGN_IN §5 it also holds the operation's code sign-in address; from a
magic link, the app's name stands in for the activity's);
the code is 6 digits, its email "Your code is 123456. Enter it on the page to
confirm your email address. It works once, within 10 minutes. If you did not
ask for it, ignore this email.", stored with the code as `••••••`; the
session gains its record in Part 3 (the key and link email stay Part 4), so
the one-record rule holds from Part 3; `sendCode` and `openPage` with a key
(§8.3) are built in Part 3, tested with keys put in directly; the Console's
Messages shows a platform email as sent by "Fluxus", record "no record".

Made while building Part 4 (check these): **`FLUXUS_RUNTIME_URL`**, a new
setting on the server — nothing told it the Runtime's address, and the link
needs it (named after the Console's `VITE_FLUXUS_RUNTIME_URL`); the link email
— subject "Your link to <operation>", body "We have received what you sent in
<activity name>. Open it again at any time with this link: … Each time, we
will email you a code to confirm it is you. The link works until 30 days after
you last used it. If this was not you, ignore this email."; opening a link
sends the code as soon as the Turnstile check passes, with no button; the code
screen adds "If none arrives, this link may have expired", shown whether or
not it has; the two behaviours listed in §9.2.

Made while building Part 6 (check these): `name` may be left out, and a name
the organisation already holds for the person is kept; someone an
administrator has **suspended or expired** in the organisation is refused, so
the activity fails; a create whose visitor is by then a user — made one by it, or
by an administrator meanwhile — gets no magic link, which could only tell them
to sign in; adding someone already a user
replaces their roles in this operation with exactly those named; nothing is
emailed to the new user — the hook sends its own (`services.notify.email`).

After Part 4's cold test (the user OK'd fixing all six, 2026-12-29): a code
sent before its email became an operation user says "You are now a user of
<operation> — please sign in and use your apps instead"; a link whose record
was deleted says "This is no longer available", which needed `sendCode` to
answer an unknown key differently from an expired one; a link to an app that
cannot be opened sends no code; a failed Turnstile check offers another try;
the page under the code screen takes no keys or clicks; `FLUXUS_RUNTIME_URL`
must start with http:// or https://.

After the final review (the user, 2026-12-29: fix all, at the cause):
`access_email` is checked on every activity a visitor runs; a file is refused
in an attribute that takes none; a file already on the visitor's record goes
back with an update; a try is counted before the code is compared; a form with
another email than the session's asks for a new code; one address check
everywhere; codes and links stay out of the server's log; a database error is
never quoted to a caller (server SPEC, *Server failures are never quoted*).

Since (check these): `context.user.id` is `visitor` before the code; a second
tab's code ends the first tab's session; the link email has no entry id; a
visitor file's real size is checked when it is attached; `?app=` tries
`publicAccess.open` before sign-in.

## 14. Build order and tests

1. Part 1 → Part 5 → Part 2 → Part 3 → Part 4 → Part 6, one commit per step,
   each package's SPEC in the same commit. Part 5 comes before visitors so a
   public form with a reference field works from the start; in Part 2
   `activities.run` is not yet visitor-callable — it becomes so in Part 3,
   with the session.
2. Cold test after Part 3 and after Part 4 (ask first — token cost).
3. Tests: every unmarked procedure refuses a visitor; a token on a public app
   is ignored; code lapse, tries, reuse, two sends at once, wrong email;
   the existing-user path gives the same answers; session expiry; 7.3 per
   call; create refused once the row has a record; blanked bodies; real-size
   refusal; reference type check gone.

## 15. Docs changed when built

- BLUEPRINT *Access* ("No role, no access" gains Public user; who enters an
  operation; where activities run), *Files* (`added_by` holds a visitor's
  email).
- Server SPEC "no anonymous mode", "Invite-only"; Runtime SPEC line 3; client
  SPEC (the visitor connect); page-runtime SPEC (deferred uploads, the code
  box); engine SPEC (reference check).
- RECORD_READ_CONDITIONS, PAGE_RECORD_DATA (Part 5).
- Inspections SPEC: "Requests for quote are out" and "Clients never sign in"
  — replaced by a later part built on this.

## 16. Not in this build

- Each app loading only its own model for signed-in users (§4 B — its own
  spec).
- Embedding in another website (iframe headers, CORS — `app.ts:38` is a
  wildcard).
- A hook moving a magic link key to another record.
- A counter table for rate limits (only if the firewall can't, §4 D).
- A hook deleting the record its own activity just created: the create fails
  as a whole ("Record … was deleted meanwhile — nothing was saved"), so no
  link is made.

## 17. Considered and not chosen

- A form on the business's own website, or an off-the-shelf form tool: loses
  the AI back-and-forth; another company between customer and business.
- Sign in first, then enquire: the visitor leaves for their inbox before
  seeing a quote.
- A separate Public Runtime app (dropped 2026-12-27): one address.
- A "public" mark on the app; anonymous callers holding ordinary roles:
  replaced by the Public user role.
- A magic link without a code each use: a forwarded email hands over the
  record.
- Telling a visitor "please log in" on the page: lets anyone test which emails
  have accounts.
- A sealed note instead of a table for the code (reversed 2026-12-28).
- The key's hash, email, expiry and app as columns on `records` (reversed
  2026-12-28): rode along on every record read.
- **A second page for the magic link, named by the form app** (2026-12-28,
  the user): the same page shows the record; more pages means building a
  system for people who are not users.
- **No session on forms, the code covering uploads** (2026-12-28, the user): a
  right code starts a 2-hour session everywhere — one rule.
- Public apps in a signed-in user's menu (2026-12-26, dropped 2026-12-28).
- The platform supplying the email field, or a mark on an attribute.
- A signed-in user using a public page as themselves (reversed 2026-12-28).
- Public user on a record type's read list (reversed 2026-12-28).
- `visitor:<email>` as the author (replaced 2026-12-28).
- Operation admins choosing which roles a hook may give: authors are trusted.
- A signed token holding the row id: needs a server secret, can't be
  cancelled.
- Not storing code and link emails: nobody could check one went out.
- No file fields in visitor activities: an enquiry may need photos.
- Visitor GETs leaving no activity history entry.
