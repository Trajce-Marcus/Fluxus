# Public access — Spec

Drafted 2026-12-26; decisions taken with the user 2026-12-27, after two cold
reviews. **Direction, not built.** What is left for the build spec is in §11.

## 1. Why

The inspections pitch has customers enquire through a web page, with no
account. Today nothing in Fluxus is reachable without signing in: once sign-in
is configured every call needs a valid session (`packages/server/src/auth.ts`),
and BLUEPRINT *Access* rules **No role, no access** (2026-10-11).

## 2. The shape in one paragraph

A page is built in the Console like any other. An app made from it, in the
operation's apps list, carries one role: the built-in **Public user** — a
**public app**. The **Runtime** opens it without sign-in. A **visitor** (someone
not signed in) who submits gets a one-time code by email; once they enter it,
the activity runs, and the platform puts a **magic link** key on the record
that activity created. From then on the magic link opens **one page about that
one record**, in a special mode with nothing else, confirmed by a fresh code on
each use. A visitor may stay anonymous; turning them into a user is the
author's, from a hook, when it suits.

## 3. The Public user role

- **Built in.** Exists in every solution without being declared. The id
  (`role_public` or similar) is a proposal; the user named it "Public user".
- **On an app, it must be the only role.** An app carrying it may be run by
  anyone.
- **A page may carry it as its default role**, so an app made from the page
  starts public.
- **It can never go on a record type's read list** (the user, 2026-12-28 —
  reverses "the author's choice", 2026-12-26). The server refuses the grant,
  so a mistake cannot open a type to the internet. A visitor gets a record only
  two ways: the one record a magic link points to (§6), or a GET marked
  **Reads all records** (e.g. a price list, §7).
- **Never granted to a person.** Role grants refuse it.
- **A solution may not declare its own role with that id.**
- **Menus are authoring.** A menu item pointing at a public app shows to every
  signed-in user (2026-12-26).

What this touches today (first cold review; to handle in the build): `putApp`
refuses undeclared roles (`apps.ts:150-152`); `appDefaults` silently drops
them (`apps.ts:362-364`); `computeReadable` returns nothing for a solution that
declares no roles (`projection.ts:50`); `mayRunApp` and the menu
(`apps.ts:222-225`); the Console role picker lists declared roles only
(`routers/users.ts:432`).

## 4. One app: the Runtime (the user, 2026-12-27)

- The **Runtime** opens public apps without sign-in. No separate app — one
  place, no redirects, no confusion between addresses. The server stays the
  real gate.
