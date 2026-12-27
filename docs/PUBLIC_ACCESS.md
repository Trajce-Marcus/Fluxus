# Public access — Spec

Drafted 2026-12-26. **Direction, not built.** Agreed with the user in
discussion the same day, after a first cold review of an earlier draft. Not
yet a build spec: the build session turns §9 into decisions first.

## 1. Why

The inspections pitch has customers enquire through a web page, with no
account. Today nothing in Fluxus is reachable without signing in: once sign-in
is configured every call needs a valid session (`packages/server/src/auth.ts`),
and BLUEPRINT *Access* rules **No role, no access** (2026-10-11).

## 2. The shape in one paragraph

A page is built in the Console like any other. An app made from it, in the
operation's apps list, carries one role: the built-in **Public user**. Such an
app is a **public app** and opens through its link in a new program, the
**Public Runtime**, without signing in. Opening it starts a session holding
the Public user role. What that session may do is a short fixed list (§5).
A visitor's submission is held until they confirm their email with a one-time
code; then the activity runs and the new record gets its **magic link key**,
which identifies it from then on; the confirmed email is kept on the record
only as where codes and the link are sent. They come back through the magic
link, whose key opens that one record only, confirmed by a one-time code each
time. When they become a real user they move
to the ordinary Runtime and the magic link stops working.

## 3. The Public user role

- **Built in.** Exists in every solution without being declared. The id
  (`role_public` or similar) is a proposal; the user named it "Public user".
- **On an app, it must be the only role.** An app carrying Public user may be
  run by anyone; mixing it with other roles would make them meaningless.
- **A page may carry it as its default role**, so an app made from the page
  starts public.
- **It may go on a record type's read list.** The author's choice — e.g. a
  published price list. Anyone on the internet can then read every record of
  that type. The Console warns when it is added. Not forbidden (the user,
  2026-12-26).
- **Never granted to a person.** Role grants refuse it; a session gets it by
  opening a public app, nothing else.
- **A solution may not declare its own role with that id.**
- **Menus are authoring.** A Runtime menu item pointing at a public app shows
  to every signed-in user; that is the author's choice, not a platform rule
  (the user, 2026-12-26).

What this touches today (found by the first cold review; all to handle in the
build): `putApp` refuses undeclared roles (`apps.ts:150-152`); `appDefaults`
silently drops them (`apps.ts:363-364`); `computeReadable` returns nothing for
a solution that declares no roles (`projection.ts:50`); `mayRunApp` and the
menu (`apps.ts:222-225`); the Console role picker lists declared roles only
(`routers/users.ts:432`).

## 4. The Public Runtime

**To be confirmed (the user, 2026-12-27):** the user would avoid a separate
app if possible; it seems unnecessary. Until confirmed, this section stands as
the proposal.

