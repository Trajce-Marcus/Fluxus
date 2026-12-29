# Our own sign-in emails — build spec

Written 2026-12-30, after two trials on dev. **Built the same day**; the built
code signed a test customer in at Neon on dev, and Neon sent its own when ours
was refused. The user then tried a new customer's code sign-in and "Set your
password" in the browser: both worked. Follows docs/CODE_SIGN_IN.md, and
changes who sends the code: we do, not Neon.

## 1. What it does

1. The email with a sign-in code, and the one with a "Set your password" code,
   come from us, in our words. Nothing in them mentions Neon.
2. Each is saved in `messages`, as every other email is, with the code blanked
   out.
3. When ours cannot be sent, Neon sends its own instead, as it did before. So
   nobody is locked out.

The screens do not change. Neon still checks the code and signs the person in.

## 2. Facts checked (dev, 2026-12-30)

- Neon keeps a code as a row in `neon_auth.verification`, in our own database:
  `identifier` `sign-in-otp-<email>` or `forget-password-otp-<email>`, `value`
  the code's SHA-256 (base64url, no padding), then `:` and the wrong tries so
  far. A row our server wrote signed a test customer in; a wrong code, and the
  right one a second time, were refused.
- `email-otp/check-verification-otp` says whether a code is right **without
  using it up**, for both kinds.
- Neon does not document this. §3 step 4 is what protects us if it changes.
- Amazon SES is in its test mode: it refuses any address not approved with it.
  On dev those people get Neon's email.
- Neon refuses a request that carries no `Origin`.

## 3. Asking for a code

The screens make one call, to our server: **`signIn.sendCode`**
`{ email, type, operationId? }`, `type` being `sign-in` or `password`. It
replaces `signIn.prepare`, and the browser no longer asks Neon for a code.

1. The account is made ready, as `prepare` did (CODE_SIGN_IN §4).
2. It answers `{ ok: true }`, the same for every email. The rest happens after
   the answer, so neither the answer nor the time it takes shows who has an
   account.
3. No account: nothing is sent. A code made less than 30 seconds ago, still
   working and not yet tried wrongly: nothing more is sent; that one stands.
4. A 6-digit code is made and its row written, good for 5 minutes, replacing any
   earlier one. **Neon is asked whether it accepts the code.** If it says no,
   its way of keeping codes has changed: go to step 6.
5. Our email is sent. Done, if Amazon takes it.
6. Otherwise — Amazon refused it, email is not set up, or anything above
   failed — our code is removed and Neon is asked to send its own. The reason is
   in the server's log, and on the email's row in `messages` when there is one.

If Neon cannot be asked in step 4 (busy, not reached), our email goes anyway.
Neon limits how often it can be asked, by the caller's address, and here the
caller is our server for everyone: another reason its email is only the
fallback. An email Amazon accepts and that later bounces is not sent again by Neon.

## 4. The emails

From the organisation's name, as the operation's other emails are.

> **Your code to sign in**
>
> Your code to sign in to Bayside office is 123456.
>
> Enter it on the page where you asked for it. It works once, within 5 minutes.
>
> If you did not ask for it, ignore this email.

"Set your password" is the same, saying "Your code to set your password".

**The operation** is the one in the Runtime's address, and is used only when the
person is a user of it: anyone can type an address. Otherwise — the Console, the
Platform app, an operation that is not theirs — the email names no operation, is
sent as "Fluxus", and its row's `operation_id` is empty. Such rows are in the
database but in no operation's Messages list.

`messages.operation_id` therefore may be empty (migration 0035), as `record_id`
and `entry_id` already may.

## 5. Not in this

- Making the wording an organisation's own.
- A limit on codes beyond the 30 seconds: with the other rate limits
  (PUBLIC_ACCESS §4 D), before production.

## 6. Tests

A code for someone with an account: the row as Neon keeps it, our email with the
code, the saved copy without it, Neon not asked to send. Neon's email instead,
and our row gone, when Amazon refuses, when email is not set up, and when Neon
does not accept the code; ours still sent when Neon cannot be asked. Nothing for
a stranger, and the same answer. No second email within 30 seconds. The
operation named only for its own users. In a browser, by the user: a code
sign-in, and "Set your password".