- **Signed in or not makes no difference on a public app** (the user,
  2026-12-28 — reverses "a signed-in user uses it as themselves, as
  authored", 2026-12-27). Everyone there is a visitor holding Public user;
  the caller's own roles are never used. Reading works for everyone;
  submitting goes through the code email, where an email that belongs to a
  user of this operation gets "not available to existing users" instead of a
  code (§6). Magic links work the same way.
  One path, nothing extra to build.
- **The links show no operation id.** A public app's link carries only the
  app's id (unique across operations); a magic link carries only its key. The
  server works out the operation from either.
- **Not in the first version:** embedding in another website (iframe headers,
  CORS — `app.ts:38` is a wildcard today).

## 5. What a visitor session may do

The server checks the session before it knows which app is called
(`app.ts:73-75`), and several calls have no check beyond the session
(`operations.list`, `operations.get`, `solutions.list`, `orgs.get`,
`userRoles.roles`, `perf.record`). So a visitor session — one holding Public
user — is **refused everything except a fixed list**, named exactly in the
build spec:

1. **Open a public app** by its link: the page, what of the model it needs,
   the app's definition.
2. **Ask for a one-time code and confirm it** (§6).
3. **Run the activities on the public app's list**, only after the email is
   confirmed.
4. **Call the page's GETs**, filtered by read conditions (§7).
5. **Upload files**, only after the email is confirmed (§8).
6. **On a public page opened from a magic link** (§6): only calls naming the
   link's page and the link's record.

- **Refused unless listed, in code** (the user, 2026-12-28): a visitor call
  that is not on the list is refused by default — never a list of forbidden
  calls kept up to date (cf. the `orgs.putProfile` hole, fixed 2026-12-27).
- **A signed-in user's sign-in is ignored on a public app** (§4): their calls
  there are visitor calls.
- The session's sign-in setting stays "configured": with it off, every check
  falls open (`gates.ts:21-24`, `apps.ts:223`, `projection.ts:46`).
- It never falls back to the demo user (`router.ts:109`).
- **It never takes roles from an email.** The access checks match on email
  alone (`gates.ts:131-132`, `auth.ts:69-76`); a visitor session is never
  matched to a user's grants.

## 6. The visitor's journey

**Submitting** (the enquiry form — a public app with no record yet):

1. The visitor opens the page from its link, e.g. on the business's home page,
   fills it in and submits.
2. **The submission is not saved.** The server emails a one-time code to the
   address in the form's `access_email` field and adds a row to the **`public_access` table** (below):
   the email, the app, the code's hash, an expiry of 10 minutes, and a count of
   wrong tries. The browser keeps the filled-in form. The page shows "enter the
   6-digit code we emailed you" (the user, 2026-12-28 — reverses "a sealed
   note, no table", 2026-12-27).
3. They enter the code. The browser sends the code and the form again; the
   server finds the row, checks the expiry and the tries, hashes the typed code
   and compares. A wrong code adds a try; too many locks the row. A right code
   is cleared from the row, so it works once. The email is now confirmed, and
   the activity runs.
4. **An existing user gives nothing away and gets nothing** (the user,
   2026-12-27). The page always says a code has been sent. If the email belongs
   to a user **of this operation** (the user, 2026-12-28 — not this org, not
   any Fluxus user), the email says this function is not available to existing
   users of the operation, only to the public — no code — and the submission
   is discarded. Exact wording: build spec (the user, 2026-12-28 — replaces
   "log in"). Anyone else, including a Fluxus user elsewhere or an org user
   outside this operation, is an ordinary visitor and gets the code.

**The code email holds only the code** — none of the visitor's text — so an
unconfirmed address can never carry content through the platform's sender.

**Who the visitor is — `context.user`** (the user, 2026-12-28). After the
code the visitor is identified by their email, like a user who signed in
another way: `id` and `email` both hold the confirmed email (a signed-in
user's `id` is their sign-in account's, which a visitor has none of), `name`
is empty, `roles` is Public user only. Before the code (e.g. reading a price
list) there is no email — only the Public user role. Roles are never looked up
by the visitor's email (`router.ts:118`; §5).

**Who is recorded:** the email, as who ran the activity and as `added_by` on
their files; the Console shows "Visitor (jane@example.com)", from the Public
user role (the user, 2026-12-28 — replaces `visitor:<email>`, 2026-12-27).
Before the code, nothing is saved, so nothing is recorded.

**The magic link** — a long, cryptographically random secret in a URL that is
both the identifier and the password for one record.

- **Made automatically**: when a visitor session with a confirmed email runs a
  create activity, the platform makes the key and fills it on **the record that
  activity created** — not on records its hooks create. No authoring (the user,
  2026-12-27).
- **Stored in the `public_access` table, not on `records`** (the user,
  2026-12-28 — reverses "new platform columns on `records`", 2026-12-27): the
  row made when the code was asked for gains the record id, the key's hash and
  the key's expiry. Nothing about the link sits on a record row, so no record
  read can carry it; only the server reads the table, to find the record when
  a link is used.
- **The link knows its app** (the user, 2026-12-28): the row holds the id of
  the app the link opens. The form app's definition names that app (a public
  app whose start page is about the created record); its id is copied into the
  row when the key is made, so a link keeps opening what it was made for even
  if the form app is later changed. App ids are unique across operations, so
  the server gets the operation from it too.
