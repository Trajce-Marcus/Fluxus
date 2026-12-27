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
- **It may go on a record type's read list** — the author's choice (2026-12-26).
  On its own it lets anyone read every record of the type, e.g. a published
  price list; for a magic link's record, §6's built-in rule narrows it. The
  Console warns when it is added.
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
- **A signed-in user opening a public page** uses it as themselves, as
  authored — nothing special: no code, no magic link.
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
6. **In link mode** (§6): only calls naming the link's page and the link's
   record.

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
2. **Nothing is saved.** The server emails a one-time code to the address they
   gave and answers with a **sealed note**: the code scrambled, the email, an
   expiry of 10 minutes, and a seal so it cannot be altered. The browser keeps
   the filled-in form. The page shows "enter the 6-digit code we emailed you".
   No table (the user, 2026-12-27).
3. They enter the code. The browser sends the code, the note and the form
   again; the server checks the seal and the expiry, scrambles the typed code
   the same way and compares. The email is now confirmed, and the activity
   runs.
4. **An existing user gives nothing away and gets nothing** (the user,
   2026-12-27). The page always says a code has been sent. If the email belongs
   to a user, the email says they already have an account and to log in — no
   code — and the submission is discarded. Irritating the first time, but
   right.

**The code email holds only the code** — none of the visitor's text — so an
unconfirmed address can never carry content through the platform's sender.

**Who is recorded:** `visitor:<email>` as who ran the activity, shown in the
Console as "Visitor (jane@example.com)" (the user, 2026-12-27). Before the
code, nothing is saved, so nothing is recorded.

**The magic link** — a long, cryptographically random secret in a URL that is
both the identifier and the password for one record.

- **Made automatically**: when a visitor session with a confirmed email runs a
  create activity, the platform makes the key and fills it on **the record that
  activity created** — not on records its hooks create. No authoring (the user,
  2026-12-27).
- **Stored in new platform columns on `records`**, beside `custom_fields`:
  the key's hash, the confirmed email, and the key's expiry. Empty on every
  other record; never shown in the Console or on pages; only the server reads
  them, to find the record when a link is used (the user, 2026-12-27; new
  schema, approved).
- **Emailed by the platform**, automatically, in standard wording — no
  authoring (the user, 2026-12-27).
- **Each use asks for a fresh one-time code** (the same sealed note) emailed to
  the record's email. A forwarded or leaked link is useless without the inbox.
  If that email now belongs to a user, the email says to log in instead.
- **Expires 30 days** after it was last emailed or used — renewed each time —
  so an active visitor keeps access and a forgotten link dies (the user,
  2026-12-27).
- **The hook is free afterwards** — keep the record, create a job from it, or
  delete it. If the record carrying the key is deleted, the link dies with it;
  an author who wants the link to live keeps that record. A way for a hook to
  move the key can come when a real case needs it.

**Link mode** — the special mode a magic link opens (the user, 2026-12-27):

- **One page about one record**, nothing else: no menu, no navigation. The link
  names its page and its record; a visitor with several links opens each
  separately.
- **The server answers only calls naming the link's page and the link's
  record.** Every Runtime call already names both; in link mode any other
  value is refused. That is the check — record ids are not secret (they appear
  in page links, references and emails), so they cannot be trusted alone.
- **Reading:** what that page shows of its record, including records it points
  to (e.g. its quote). Built in — the author writes no read condition. Public
  user goes on the record type's read list so the page may show it at all.
- **Running:** the activities on that page's list, on that record, with their
  conditions. Who may do what is authoring: e.g. inspections' Accept Quote is
  Admin-only today and is changed in the inspections spec when needed.

**Staying anonymous, or becoming a user** (the user, 2026-12-27). Visitor mode
is general, not tied to quotes: a visitor may be tracked all the way through
anonymously. Turning one into a user is the author's, at the point they
choose, from a hook, through a **platform service** called like any other: it
adds the person to this operation with the role the hook names, and the
activity history records it. Their magic links stop working; from then on they
sign in with a **sign-in link** (an emailed link, no password) — the name kept
apart from "magic link" (the user, 2026-12-27). Whether our sign-in provider
supports sign-in links: not checked.

