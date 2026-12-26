# SMS service — spec

**Status: PARKED 2026-12-25** (the user: email is enough for now; SMS
later). **Built**: Part 1 (by the email build), Part 2 (e622c57), Part 4 (by
the email build). **Not built**: Part 3 (reports — the SNS receiver it
reuses is built: `receiveSnsMessage` in `server/src/services/sns.ts`,
EMAIL_SERVICE Part 2, 90978e7); no cold test yet; **no AWS setup and no live text
message** — stopped at setup because **Australian carriers require a long
code to be registered before it can send** (§6). To resume: the
registration (whose business details — the user's call), then setup, a live
send, Part 3, cold tests. Cold-reviewed once, findings and the user's
answers folded in (2026-12-24); all names (§8) approved. Direction: BLUEPRINT *Documents and email*.
Built on the email service ([EMAIL_SERVICE](EMAIL_SERVICE.md)). **The shared
table (Part 1) is made by the email build's Part 1**, before it is committed;
**Parts 2–4 are built after the email build is finished** (its four parts and
cold tests), so the two builds never touch the same files at once. First user: inspections (which messages, and the portal
links in them, are the solution's — after this is built).

Wording: "the activity" is one doing of an activity, start to save; "activity
history entry" is the saved line it leaves on its record.

## What this adds, in one paragraph

`services.notify.sms` sends a text message through **AWS End User Messaging
SMS in Sydney**, the same account and region as SES. **A text message works
exactly as an email does**: a row written `pending` by the call, its id put on
the activity history entry by the platform, `ready` when that entry is saved,
sent in the background after the activity is saved, the outcome recorded on
the row and updated by AWS's delivery reports. **Emails and text messages
share one table**: the email service's `emails` table becomes `messages`,
with a column saying which kind each row is — so a later kind (web push,
WhatsApp) is a new value in that column, not a new table, list and retention
rule. One-way only: a text message is a notification, carrying a link where
the person should go; replies are not received.

## Rulings this spec rests on

The user's, 2026-12-24:

- **AWS** for SMS.
- **One table** for emails and text messages — not a table per kind; the
  concern is not multiplying tables as kinds are added (web push, WhatsApp).
- **One-way first.** A text message is purely a notification; where the
  person should act, it carries a link (to a portal — the solution's, later),
  rather than asking for a reply such as "YES".
- **SMS is needed**: a web app's push notifications reach only people who
  have opened it and said yes (on an iPhone, also added it to the home
  screen) — never the customer's first contact. Web push may be a later
  kind, for regular users.
- **Email and SMS are built as platform services first**; portals,
  inspection reports and the messages a solution sends come after, at the
  solution level.

## Facts checked

- **`services.notify.sms` does not exist**; calling it is refused at save
  ("Service 'notify' has no function 'sms'",
  `runtime/test/dsl-wiring.test.ts:329-332`). Its docs mentions are the
  `queue services.notify.sms(r.contact, …)` examples in DSL_SPEC:110 and
  GRAMMAR:317, which this spec rewrites; the DSL unit tests use their own
  registries with an `sms(to, message)` of their own. No model can call it,
  so no conversion.
- **The shared notify module** is `engine/src/services/notify.ts` (email
  build, 2026-12-24): engine owns manifest and shape check, hosts own a
  `NotifySink` (`user`, `email`), `RunHandle.addEmail` puts ids on the entry
  under `system_emails`.
- **The `emails` table** as first built (migration 0029, already applied on
  Neon dev): `to_address`, `subject` not null, `ses_message_id`; indexes
  named `emails_*`.
- **AWS End User Messaging SMS supports Australia** with **sender IDs** (a
  name, 3–11 letters and digits) **and long codes** (a number); MMS is not
  supported there. A sender ID needs an **Australian registration with AWS,
  per AWS region**, and is not used until AWS shows it *Complete*
  ([AWS: supported countries](https://docs.aws.amazon.com/sms-voice/latest/userguide/phone-numbers-sms-by-country.html),
  [AWS: Australia registration](https://docs.aws.amazon.com/sms-voice/latest/userguide/registrations-australia.html)).
  A sender ID cannot receive replies.
- **Australia's SMS Sender ID Register (ACMA)** — since 1 July 2026, a
  message whose sender name is not registered is shown as **"Unverified"**,
  grouped in one "Unverified" thread on the phone; ACMA's latest notice says
  such messages are labelled rather than blocked, with no registration
  cut-off, but its industry rules page speaks of blocking — **the current
  position is to confirm at setup**. ACMA's register covers sender names
  only — **but AWS's console says Australian carriers require every long
  code (a number) to be registered too**; it stays pending, unable to send,
  until done (found at setup, 2026-12-25 — an earlier line here said a
  number needs no registration, which was wrong)
  ([ACMA register](https://www.acma.gov.au/sms-sender-id-register),
  [ACMA: register goes live](https://www.acma.gov.au/articles/2026-06/sms-sender-id-register-goes-live-help-protect-australians-scams)).
- **Not checked**: Australian price per message; that delivery reports are
  given for Australian numbers; the sandbox and spending limit rules — **to
  confirm at setup** (§6).

## Part 1 — One table for messages

**Done inside the email build's Part 1**, committed 956eaa0 (the user,
2026-12-24) — nothing had been sent, so no saved activity history entry held
`system_emails`. No change in behaviour; email works as before. Recorded here
so the SMS parts can rely on it; EMAIL_SERVICE carries the names from then on.

| Was | Becomes |
| --- | --- |
| table `emails` | **`messages`** |
| — | **`channel`** text not null, `'email'` or `'sms'`; existing rows `'email'` |
| `subject` not null | nullable (a text message has none) |
| `ses_message_id` | **`provider_message_id`** (SES's id for an email, AWS SMS's for a text message) |
| indexes `emails_*` | `messages_*` |
| entry key `system_emails` | **`system_messages`** — every message's id, in the order sent, whatever its kind |
| `RunHandle.addEmail(id)` | `addMessage(id)` |
| routes `emails.forRecord`, `emails.list` | `messages.forRecord`, `messages.list` |
| workbench and Console "Emails" | "Messages", with a column for the kind |

- `reply_to` and `attachment_ids` stay, empty for a text message.
- Migrations: 0029 creates `emails` (already applied on Neon dev, so kept);
  **0030 renames it to `messages`** and makes the changes above (the user's
  ruling). On Neon the not-null constraints keep their `emails_*` names —
  cosmetic.

## Part 2 — The call, the row, the send

### 2.1 The call

```
services.notify.sms({
  to: job.customer_mobile,
  body: 'Your inspection is booked for Tue 3 Feb. Details: ' + link
})
```

**One argument, a map**, keys declared with `mapKeys` and checked at model
save, as for email — a later key (none planned) adds without breaking calls.

| Key | Required | Is |
| --- | --- | --- |
| `to` | yes | one mobile number, as text |
| `body` | yes | plain text |

Parameter name `sms` (`sms(sms) takes 1 argument`). **In an after hook,
without `queue`** — `neverQueued` with the reason "services.notify.sms is sent
once the activity is saved, by itself — call it without queue"; `takesRun`.

- **Fails the hook**: not a map; an unknown key; `to` given but not text (a
  number field loses the leading 0 — a mistake in the model, found the first
  time it runs; the user, 2026-12-24, as email); `body` missing, not text,
  blank, or over the limit (2.5).
- **Goes on the row** (written `failed`, never sent): `to` blank or null —
  "No mobile number to send to"; `to` not an Australian mobile — "Not an
  Australian mobile number: <as given>". A record lacking a number never
  stops an activity, as for email.

### 2.2 The number

**The engine checks it** (shape check, same on every host) and hands the host
an `SmsRequest`: `{ to, number, body }` — `to` as given, trimmed (`''` when
blank or null); `number` the mobile in `+614…` form, or null when blank or not
an Australian mobile. The server writes a null-`number` row as `failed` with
the reason in 2.1.

- Removed first: spaces, dashes, dots, brackets.
- Then accepted, all becoming `+614` and 8 digits: `04` + 8 digits;
  `614` + 8 digits; `+614` + 8 digits; `00614` + 8 digits.
- Anything else — wrong length, a landline, another country — is not an
  Australian mobile.

The row's `to_address` holds `number` when there is one, so rows can be
searched one way; otherwise `to` as given (blank stays blank).

### 2.3 The row

A `messages` row, `channel` `'sms'`, written inside the activity's
transaction; same statuses and rules as email (EMAIL_SERVICE 1.2–1.3): only
`ready` rows are sent; saving the entry turns `pending` → `ready`.
`subject`, `reply_to` null; `attachment_ids` empty.

**`body` holds the text as sent — the org's name already in front** (2.4).
The server sink adds it when it writes the row, so the lists show exactly
what the person received, and renaming the org later changes no saved
message.

| Status | For a text message |
| --- | --- |
| `pending`, `ready`, `failed` | as email |
| `sent` | AWS accepted it |
| `delivered` | the phone network reports it reached the phone |
| `bounced` | the phone network reports it was not delivered (unreachable, blocked, expired, invalid) — the reason in `error` |

`complained` is email-only.

### 2.4 The send

As email (EMAIL_SERVICE 1.4): after the activity commits, through the same
`waitUntil` path and guarded `commit()`; the person never waits for it, and a
failure never reaches them.

- **The send picks the sender by the row's `channel`**: `email` → SES,
  `sms` → AWS SMS. Today's send path (`server/src/services/email.ts`) reads
  `subject` and calls SES for every `ready` row; it becomes one path for
  messages with a sender per channel, and the after-commit chain and the
  test helper that waits for sends (email-named today) cover both.
- **`SendTextMessage`**, `@aws-sdk/client-pinpoint-sms-voice-v2`, region
  `ap-southeast-2`, with a configuration set so AWS reports events (Part 3).
- **Message type `TRANSACTIONAL`.**
- **From**: the configured sender (`FLUXUS_SMS_SENDER` — a registered sender
  ID such as "Fluxus", or a number; §6).
- **The org's name goes first**: `<org name>: <body>` — written into the
  row's `body` by the server sink (2.3); the send sends `body` unchanged. A
  script cannot name its org (BLUEPRINT rule 3), and one Fluxus sender would
  otherwise leave the person not knowing who wrote — the email service puts
  the org's name in the From for the same reason. The org's, not the
  operation's (the user, 2026-12-24), matching email.
- **Three attempts** by the SDK's retry, counted as for email.
- **Accepted** → `sent`, `sent_at`, `provider_message_id`. **Not** →
  `failed`, the error in `error`.

**Not configured** — any of `FLUXUS_SMS_ACCESS_KEY_ID`,
`FLUXUS_SMS_SECRET_ACCESS_KEY`, `FLUXUS_SMS_REGION`, `FLUXUS_SMS_SENDER`
missing (the configuration set and topic are only for reports, so optional —
as email): `failed`, "SMS is not configured", and the message goes to the
server log. Tests inject a sender.

**In-memory hosts** (workbench, runtime): the sink's `sms` writes to the
notification centre log, as `email` does; nothing sent, no row.

### 2.5 Limits

- **The script's body at most 300 characters** (the user, 2026-12-24 —
  real messages should be much shorter). Counted as the person reads them (an
  emoji is one), checked by the engine, **the org's name not counted** — the
  engine does not know it. A longer body fails the hook.
- **Cost**: each part of a text message is charged. 160 plain characters fit
  one part; **one character outside the plain set** (an em-dash, curly quotes,
  an emoji, an accented name) **drops a part to 70**, so a 300-character body
  can cost five parts. Accepted for now; seen on the AWS bill.
- **Australian mobiles only** (2.2).
- **One number** in `to`.

## Part 3 — Reports from AWS

As SES (EMAIL_SERVICE Part 2): the configuration set sends text-message
events to an **SNS topic in Sydney**, which posts them to the server.

- **`POST /sms/events`**, beside `/ses/events`, using the same SNS signature
  check and subscription confirmation (for `FLUXUS_SMS_TOPIC_ARN`).
- **Events update the row by `provider_message_id`** (and `channel` `'sms'`):
  delivered → `delivered`; the not-delivered events → `bounced`, the event
  type in `error`. Other events (accepted by the carrier, queued) are ignored.
  AWS's exact event names are **to confirm at build**.
- **Order**: `sent` → `delivered` or `bounced`; **both final** for a text
  message (unlike email, where a delivered email can still bounce or be
  complained about). `outcome_at` set.
- **Unknown ids** as SES: an unknown id answers 500 so SNS retries.

## Part 4 — Shown with emails

**Done by the email build's Parts 3–4** (checked 2026-12-24, after SMS
Part 2): both lists already label `sms` as "Text", show the body's start
where there is no subject, and leave reply-to and attachments off when
empty; nothing was added here.

The workbench record view's and the Console's Messages lists (Part 1) show
text messages beside emails: when, kind, to, subject (email) or the start of
the body (text message), status. Opening a text message shows its body as
sent and, when it failed or bounced, why. An activity history entry with
`system_messages` shows "N messages".

## 5. Time and failure

As email: the person waits for one insert; the send runs after the answer; a
failed send never undoes the activity.

## 6. Setup (DEPLOYMENT.md gains these)

- AWS End User Messaging SMS in `ap-southeast-2`. **For now: the sandbox**,
  with the user's own mobile verified as a destination. **Before customers**:
  production access, and a spending limit raised to fit.
- **The sender for testing: a number** (the user, 2026-12-24). **It must be
  registered first** — Australian carriers require every long code to be,
  through a form in the AWS console whose business details go to the
  carriers; the number stays pending until that is complete (found
  2026-12-25; how long it takes is not known). **Whose business details**
  (the user's, a company's, Fluxus's — Fluxus has no company or domain yet)
  is the user's call. **The sandbox's verified destination needs that number
  first**: AWS sends the verification code from an active Australian
  origination identity, and simulator numbers cannot verify
  ([AWS](https://docs.aws.amazon.com/sms-voice/latest/userguide/verify-destination-phone-number.html));
  the console may offer no "add destination" until then — the AWS CLI does
  it (`create-verified-destination-number`,
  `send-destination-number-verification-code`, `verify-destination-number`).
  **Before customers**, a **sender ID** ("Fluxus"), registered with AWS for
  Australia and on ACMA's register, may replace the number to show a name.
  The code works with either.
- **Setup notes from 2026-12-25**: the number's resource policy (Pinpoint
  campaigns, SNS) is not needed — the server calls AWS SMS directly; no
  "transactional" choice appears in the console, and none is needed — each
  message is sent `TRANSACTIONAL`. The console's **Notify** (AWS-managed
  numbers, pre-approved templates) is a different product, not checked; our
  bodies are free text.
- **Per environment** (dev, prod): a configuration set with an SNS event
  destination, and an SNS topic with an HTTPS subscription to that server's
  `/sms/events`.
- An IAM user allowed only `sms-voice:SendTextMessage`.
- Server variables: `FLUXUS_SMS_ACCESS_KEY_ID`,
  `FLUXUS_SMS_SECRET_ACCESS_KEY`, `FLUXUS_SMS_REGION`,
  `FLUXUS_SMS_CONFIGURATION_SET`, `FLUXUS_SMS_TOPIC_ARN`, `FLUXUS_SMS_SENDER`.
- To confirm: the price per Australian message; delivery reports for
  Australian numbers; ACMA's current position on unregistered names.

## 7. Changes by package, by part

| Part | dsl | engine | server | workbench / runtime / console | docs |
| --- | --- | --- | --- | --- | --- |
| 1 | *(done by the email build)* | `addMessage`, `system_messages` | migration 0030 renames `emails` → `messages`; store, sender | lists titled "Messages" | EMAIL_SERVICE; SPECs it touches; BLUEPRINT rule 1 |
| 2 | test registries' `sms(to, message)` (`script-validator.test.ts`, `script.test.ts`, `waiting.test.ts`) left as test-only, or aligned — builder's call | `notify.sms` in the shared module + shape and number check, `SmsRequest`; `NotifySink.sms` | server sink `sms` (org-name prefix, row); one send path picking the sender by `channel`; AWS SMS sender | in-memory sinks log `sms`; `runtime/test/dsl-wiring.test.ts:329-332` (expects "no function 'sms'") rewritten | DSL_SPEC 110 and GRAMMAR 317 examples (`queue services.notify.sms(…)` → the map call, no `queue`); engine, server SPECs; DEPLOYMENT |
| 3 | — | — | `/sms/events` | — | server SPEC; DEPLOYMENT |
| 4 | — | — | the `messages.*` routes (built by EMAIL Parts 3–4) return both kinds | lists show text messages | workbench, console SPECs |

Each part: build, tests, its SPECs in the same commit. Cold review before
Part 2; cold tests after Part 3 and Part 4.

## 8. Names

**Approved by the user, 2026-12-24** (the shared table): table **`messages`**;
column **`channel`** with values **`email`**, **`sms`**;
**`provider_message_id`**; entry key **`system_messages`**; `addMessage`;
routes `messages.forRecord`, `messages.list`.

**Then approved, the same day**:

- The spec file `SMS_SERVICE.md`; `services.notify.sms`, its keys `to`,
  `body`, its parameter `sms`.
- `/sms/events`.
- Status **`bounced`** reused for a text message not delivered (rather than a
  new status).
- The environment variables in §6.

## 9. Decided while writing — check these

**Answered by the user after the cold review** (2026-12-24): body limit 300
characters, real messages much shorter (2.5); the **org's** name in front,
not the operation's (2.4); a `to` that is not text fails the hook (2.1); SMS
counts as configured only with the four sending variables (2.4); testing
from a number (§6).

Claude's calls, not discussed:

- **SMS Parts 2–4 built after the email build finishes** (Part 1 inside it).
- **Australian mobiles only**, the accepted forms in 2.2.
- **The org's name written into the row's `body`** when the row is written,
  so the row holds the text as sent (2.3).
- **The org's name not counted in the 300** — the engine cannot know it (2.5).
- **`TRANSACTIONAL`** message type (2.4).
- **A blank or wrong number goes on the row**, never fails the activity (2.1).
- **Delivered and bounced both final** for a text message (Part 3).
- **Separate AWS credentials for SMS** (§6), not shared with SES — each IAM
  user allowed one thing.

## As built — Part 2 (2026-12-24)

- **Server files**: `services/email.ts` now holds only the SES sender;
  `services/sms.ts` the AWS SMS sender (`awsSmsSender`, `SmsSendError`); the
  send and the sink moved to **`services/messages.ts`** —
  `sendReadyMessage` picks the sender by `channel` (an unknown channel →
  `failed`, "No sender for '<channel>'"), `settleMessageSends` replaces
  `settleEmailSends`. One chain per activity carries its emails and text
  messages in the order sent.
- **SDK**: `@aws-sdk/client-pinpoint-sms-voice-v2` pinned to 3.1090.0, the
  SES client's version, so it shares the AWS core packages (npm placed it
  under `packages/server/node_modules`). Bundle `api/index.mjs` 3.3 MB →
  3.6 MB.
- **The org's name** is read on the activity's connection when the row is
  written; a blank org name adds nothing (no stray `: `).
- **Characters** are counted as code points (`[...body].length`).
- **The DSL unit tests' own `sms(to, message)`** registries are left as they
  are — test-only fixtures, not the real manifest.
- **The runtime's notification centre** labelled every non-email entry
  "In-app"; a text message now shows as "Text <number>".
- **Not yet done**: no live text message sent (no AWS SMS setup yet).

## Not in this spec

- **Replies (two-way).** A reply is an outside event starting something —
  the automation direction (BLUEPRINT), not built. Needs a number, not a
  sender ID.
- **Opt-out handling** ("reply STOP"). Whether notifications of this kind
  need one under Australian law is **to check before customers** — not
  checked.
- **Per-org sender names** — later, like per-org email domains.
- **Web push, WhatsApp** — later kinds in the same table.
- **Retention** — with emails' (EMAIL_SERVICE *Not in this spec*).
- **International numbers.**