- **Emailed by the platform**, automatically, in standard wording — no
  authoring (the user, 2026-12-27).
- **Each use asks for a fresh one-time code**, written into the same row
  (tries reset) and emailed to the row's email. A forwarded or leaked link is useless without the inbox.
  If that email now belongs to a user of this operation, the email says the
  link is not available to existing users instead.
- **Expires 30 days** after it was last emailed or used — renewed each time —
  so an active visitor keeps access and a forgotten link dies (the user,
  2026-12-27).
- **The hook is free afterwards** — keep the record, create a job from it, or
  delete it. If the record carrying the key is deleted, its row goes with it
  (the record id is a foreign key) and the link dies;
  an author who wants the link to live keeps that record. A way for a hook to
  move the key can come when a real case needs it.

**The `public_access` table** (the user, 2026-12-28; name approved — its
columns need the user's OK in the build spec). One row is one visitor's
access, from the moment they ask for a code:

1. **Code asked for:** the email, the app, the code's hash, its expiry, the
   wrong-tries count. No record id yet.
2. **Code confirmed:** the activity runs; the code is cleared; the row gains
   the record id, the key's hash and the key's expiry — it is now the magic
   link.
3. **Each later use of the link:** a fresh code in the same row, tries reset.

**After the code, a session token** (the user, 2026-12-28): on a page opened
from a magic link, a right code gives the browser a random token; its hash goes
on the row. Every later call sends it; the server finds the row by the hash,
and from it the record and app (the one-record rule below). It lasts **2
hours**, then a fresh code; the browser holds it for that tab only, so closing
the tab ends it; clearing the column ends it at once (e.g. when the visitor
becomes a user). The enquiry form needs none: after the code it submits once.
Not chosen: a signed token holding the row id — needs a server secret, and
cannot be cancelled before it expires.

**Columns** (the user, 2026-12-28): `id`, `operation_id`, `app_id`, `email`,
`code_hash` (empty once used), `code_expires_at`, `code_tries`, `record_id`
(empty until confirmed), `key_hash` (unique index), `key_expires_at`,
`session_hash` (unique index), `session_expires_at`, `created_at`.

The record id is empty until step 2, then a foreign key to `records` (deleting
the record deletes the row). The key's hash has a unique index. Rows whose code
expired unconfirmed are deleted. Finding a public app by its id alone (its link
carries no operation, §4) needs an index across operations. The code hash never leaves the server, so the
cold review's sealed-note gaps (offline cracking, replay, nothing binding the
code to the form or email) do not arise.

**The visitor's email is the author's** (the user, 2026-12-28). The platform
supplies no email field and marks none: the author adds an attribute named
**`access_email`** to the form, and the platform reads it by that name. Not
plain `email`, because attributes are shared across a solution's activities and
a contact's or conveyancer's `email` would silently become the address the
code goes to.

- **Checked when the public app is saved:** every activity on a public app's
  list must have `access_email`, unless that app is a form app's named link
  app — on a page opened from a magic link the email is already confirmed and held in the link's
  row. The server checks again when the activity runs.
- **Only forms need it.** A page a visitor only reads (e.g. a price list) runs
  nothing: no code, no email, no `public_access` row. It reads through the
  page's GETs (§5, §7).
- Public access is for lightweight cases; anything more is done as a user,
  through the app in the ordinary way (the user).

**A public page opened from a magic link** (the user, 2026-12-27; no name of
its own — it is a public page, 2026-12-28, the user):

- **One page about one record**, nothing else: no menu, no navigation. The link
  names its page and its record; a visitor with several links opens each
  separately.