## 7. GETs on public pages

GETs are filtered at the source by read conditions (RECORD_READ_CONDITIONS
§4a): a public page's GET returns only what Public user may read — nothing of
a type not on its read list — and in link mode only the link's record. A GET
marked **Reads all records** is not filtered; on a public page it should return
only the fields it needs (e.g. free booking times), and those are the GETs to
review.

A submission referencing a record type Public user cannot read is refused
(`router.ts:1452`); a record picker on a public form needs Public user on that
type's read list, or a GET marked to read all.

## 8. Files (the user, 2026-12-27)

Allowed in visitor activities — an enquiry may need photos — with two fixes:

- **Uploading:** today the server trusts the size the browser declares, and
  every org shares one 8 GB limit (`services/blob.ts:124-128`,
  `host.ts:250-255`); ~410 fake calls would turn uploads off for everyone. The
  server checks the real size, and accepts uploads from a visitor only after
  the email is confirmed.
- **Attaching:** a file field's value is a file id, and the server accepts any
  existing file in the operation (`files.ts:158-163`). From a visitor it
  accepts only files uploaded in that same session — otherwise a tampered
  request could attach another customer's report and read it back through the
  link.

Why ids at all: a file goes from the browser straight to storage under a
one-time upload permission, not through the server (server functions take
small requests only), and the record keeps a reference. It is seamless for the
person; the id lives in the page's code.

## 9. Abuse protection

- **Rate limits at the hosting layer first** (Vercel's firewall; what our plan
  allows is not checked) — on asking for a code, confirming one, uploads and
  public calls generally. A counter table in the server only if the plan can't
  (the user, 2026-12-27).
- **Guessing a code:** with no table, wrong tries cannot be counted per code;
  the 10-minute expiry and the rate limit cap them (about 100 tries in a
  million). A codes table, which could count tries and also hold a record of
  who asked, when and for which email, can come later if needed (the user,
  2026-12-27).
- **CAPTCHA** (e.g. Cloudflare Turnstile) on asking for a code and on running
  an activity; tokens are single-use, and `activities.run` takes a fixed input
  shape (`router.ts:1338-1356`) — how it travels: build spec.
