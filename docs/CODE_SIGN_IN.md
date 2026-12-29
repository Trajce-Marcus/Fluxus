# Signing in with an emailed code — build spec

Drafted and cold-reviewed 2026-12-29, the findings folded in. Then changed with
the user the same day: open sign-up goes (§4). **Built 2026-12-29;
a real code sign-in works on dev (the user).** Sign-up is off at Neon on dev (2026-12-30), not
yet on production. The platform work a customer
portal needs (inspections SPEC, *Platform work the portal needs*). Nothing here
names a solution.

## 1. What it does

1. Someone can sign in with a code emailed to them, and no password.
2. Nobody creates an account themselves. The platform makes one for a person who
   has been added, and a password is only ever set after an emailed code.
3. A visitor whom an activity makes a user goes straight on to signing in.
4. A script can get the address where people sign in, for an email.
5. A script's text can hold line breaks, so an email can have paragraphs.

**Ruled by the user (2026-12-29):** the code is for people who use an operation
rarely, such as customers; everyone else keeps their password. Which screen
opens is the only difference: the code screen works for any user.

## 2. Facts checked (2026-12-29)

- **The provider can already do it.** Neon Auth on the dev branch answers
  `email-otp/send-verification-otp`, `sign-in/email-otp` and
  `email-otp/verify-email`, and also `check-verification-otp`,
  `request-password-reset` and `reset-password`. No setting is needed. Our
  database user may delete from `neon_auth.account` and `neon_auth.session`.