- **Only the record in the link's `public_access` row can be reached** (the
  user, 2026-12-28 — replaces "calls naming the link's page and record", whose
  premise was wrong: calls name the app, and several name no record). Record
  ids are not secret (they appear in page links, references and emails), so
  the row, not the id, is the check. Applied per call:

  | Call | Rule |
  | --- | --- |
  | Any call | names the row's app |
  | Running an activity on a record; the actions a record offers (`page.activities`) | the record is the row's record |
  | The page's record GET | its record is the row's record — GET inputs are not checked today (`router.ts:1498`), so this check is new |
  | Other GETs | allowed: Public user reads nothing, so they return only what is marked Reads all records |
  | Opening a file (`files.presignGet`) | only files on the row's record |
  | A create activity | refused in the first version — it would make a record that is not the row's |
  | `records.get` | already refused through any app (PAGE_RECORD_DATA) |
- **Reading:** the page's record, through the page's record GET
  (PAGE_RECORD_DATA). Built in — the author writes no read condition and grants
  Public user nothing (§3): the link's key is what allows that one record.
  Records it points to (e.g. its quote) come through the same GET marked
  Reads all records; the server still allows only the link's record id.
- **Running:** the activities on that page's list, on that record, with their
  conditions. Who may do what is authoring: e.g. inspections' Accept Quote is
  Admin-only today and is changed in the inspections spec when needed.

**Staying anonymous, or becoming a user** (the user, 2026-12-27). Visitor access
is general, not tied to quotes: a visitor may be tracked all the way through
anonymously. Turning one into a user is the author's, at the point they
choose, from a hook, through a **platform service** called like any other: it
adds the person to this operation with the roles the hook names — any
declared role (not Public user, which is never granted to a person, §3) — and
the activity history records it. **No guard on which roles** (the user,
2026-12-28): the author decides how much is automatic — create the user at
once, or after a further registration form whose hook completes it, or leave
it to an operation admin. Authors are trusted; guarding each such power would
add up to a great deal of complexity. This is a deliberate exception to the
admin tiers (`gates.ts:1-15`: org admins decide who gets in, operation admins
what they may do): a solution's hooks may do both. Their magic links stop working; from then on they
sign in with a **sign-in link** (an emailed link, no password) — the name kept
apart from "magic link" (the user, 2026-12-27). Whether our sign-in provider
supports sign-in links: not checked.

## 7. GETs on public pages

GETs are filtered at the source by read conditions (RECORD_READ_CONDITIONS
§4a). Public user reads no record type (§3), so a public page's GET returns
nothing unless it is marked **Reads all records** — or, on a page opened from a
magic link, it is the page's record GET for the link's record (§6). A GET
marked Reads all records is not filtered; on a public page it should return
only the fields it needs (e.g. free booking times), and those are the GETs to
review.