- A new browser app, `@fluxus/public-runtime` (the user's name), beside
  Console, Runtime and Platform: a thin shell around `@fluxus/page-runtime`.
  No sign-in, no menu. It opens only public apps, by link.
- **Why a separate app** rather than a no-sign-in mode in the Runtime: the
  Runtime keeps no bypass in its sign-in code, and the public surface stays
  small and hardened on its own (its own domain, rate limits, CAPTCHA).
- Pages, activities, workflows and hooks are the same ones the Runtime runs.
- **Not in the first version:** embedding in another website (iframe headers,
  CORS — `app.ts:38` is a wildcard today).

## 5. What a Public user session may do

The server checks the session before it knows which app is called
(`app.ts:73-75`), and several calls have no check beyond the session
(`operations.list`, `operations.get`, `solutions.list`, `orgs.get`,
`userRoles.roles`, `perf.record`). So a Public user session is **refused
everything except a fixed list**, named exactly in the build spec. In outline:

1. **Open a public app** by its link: the app's page, what of the model that
   page needs, and the app's definition. Not the operation list, org or
   solution details beyond what the page shows.
2. **Ask for a one-time code** to an email address, and **confirm it** (§6).
3. **Run the activities on the public app's activity list**, only after the
   email is confirmed.
4. **Call the GETs cleared for Public user** (§7).
5. **Open a record by its magic link key** (§6), and from then on act only on
   records reached through that key.

Never: uploads (first version), `records.get` by record id, anything naming a
record by its id, performance writes.

- The session's sign-in setting stays "configured": with it off, every check
  falls open (`gates.ts:21-24`, `apps.ts:223`, `projection.ts:46`).
- It never falls back to the demo user (`router.ts:109`).
- A signed-in person who opens a public app link: open (§9).

## 6. The visitor's journey (as the inspections customer)

**Enquiring.**

1. The visitor opens the enquiry page — a public app — from a link, e.g. on
   the business's home page.
2. They fill it in and submit. **Nothing is saved yet**: the server holds the
   submission in the session and emails a one-time code to the address they
   gave. That email holds **only the code** — none of the visitor's text — so
   an unconfirmed address can never be used to send content through the
   platform's sender.
3. They enter the code. The email is now confirmed. Only now does the
   activity run. The record gets its magic link key — what identifies it —
   and keeps the confirmed email only as where codes and the link go.
4. **Check against existing users, giving nothing away** (the user,
   2026-12-27). The page always says a code has been sent. If the email
   belongs to a user, the email they receive says they already have an
   account and to sign in, instead of carrying a code. Nobody learns from the
   page whether an address has an account. What happens to the held enquiry
   then: open (§9).
5. AI may step in from here (not built; *AI before humans* is an Idea).

**Who is recorded.** An activity a Public user session runs records the
**confirmed email** as who ran it, in activity history and on anything it
saves. The exact form of that value: build spec. Before the code, nothing is
saved, so nothing is recorded.

**The magic link.** A long, cryptographically random secret in a URL that is
both the identifier and the password for **one record**.

- Made when the record is created; emailed to the confirmed address.
- **Only a hash is stored** on the record, so reading the record in the
  Console, its activity history, or a database backup gives nothing reusable.
- **Each use asks for a fresh one-time code** emailed to the record's email.
  A forwarded or leaked link is useless without the inbox.
- After the code, the session belongs to that record. It names records
  **only by the key, never by record id** — record ids are hard to guess
  (UUIDv7, `engine/src/memoryAdapter.ts:413`) but are not secret: they appear
  in page links, references and emails. So the key is the only way in, and no
  other check is needed to keep the session to that record.
- **Expires** (e.g. 30 days — value open) and is **turned off** once the
  visitor becomes a user.
- Which other records the session may see through the key (e.g. the enquiry's
  quote): build spec.

**Becoming a customer.** When the visitor accepts the quote:

- they become a customer; the enquiry is linked to them; a job is created;
- **a user is created for them**, linked to the customer — new: hooks cannot
  write users or roles today, and it ends invite-only sign-up for this path
  (server SPEC "Invite-only");
- they confirm, their session becomes a proper account, and they continue in
  the **Runtime** (the portal) with an ordinary customer role;
- the magic link is turned off.

Later sign-ins are by an emailed link, no password: a dependency, not part of
this spec.

## 7. GETs on public pages

A GET's answer is not filtered by read lists (`router.ts:1496`), and the GETs
a listed activity's form calls — a dropdown's choices — are reachable without
being listed (`apps.ts:276`, `router.ts:1539`). So every GET a public page
uses must be **cleared for Public user** first. How: later (the user,
2026-12-26). It **must exist before any public app goes live.**

*Update 2026-12-27:* GETs are to be filtered at the source by read rules
(RECORD_READ_CONDITIONS §4a). A public page's GET then returns only what
Public user may read — nothing of a type not on its read list — unless the
GET is marked to read all. That is most of the clearing; what remains is
reviewing GETs marked to read all that a public page uses.

Related: a submission referencing a record type Public user cannot read is
refused (`router.ts:1452`), so a record picker on a public form would push the
author into putting Public user on that whole type's read list. The same
clearing should cover it.

## 8. Abuse protection

- **CAPTCHA** (e.g. Cloudflare Turnstile) on asking for a code and on running
  an activity. Tokens can be used once; which calls carry one and how it
  travels (`activities.run` takes a fixed input shape, `router.ts:1338-1356`):
  build spec.
- **Rate limits** on asking for a code (per address and per visitor), so
  nobody can make Fluxus mail codes in bulk; and on public calls generally.
  Preferably at the hosting layer (no new table); in the server needs a
  counter table — **needs the user's OK** (new schema).
- **No uploads from public pages** in the first version: the declared size is
  trusted and counts against one shared 8 GB limit (`services/blob.ts:124-128`,
  `host.ts:250-255`) — ~410 calls would turn uploads off for every org.
- **History growth:** a GET with a record attached appends an activity
  history entry (`router.ts:1573`); public sessions calling GETs must not
  grow a record's history without bound. Build spec.
- **Paid services** (PDF, AI, email) run on public activities: rate limits
  bound them; a CAPTCHA stops bots, not people.

## 9. Open — for the build spec or the user

1. A signed-in person who opens a public app link: run it as themselves, or as
   a Public user session.
2. The held enquiry when the confirmed email already belongs to a user.
3. The form of "who ran it" for a confirmed email.
4. Which records a magic-link session reaches beyond its own (e.g. a quote).
5. The magic link's expiry.
6. Rate limiting at the hosting layer or in the server (the latter needs a
   table — the user's OK).
7. How a GET is cleared for Public user (§7).
8. The public link exposes the operation id (ids are chosen by people,
   `router.ts:548`) — whether that matters.

## 10. What it changes

- **BLUEPRINT *Access*:** "No role, no access" gains one exception, the Public
  user role; "only people listed on an operation enter it" and "activities run
  only through an app in the Runtime, or in the Console" gain the Public
  Runtime. Recorded in the Reversals log.
- **Three apps become four** (BLUEPRINT *Who's involved*, *Components*;
  CLAUDE.md) — when built.
- **Server SPEC** "no anonymous mode" and "Invite-only" — when built.
- **Inspections SPEC:** "Requests for quote are out" and "Clients never sign
  in" — replaced by a later part built on this; Accept Quote is Admin-only
  today (2026-11-22) and would also be offered to the customer.

## 11. Considered and not chosen

- **A form on the business's own website** sending to Fluxus with a secret
  key: loses the AI back-and-forth unless the website builds it. Could reuse
  the same anonymous path later.
- **An off-the-shelf form tool** (Typeform, Jotform) sending submissions in:
  no AI checking or instant quote; another company between customer and
  business.
- **Sign in first, then enquire:** no anonymous path at all, and the email
  confirm blocks spam. Not chosen: a first-time visitor leaves the page for
  their inbox before seeing a quote. (The chosen design confirms the email
  too, but after the visitor has filled the form in.)
- **A no-sign-in mode inside the Runtime:** puts a bypass in the signed-in
  app's sign-in code.
- **A "public" mark on the app** instead of a role: replaced by the user's
  Public user role, which reuses the apps list's roles and the role picker.
- **An anonymous caller holding ordinary declared roles** granted by the
  operation admin (suggested by the first cold review): the user's design
  gives the session the Public user role.
- **A magic link alone, without a code each time:** a forwarded email would
  hand the record to someone else.
