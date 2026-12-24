# SMS service — spec

**Status: DRAFT 2026-12-24.** Nothing built, not yet cold-reviewed; all
names (§8) approved. Direction: BLUEPRINT *Documents and email*.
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
  `runtime/test/dsl-wiring.test.ts:329-332`). Its only mention is the
  `queue services.notify.sms(r.contact, …)` example in DSL_SPEC:110, which
  this spec rewrites. No model can call it, so no conversion.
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
  position is to confirm at setup**. Messages sent from a phone number need
  no registration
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

- **Fails the hook**: not a map; an unknown key; `body` missing, not text,
  blank, or over the limit (2.5).
- **Goes on the row** (written `failed`, never sent): `to` blank — "No mobile
  number to send to"; `to` not an Australian mobile — "Not an Australian
  mobile number: <as given>". A record lacking a number never stops an
  activity, as for email.

### 2.2 The number

Spaces, dashes and brackets removed; `04xxxxxxxx` → `+614xxxxxxxx`;
`614…` → `+614…`; `+614xxxxxxxx` kept. Anything else is refused onto the row
(2.1). The row's `to_address` holds the number as sent (`+614…`), so it can be
searched one way.

### 2.3 The row

A `messages` row, `channel` `'sms'`, written inside the activity's
transaction; same statuses and rules as email (EMAIL_SERVICE 1.2–1.3): only
`ready` rows are sent; saving the entry turns `pending` → `ready`.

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

- **`SendTextMessage`**, `@aws-sdk/client-pinpoint-sms-voice-v2`, region
  `ap-southeast-2`, with a configuration set so AWS reports events (Part 3).
- **Message type `TRANSACTIONAL`.**
- **From**: the configured sender (`FLUXUS_SMS_SENDER` — a registered sender
  ID such as "Fluxus", or a number; §6).
- **The org's name goes first in the body**: `<org name>: <body>`. A
  script cannot name its org (BLUEPRINT rule 3), and one Fluxus sender would
  otherwise leave the person not knowing who wrote — the email service puts
  the org's name in the From for the same reason.
- **Three attempts** by the SDK's retry, counted as for email.
- **Accepted** → `sent`, `sent_at`, `provider_message_id`. **Not** →
  `failed`, the error in `error`.

**Not configured** (no `FLUXUS_SMS_*` variables): `failed`, "SMS is not
configured", and the message goes to the server log.

**In-memory hosts** (workbench, runtime): the sink's `sms` writes to the
notification centre log, as `email` does; nothing sent, no row.

### 2.5 Limits

- **Body at most 300 characters**, the org's name included — two text
  messages' worth when plain; each part is charged. A longer body fails the
  hook.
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
- **Order and unknown ids** as SES: never backwards; an unknown id answers
  500 so SNS retries.

## Part 4 — Shown with emails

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
- **The sender — the user's choice at setup**: a **sender ID** ("Fluxus"),
  registered with AWS for Australia (weeks) and on ACMA's register, shows a
  name; a **number** needs neither registration and shows a number. The spec
  works with either.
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
| 2 | — | `notify.sms` in the shared module + shape and number check; `NotifySink.sms` | server sink `sms`; AWS SMS sender | in-memory sinks log `sms` | DSL_SPEC (110, notify); engine, server SPECs; DEPLOYMENT |
| 3 | — | — | `/sms/events` | — | server SPEC; DEPLOYMENT |
| 4 | — | — | routes return both kinds | lists show text messages | workbench, console SPECs |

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

Claude's calls, not discussed:

- **SMS Parts 2–4 built after the email build finishes** (Part 1 inside it).
- **Australian mobiles only**, local form turned into `+614…` (2.2).
- **The org's name prefixed to the body by the platform** (2.4).
- **Body at most 300 characters** (2.5).
- **`TRANSACTIONAL`** message type (2.4).
- **A blank or wrong number goes on the row**, never fails the activity (2.1).
- **Separate AWS credentials for SMS** (§6), not shared with SES — each IAM
  user allowed one thing.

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