**Reference fields are not read-checked** (the user, 2026-12-28, for everyone,
not only visitors): a reference on an activity's form may name any existing
record of its type, and an update form shows the referenced record's name
whatever the caller may read. The author put the field on the form; that
grants it. A record picker on a public form takes its choices from its GET (a
Reads-all-records one on a public page); the server re-runs that GET at
submission and refuses a value not among its choices. A reference with no GET
is a typed id, and stopping a wrong one is the hook's job — as for record-level
reads today (RECORD_READ_CONDITIONS §4 "Records named in an action's
answers"). Changes `router.ts:1453-1457` (the type check goes) and
`activities.activityValues`' labels (PAGE_RECORD_DATA §4). Not built.

## 8. Files (the user, 2026-12-27)

Allowed in visitor activities — an enquiry may need photos — with two fixes:

- **Uploading — after the code** (the user, 2026-12-28). On a public form,
  picked files stay in the browser (today they upload when picked,
  `page-runtime/src/capture/attributeWidgets.tsx:179-190`). The sequence:
  fill in and pick files → submit → code emailed → enter the code → the
  browser uploads the files straight to storage, then sends the form. Both
  carry the same code: the server checks it when giving upload permission and
  again when the activity runs, and clears it once the activity runs (within
  its 10 minutes). No session token on forms — that belongs to a page opened
  from a magic link (§6).
- **The storage limit:** uploads that never happen fill the shared 8 GB limit
  today — a platform defect, logged in ROADMAP *Known defects*, fixed there,
  not here. The server checks the real size of a visitor's file.
- **Attaching:** a file field's value is a file id, and the server accepts any
  existing file in the operation (`files.ts:158-163`). From a visitor it
  accepts only files that visitor uploaded (`added_by` = their email,
  set when upload permission is given under their code or session token) —
  otherwise a tampered request could
  attach another customer's report and read it back through the link.

Why ids at all: a file goes from the browser straight to storage under a
one-time upload permission, not through the server (server functions take
small requests only), and the record keeps a reference. It is seamless for the
person; the id lives in the page's code.

## 9. Abuse protection

- **Rate limits at the hosting layer first** (Vercel's firewall; what our plan
  allows is not checked) — on asking for a code, confirming one, uploads and
  public calls generally. A counter table in the server only if the plan can't
  (the user, 2026-12-27).
- **Guessing a code:** wrong tries are counted on the code's row in the
  `public_access` table (§6), and too many lock it; the 10-minute expiry and the
  rate limit cap them further. The row also records who asked, when and for
  which email (the user, 2026-12-28). Guessing a magic link's key is not
  practical (long and random); a wrong key matches no row, and the rate limit
  covers it.
- **CAPTCHA** (e.g. Cloudflare Turnstile) on asking for a code and on running
  an activity; tokens are single-use, and `activities.run` takes a fixed input
  shape (`router.ts:1338-1356`) — how it travels: build spec.
- **Emails a hook sends** from a visitor activity are authoring (the user,
  2026-12-27): e.g. a form field "your conveyancer's email" whose hook emails
  the visitor's notes there could carry a stranger's scam from the platform's
  shared sender. The platform by itself emails a typed-in address only with a
code — the `access_email`, before it is confirmed (§6) — and never with any of
the visitor's text. The
  Console may warn on such a hook (Claude's suggestion).
- **Activity history:** visitor GETs record their light entries like everyone
  else's — nothing different (the user, 2026-12-27). Rate limits bound them.
- **Paid services** (PDF, AI, email) on visitor activities: rate limits bound
  them; a CAPTCHA stops bots, not people.

## 10. Email records

Code emails and magic link emails are recorded in `messages` like every other
email (who, when, outcome). `messages` today requires a record and an activity
history entry (`schema.ts:542-543`); a code email is sent before any record
exists, so `messages` allows an email with no record (the user, 2026-12-27)
and no activity history entry — `entry_id` becomes optional too (NOT NULL
today, and a row becomes `ready` only when its entry saves; a code email is
sent at once). The link email is sent by the server after the activity, so the
server attaches that activity history entry's id itself (`RunActivityResult`
carries none to the browser, and need not).

**The code and the link are blanked out of what is stored** (the user,
2026-12-28): admins see who was emailed, when, and whether it was delivered
(`messages.forRecord`, `messages.list`), never a usable code or link — an admin
must not be able to sign in as a visitor. Not storing them was not chosen:
nobody could then check that a code or link email went out.

## 11. Left for the build spec

1. The exact list of calls a visitor session may make (§5), and the
   anonymous connect path (`FluxusClient.connect`'s five calls,
   `client/src/index.ts:909-921`).
2. How many wrong tries lock a code's row, and for how long; when expired
   rows are deleted; the CAPTCHA's mechanics.
3. ~~The `public_access` table's column names~~ — approved 2026-12-28 (§6);
   `messages` columns made optional.
4. Whether our Vercel plan's firewall covers the rate limits.
5. Whether our sign-in provider supports sign-in links.
6. The platform service that turns a visitor into a user — its name, and how
   it fits the admin tiers (`gates.ts:1-15`: org admins invite, operation admins
   grant roles) and creates a sign-in account.
7. A hook deleting the very record its own activity just created — untested.

## 12. What it changes

- **BLUEPRINT *Access*:** "No role, no access" gains one exception, the Public
  user role; "only people listed on an operation enter it" and "activities run
  only through an app in the Runtime, or in the Console" gain visitor sessions
  in the Runtime. Recorded in the Reversals log.
- **BLUEPRINT rule 1:** gains `public_access` (written by the server, not by
  an activity) and the code and link emails (sent by no activity) as
  exceptions.
- **BLUEPRINT *Files*:** `added_by` gains a visitor's value.
- **Runtime SPEC** line 3 ("the app end users sign into") — the Runtime also
  opens public apps without sign-in.
- **The client's connect** (`FluxusClient.connect`, `client/src/index.ts:909-921`)
  gains an anonymous path (§11).
- **Server SPEC** "no anonymous mode" and "Invite-only" — when built.
- **Inspections SPEC:** "Requests for quote are out" and "Clients never sign
  in" — replaced by a later part built on this; Accept Quote's condition is
  authoring, changed there when needed.

## 13. Considered and not chosen

- **A form on the business's own website** sending to Fluxus with a secret
  key: loses the AI back-and-forth unless the website builds it.
- **An off-the-shelf form tool** (Typeform, Jotform): no AI checking or instant
  quote; another company between customer and business.
- **Sign in first, then enquire:** no anonymous path at all. Not chosen: a
  first-time visitor leaves the page for their inbox before seeing a quote.
- **A separate Public Runtime app** (`@fluxus/public-runtime`, proposed
  2026-12-26) → dropped 2026-12-27 (the user): no redirects, no confusion
  between addresses. Its case was keeping any no-sign-in path out of the
  Runtime's code.
- **A "public" mark on the app** instead of a role: replaced by the user's
  Public user role, which reuses the apps list's roles and the role picker.
- **An anonymous caller holding ordinary declared roles** (first cold review):
  the user's design gives the session the Public user role.
- **A magic link alone, without a code each time:** a forwarded email would
  hand the record to someone else.
- **Telling a visitor "please log in" on the page, before any code:** would let
  anyone test which emails have accounts.
- **Holding the waiting submission in a table:** the browser keeps the form.
- **A sealed note instead of a table for the code** (chosen 2026-12-27,
  reversed 2026-12-28 — the user): the note needed a server-secret keyed hash,
  could be replayed for many submissions, bound nothing to the form or email,
  and could not count wrong tries. The table fixes all four.
- **Operation admins choosing which roles a hook may give** (Claude's
  suggestion, 2026-12-28): not chosen — authors are trusted, and a guard per
  power adds up.
- **`visitor:<email>` as who ran the activity** (chosen 2026-12-27, replaced
  2026-12-28 — the user): the visitor is identified by the email itself; the
  Public user role marks them as a visitor.
- **Public user on a record type's read list** (chosen 2026-12-26, reversed
  2026-12-28 — the user): one grant opened the type on every public page; a
  mistake would put every record on the internet.