- A sign-in code lasts **5 minutes** on our branch (read off one). It is 6
  digits (Neon's docs). Theirs, not ours: a visitor's own code lasts 10.
- A right code for an unknown email **makes an account**, its email proven.
  Being let into an operation is still ours to decide (`op_users`).
- The token says whether the email is proven: `emailVerified`
  (read off one). Our server does not look at it (`server/src/auth.ts`).
- **All three accounts on dev are unproven**, so each sets its password once (§4).
- Sign-up is a setting (`disableSignUp`, off today). With it on, the provider
  makes no account for an unknown email, by password or by code.
- Setting a password by code gives an account without one its first, and marks
  the email proven (read in the provider's library).
- `neon_auth."user"` is in our database, its email unique; we may insert.
- Neon sends the emails, from its own shared address, with its own wording and
  branding. Its docs say that address is for development only.
- There is no "forgot password" today, in any of the three apps.

## 3. The code screen

- **Address:** `?operation=<id>&sign-in=code`. Without `sign-in=code` the
  password screen opens, as now. Someone already signed in goes straight in,
  except as §5 says.
- **Step 1:** their email, and *Email me a code*. **Step 2:** "We have emailed a
  code to ann@example.com. Enter it to sign in. It works for 5 minutes."
  *Confirm*, *Send a new code*, *Use another email*. Titled "Sign in": the
  solution's name cannot be read before sign-in.
- Our own words for what the provider answers: a wrong or old code — "That code
  is not right, or has expired"; too many tries — "Too many tries. Ask for a new
  code."
- It never says whether an email has an account or may enter the operation: "If no
  code arrives, check your junk folder, or this email may not have access."
  After the code, someone who may not enter is told so, and as whom they are
  signed in, with Sign out: they may have used the wrong one of their emails
  (2026-12-30).
- Once in, `sign-in=code` stays in the address, so a bookmark, and signing in
  again after signing out, open the same screen.

`HostAuth` (`client/src/auth.ts`, the only module that knows the provider) gains
`sendCode(email)`, `signInWithCode(email, code)`, and for §4
`sendPasswordCode(email)` and `setPassword(email, code, password)`; `signUp` goes.
`session()` answers null for an account whose email is not proven. Whether it is
comes from a freshly fetched token, asking the provider not to use its own kept
copy (`disableCookieCache`): the library's session can say unproven for a while
after a right code (tested by the reviewer).

## 4. No account, or a finished one

**The user, 2026-12-29:** a half-finished account must not exist. As it was,
anyone could make an account with any email and a password of their choosing, and
the owner's own code would later have finished it for them.

- **Open sign-up is turned off** at the provider: a setting, per branch, the
  user's to change. "Create an account" goes from the apps.
- **The platform makes the account**, when a person who has been added first asks
  for a code. The screens call `signIn.prepare({ email })` before asking the
  provider for one: if the email is in `users` (invited or active, in any
  organisation) or is a platform admin's, and has no account, one is made with
  their name and **no password**. Nobody can enter it but by a code sent to that
  email. It answers the same for every email.
  - Callable without sign-in: it joins `VISITOR_CALLS`, and is sent with no
    token.
  - With sign-in configured and the provider's table missing, it fails, for an
    email that was added; a broken setup, so not made alike. With sign-in off it
    does nothing.
- **"Set your password"** replaces "Create an account" in the Console and the
  Runtime, and is new in the Platform app: their email, the code emailed to them,
  a new password; then they are signed in. It is also "forgot password".
- **The server refuses an account whose email is not proven**, on every call:
  UNAUTHORIZED, "Set your password first, to confirm your email address". In
  `authenticate`, so it covers all three apps. A token without the claim counts
  as not proven. Public pages send no token and are not affected.
- An app that finds such an account, at a password sign-in or already signed in,
  signs it out and opens "Set your password" saying why (the code screen, when
  that is the address: the code confirms the email, so it says nothing). That is only the three
  accounts on dev, once each.
- Three small copies of the screen, as the forms are: no package holds a
  component all three apps can use.

## 5. From the public page to signing in

- When a visitor's activity makes them a user of the operation, `activities.run`
  answers `becameUser`, holding their email: a page opened from a magic link
  does not know it. **The test is that the activity ended the visitor's own
  session**, read from its `public_access` row inside the activity's
  transaction. That covers an activity started by another, and not someone an
  administrator added meanwhile.
- The client tells the Runtime through a callback, as `onLinkSessionEnded` does.
  The page neither refreshes nor runs its `onDone`: every read on it would be
  refused by then.
- The Runtime opens the code screen of that operation, with their email filled
  in and a code already on its way: "You now have an account. We have emailed a
  code to …" (the user, 2026-12-29). It **replaces** the page in the browser's
  history, so Back does not return to a dead page. It is a second code, agreed
  with the user: the first was ours, this one is the provider's.
- The email travels in the tab's `sessionStorage`, never in the address, and is
  removed once read, so a reload does not send another code.
- **If someone else is signed in** in that browser, they are signed out first.
  Only a session for the same email goes straight in.
- **The "Please sign in instead" email** holds no address today. It gains the
  operation's code sign-in address, which works for staff too, in both places it
  is sent: a public form, and an old magic link. Both check
  `FLUXUS_RUNTIME_URL` first, for every email alike, so that a missing setting
  does not show which emails are users.

## 6. The address, for a script

`services.users.signInLink()` answers the code screen's address for the
operation the script is running in. It names no operation, so scripts stay
scope-blind. It is allowed **in after hooks only**, as `services.users.add` is:
marked as a read, saving a model would also accept it in a form's conditions,
which the browser runs without it. (A named function that calls it can still be used
there, as with every such service: functions are checked as after hooks.) The Runtime's address is passed to
`loadOperationHost` by each of its callers. With `FLUXUS_RUNTIME_URL` unset or
not a full address it fails, saying so.

## 7. Line breaks in a script's text

A quoted text **may run over several lines**; what is typed is what it holds.
Today that is an error, so no existing script changes.

```
services.notify.email({
  to: customer.email,
  subject: 'Your quote is accepted',
  body: 'You have successfully accepted your quote.

Please use the link below.

' + services.users.signInLink()
})
```

- A line break is kept as one character however the file was saved. Spaces at the
  start of a line are kept too, so a text's later lines start at the margin.
- **The cost: a quote never closed is harder to find.** The text runs to the next
  quote, so the error can land on a later line, and now and then there is no
  error at all. When a script does not parse and an earlier text runs over
  several lines, the error adds "A text starting on line N runs over several
  lines — is its quote closed?".
- Positions after such a text stay right.
- The editor's colouring has its own rules, one line at a time
  (`console/src/platform-components/page-builder/fluxscriptLanguage.ts`): it
  learns that a text ends only at a single quote, and stops treating `\` as
  special, which the language does not.
- An email's subject takes no line break: each becomes a space (`checkEmail`,
  `engine/src/services/notify.ts`). Bodies already carry them on every path.
- GRAMMAR's rules on texts change, and the lexer test that expects the error.

## 8. Before it goes live

- **Sign-up turned off on production** too (§4), before anyone uses it.
- **Our own sender for the provider's emails**: Amazon SES in Neon's settings.
  It changes the sender, not the wording. A setting, no code. It needs SES out
  of its test mode, as every email to a customer does.
- Our own wording would mean Neon calling our server for each code. Not now: it
  cannot reach a developer's machine.
- Rate limits, as PUBLIC_ACCESS §4 D.

## 9. Not in this

- Choosing per role who signs in how. The link they are given decides.
- Changing someone's email.

## 10. Names

Approved by the user, 2026-12-29: `sign-in=code` (address),
`services.users.signInLink`, `signIn.prepare`, `becameUser`.

## 11. Order and tests

One commit each, with its package's SPEC: line breaks (§7); the address (§6);
accounts and "Set your password" (§4); the code screen (§3); the move from the
public page (§5). When deployed, the apps go before the server, or an unproven
person is refused with no way to set a password.

Tests: an unproven token refused, a proven one let in, one without the claim
refused (tests need a way to give `createAuth` their own keys); `prepare` makes
one account for a person who was added, none for a stranger or someone suspended,
no second one, and answers alike; `becameUser` for an activity run by the visitor
and for one it starts, and not for an administrator's change; the link with the
setting missing, and refused outside an after hook; texts over several lines,
with doubled quotes, never closed, and the position of an error after one. In a
browser, by the user: "Set your password", a code sign-in, and accept → code →
signed in, with sign-up turned off on dev.