- **Emails a hook sends** from a visitor activity are authoring (the user,
  2026-12-27): e.g. a form field "your conveyancer's email" whose hook emails
  the visitor's notes there could carry a stranger's scam from the platform's
  shared sender. The platform never emails a typed-in address by itself. The
  Console may warn on such a hook (Claude's suggestion).
- **Activity history:** visitor GETs record their light entries like everyone
  else's — nothing different (the user, 2026-12-27). Rate limits bound them.
- **Paid services** (PDF, AI, email) on visitor activities: rate limits bound
  them; a CAPTCHA stops bots, not people.

## 10. Email records

Code emails and magic link emails are recorded in `messages` like every other
email (who, when, outcome). `messages` today requires a record and an activity
history entry (`schema.ts:542-543`); a code email is sent before any record
exists, so `messages` allows an email with no record (the user, 2026-12-27).

## 11. Left for the build spec

1. The exact list of calls a visitor session may make (§5), and the
   anonymous connect path (`FluxusClient.connect`'s five calls,
   `client/src/index.ts:909-921`).
2. The sealed note's format and signing key; the CAPTCHA's mechanics.
3. Column names for the key's hash, email and expiry; `messages` columns made
   optional.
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
- **Holding the waiting submission and code in a table:** the browser keeps
  the form and a sealed note carries the code.
- **The key and email as ordinary fields on the record:** they belong to the
  platform, must never show, and the server looks records up by the key.
- **The hook sending the link email:** the user wants it fully automatic.
- **A read condition written by the author for the link's record:** link mode
  builds it in, so an author cannot forget it.
- **No file fields in visitor activities:** an enquiry may need photos; the two
  fixes in §8 close the gaps instead.
- **Visitor GETs leaving no history entry:** nothing different from everyone
  else.

## 14. Open — third cold review (2026-12-27)

A cold review of this spec (996366f) took the user's decisions as settled and
found the gaps below. **Not yet decided; nothing here is the user's ruling.**
Next session: go through the decisions one at a time, then fold the answers in.

### Decisions for the user

1. **Which app a magic link opens, and where that is set** — on the form app,
   on the record type, or by a platform rule. The link carries only its key and
   the columns store no app; a page can sit in several apps.
2. **Which form field is the visitor's email** — a mark on an attribute, or a
   field the platform supplies.
3. **Do signed-in users hold Public user?** Yes: they read every type Public
   user reads (in inspections, every quote, against inspections SPEC line 268).
   No: `mayRunApp` (`server/src/apps.ts:222-225`) refuses them a public app.
4. **Scope of "belongs to a user"** — this operation, this org, or any Fluxus
   user — and what a signed-in non-member gets. Told to log in, they then fail
   `requireOpUser` (`server/src/gates.ts:129-132`).
5. **What link mode sends** — `records.get` returns every field, the full
   activity history (staff authors included) and references two levels deep
   (`router.ts:1216-1220`). Whole activity history or none; forward references
   only, or also records pointing at the link record.
6. **The visitor-to-user service** — may a hook add people and grant roles
   (which roles?), past the org-admin invite and operation-admin grant
   (`gates.ts:1-15`)?
7. **Code and link emails in `messages`** — stored with the code / link blanked
   out, or not stored. As written, admins would see both in plain text
   (`messages.forRecord`, `messages.list`).
8. **Naming** — the key column names (§11) and "sealed note" (not in the
   GLOSSARY).

### Gaps the build spec must close (no decision needed, or follows from one)

- **Link mode check rests on a wrong premise.** §4/§6 say every Runtime call
  names a page and a record. Calls name `appId`; several name no record
  (a CREATE run, `activities.query`, `page.activities` items, `files.presignGet`,
  `records.get` on a referenced id). GET parameters are not read-checked
  (`router.ts:1498`).
- **No credential after the code.** The note expires in 10 minutes; link mode
  keeps making calls. What the browser sends, and for how long, is unsaid.
- **Sealed note** must use a server-secret keyed hash (a plain hash of 6 digits
  is cracked offline in milliseconds); one note can be replayed for many
  submissions; nothing binds it to the form, its purpose, or the record's email.
- **Files have no moment to upload.** Widgets upload when a file is picked
  (`page-runtime/src/capture/attributeWidgets.tsx:179-190`), before the code;
  "same session" is undefined. The real-size check doesn't close the storage
  attack: the fuse sums declared sizes of pending rows (`server/src/host.ts:250-255`),
  so the fuse itself must change.
- **Visitors outside link mode**: once Public user is on a read list for link
  mode, any GET on any public app returns every record of that type.
- **BLUEPRINT rule 1 not amended**: key columns written directly, and emails
  sent by no activity, are outside the three listed exceptions.
- **`messages`**: `entry_id` is NOT NULL too, and a row becomes `ready` only
  when its entry saves; the link email can't reach the entry
  (`RunActivityResult` has no `entryId`).
- A visitor's `context.user` is undefined (conditions, hooks, activity history
  author, `added_by`).
- "Records it points to" doesn't cover child records pointing at the link
  record, and has no slot in read conditions' one function.
- A CREATE in link mode would mint another key.
- App id / key-hash lookups across operations need new indexes.
- §9 contradicts §6: the code email does go to a typed-in address.
- §12 misses: Runtime SPEC line 3, the client's connect, BLUEPRINT rule 1,
  BLUEPRINT *Files* `added_by` values.
- A signed-in user opening a magic link: link mode, or as themselves? The link
  has no app, so "as themselves" doesn't work for it.
- §5's list must be deny-by-default in code, not a list kept up to date — see
  the `orgs.putProfile` hole (any signed-in user could rename any org; fixed
  2026-12-27).