- **A signed-in user using a public page as themselves** (chosen 2026-12-27,
  reversed 2026-12-28 — the user): two paths where one does; being a visitor
  for everyone, with the code email's "not available to existing users",
  needs nothing extra.
- **The key's hash, email, expiry and app as columns on `records`** (chosen
  2026-12-27, reversed 2026-12-28 — the user): every record row would carry
  them, so any path sending a whole row could leak them, and they would sit
  empty on almost every row.
- **The link's app set on the record type, or by a platform rule:** the model
  should not know apps; a rule ("the public app whose page is about this
  type") is ambiguous once there are two.
- **The platform supplying the visitor's email field, or a mark on an
  attribute** (2026-12-28 — the user): public access is the author's to set
  up; automating it makes the platform more complicated for no gain.
- **The key and email as ordinary fields on the record:** they belong to the
  platform, must never show, and the server looks records up by the key.
- **The hook sending the link email:** the user wants it fully automatic.
- **A read condition written by the author for the link's record:** the
  platform builds it in, so an author cannot forget it.
- **No file fields in visitor activities:** an enquiry may need photos; the two
  fixes in §8 close the gaps instead.
- **Visitor GETs leaving no history entry:** nothing different from everyone
  else.

## 14. Open — third cold review (2026-12-27)

A cold review of this spec (996366f) took the user's decisions as settled and
found the gaps below. **Not yet decided; nothing here is the user's ruling.**
Next session: go through the decisions one at a time, then fold the answers in.

### Decisions for the user

1. ~~**Which app a magic link opens**~~ — **answered 2026-12-28**: the form
   app's definition names it; its id is copied into the link's row in the
   `public_access` table (§6), which replaces the columns on `records` and the
   sealed note.
2. ~~**Which form field is the visitor's email**~~ — **answered 2026-12-28**:
   an author-added attribute named `access_email`, checked when the public app
   is saved (§6). Was: a mark on an attribute, or a
   field the platform supplies.
3. ~~**Do signed-in users hold Public user?**~~ — **answered 2026-12-28**: on
   a public app everyone is a visitor holding Public user, signed in or not;
   their own roles are never used there (§4).
4. ~~**Scope of "belongs to a user"**~~ — **answered 2026-12-28**: users of
   this operation only; everyone else is a visitor. The email no longer says
   "log in" — it says the function is not available to existing users (§6).
5. ~~**What a page opened from a magic link sends**~~ — **answered 2026-12-27** by
   [PAGE_RECORD_DATA](PAGE_RECORD_DATA.md), for every app, not only public
   ones: through an app the browser gets only what a GET returns or an
   activity's form needs; `records.get` naming an app is refused.
6. ~~**The visitor-to-user service**~~ — **answered 2026-12-28**: yes, a hook
   may add people to this operation with any declared role; no guard (§6).
7. ~~**Code and link emails in `messages`**~~ — **answered 2026-12-28**:
   stored, with the code / link blanked out (§10).
8. ~~**Naming**~~ — **answered 2026-12-28**: table and columns approved (§6). ("Sealed
   note" is gone with the note.)

### Gaps the build spec must close (no decision needed, or follows from one)

- ~~**The magic-link page check rests on a wrong premise.**~~ — closed
  2026-12-28: only the row's record can be reached, applied per call (§6).
- ~~**No credential after the code.**~~ — closed 2026-12-28: a session token
  on the row, 2 hours, this tab only (§6).
- ~~**Sealed note** must use a server-secret keyed hash…~~ — closed
  2026-12-28: the note is replaced by the `public_access` table (§6).
- ~~**Files have no moment to upload.**~~ — closed 2026-12-28: after the code,
  with the same code (§8); the storage-limit flaw is a platform defect
  (ROADMAP *Known defects*).
- ~~**Visitors elsewhere**~~ — closed 2026-12-28: Public user can never be
  on a read list (§3).
- ~~**BLUEPRINT rule 1 not amended**~~ — closed 2026-12-28 (BLUEPRINT rule 1,
  §12).
- ~~**`messages`**: `entry_id` is NOT NULL too…~~ — closed 2026-12-28 (§10).
- ~~A visitor's `context.user` is undefined~~ — closed 2026-12-28: the
  confirmed email, roles Public user (§6).
- ~~"Records it points to" doesn't cover child records…~~ — closed
  2026-12-28: the page's record GET, marked Reads all records, fetches them;
  Public user has no read grants, so read conditions need no slot (§3, §6).
- ~~A CREATE on a page opened from a magic link would mint another key.~~ —
  closed 2026-12-28: creates are refused there in the first version (§6).
- ~~App id / key-hash lookups across operations need new indexes.~~ — closed
  2026-12-28 (§6).
- ~~§9 contradicts §6~~ — closed 2026-12-28 (§9 reworded).
- ~~§12 misses…~~ — closed 2026-12-28 (§12).
- ~~A signed-in user opening a magic link~~ — closed 2026-12-28: treated as a
  visitor, like everyone on a public app (§4).
- ~~§5's list must be deny-by-default in code~~ — closed 2026-12-28 (§5).
