// Sending messages — emails (docs/EMAIL_SERVICE.md Part 1) and text messages
// (docs/SMS_SERVICE.md Part 2), which work the same way and share one table.
// Messages work the way files do: `services.notify.email` / `.sms` writes a
// row in `messages`, `pending`, on the activity's own transaction; the engine
// puts the row's id on the activity's history entry (`system_messages`);
// saving that entry turns the row `ready` (appendHistoryEntry). Only `ready`
// rows are sent — after the activity's transaction commits, in order, without
// the person waiting.
//
// Two pieces here; the providers sit behind a sender each (email.ts: SES,
// sms.ts: AWS SMS):
//
// - **the send** (`sendReadyMessage`) — a `ready` row → the sender its
//   `channel` names → `sent` or `failed`. Nothing it meets reaches the person
//   who did the activity: the outcome goes on the row, and to the server log
//   when the row cannot take it.
// - **the server's notify sink** (`serverNotifySink`) — what the calls do on
//   the server: check, write the row, put its id on the entry, and register
//   the send for after the commit.

import { and, eq, sql } from 'drizzle-orm';
import { newRecordId, type EmailRequest, type NotifySink, type RunHandle, type SmsRequest } from '@fluxus/engine';
import type { Db, DbOrTx } from '../db/client';
import { safeFailure } from '../db/errors';
import { attachments, messages, operations, orgs } from '../db/schema';
import type { DatabaseStore } from '../databaseStore';
import type { BlobStore } from './blob';
import { MAX_EMAIL_ATTACHMENT_BYTES, type EmailSender, type OutgoingEmail } from './email';
import type { SmsSender } from './sms';

// ── The send ──────────────────────────────────────────────────────────────────

export interface SendDeps {
  /** Not the activity's transaction — that has committed by now. */
  db: Db;
  blob?: BlobStore;
  /** Null when SES is not configured. */
  emailSender: EmailSender | null;
  /** Null when AWS SMS is not configured. */
  smsSender: SmsSender | null;
}

type MessageRow = typeof messages.$inferSelect;

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The attempts a sender's error carries (both senders' errors do); 0 when none. */
const attemptsOf = (err: unknown) => {
  const attempts = (err as { attempts?: unknown } | null)?.attempts;
  return typeof attempts === 'number' ? attempts : 0;
};

/** The org an operation belongs to, by name — the name its messages go out
 *  under. An email about no operation is the platform's own. */
async function orgNameOf(db: DbOrTx, operationId: string | null): Promise<string> {
  if (operationId === null) return 'Fluxus';
  const rows = await db
    .select({ name: orgs.name })
    .from(operations)
    .innerJoin(orgs, eq(orgs.id, operations.orgId))
    .where(eq(operations.id, operationId));
  return rows[0]?.name ?? '';
}

async function fail(db: DbOrTx, id: string, error: string, attempts = 0): Promise<void> {
  await db.update(messages).set({ status: 'failed', error, attempts }).where(eq(messages.id, id));
}

async function sent(db: DbOrTx, id: string, out: { messageId: string; attempts: number }): Promise<void> {
  await db
    .update(messages)
    .set({ status: 'sent', sentAt: new Date(), providerMessageId: out.messageId, attempts: out.attempts, error: null })
    .where(eq(messages.id, id));
}

/** An email: its files read from storage now, then SES. `body` is what is
 *  sent; everything kept or logged is the row's own, which for a platform
 *  email has the code or link blanked out. */
async function sendEmail(deps: SendDeps, row: MessageRow, body: string): Promise<void> {
  const id = row.id;
  if (!deps.emailSender) {
    // Local dev without SES, and tests without a fake: the server log, as
    // before the service was built.
    console.log('[notify:email]', row.toAddress, row.subject, row.body);
    await fail(deps.db, id, 'Email is not configured');
    return;
  }

  // Each file read from storage now — the stated exception to files reaching
  // people as links (BLUEPRINT *Files*). One not committed fails the email.
  const files: OutgoingEmail['attachments'] = [];
  if (row.attachmentIds.length > 0 && row.operationId !== null) {
    const rows = await deps.db
      .select()
      .from(attachments)
      .where(and(eq(attachments.operationId, row.operationId), sql`${attachments.id}::text IN (SELECT jsonb_array_elements_text(${JSON.stringify(row.attachmentIds)}::jsonb))`));
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const attachmentId of row.attachmentIds) {
      const file = byId.get(attachmentId);
      if (!file) return await fail(deps.db, id, 'An attachment no longer exists');
      if (file.status !== 'committed') return await fail(deps.db, id, `${file.name} was not saved`);
      if (!deps.blob?.configured) return await fail(deps.db, id, 'File storage is not configured');
      const read = await deps.blob.read(file.storageKey, MAX_EMAIL_ATTACHMENT_BYTES);
      if (!read?.bytes) return await fail(deps.db, id, read ? `${file.name} is too large to attach` : `${file.name} is missing from storage`);
      files.push({ name: file.name, mime: file.mime, bytes: read.bytes });
    }
  }

  const fromName = await orgNameOf(deps.db, row.operationId);
  try {
    await sent(deps.db, id, await deps.emailSender.send({
      fromName, to: row.toAddress, replyTo: row.replyTo, subject: row.subject ?? '', body, attachments: files,
    }));
  } catch (err) {
    await fail(deps.db, id, errorText(err), attemptsOf(err));
  }
}

/** A text message: the body as written on the row (the org's name already in front), then AWS SMS. */
async function sendSms(deps: SendDeps, row: MessageRow): Promise<void> {
  const id = row.id;
  if (!deps.smsSender) {
    console.log('[notify:sms]', row.toAddress, row.body);
    await fail(deps.db, id, 'SMS is not configured');
    return;
  }
  try {
    await sent(deps.db, id, await deps.smsSender.send({ to: row.toAddress, body: row.body }));
  } catch (err) {
    await fail(deps.db, id, errorText(err), attemptsOf(err));
  }
}

/**
 * Send one message if it is `ready` — anything else was sent, failed, or
 * never saved, and is left alone — through the sender its `channel` names.
 * Never throws for the message's own sake: the outcome goes on the row.
 */
export async function sendReadyMessage(deps: SendDeps, id: string, override?: { body: string }): Promise<void> {
  const [row] = await deps.db.select().from(messages).where(and(eq(messages.id, id), eq(messages.status, 'ready')));
  if (!row) return;
  try {
    if (row.channel === 'sms') await sendSms(deps, row);
    else if (row.channel === 'email') await sendEmail(deps, row, override?.body ?? row.body);
    else await fail(deps.db, id, `No sender for '${row.channel}'`);
  } catch (err) {
    // Reading a file, or the database: still the row's to show where it can be.
    try {
      await fail(deps.db, id, errorText(safeFailure(err)));
    } catch (inner) {
      console.error(`[message ${id}] could not record the failure: ${errorText(inner)} (cause: ${errorText(err)})`);
    }
  }
}

// Sends still running, so a test (or a process shutting down) can wait for them.
const inFlight = new Set<Promise<void>>();

/** Wait until every send started so far has finished. */
export async function settleMessageSends(): Promise<void> {
  while (inFlight.size > 0) await Promise.all([...inFlight]);
}

/** What sending after the answer takes, besides the send itself. */
export type BackgroundDeps = SendDeps & { waitUntil?: (promise: Promise<unknown>) => void };

/** Let work that sends a message run on after the answer. It must not throw. */
export function inBackground(deps: BackgroundDeps, work: Promise<void>): void {
  inFlight.add(work);
  void work.finally(() => inFlight.delete(work));
  deps.waitUntil?.(work);
}

interface PlatformEmail {
  operationId: string | null;
  recordId: string | null;
  to: string;
  subject: string;
  body: string;
  storedBody: string;
}

/**
 * An email the platform sends itself, not an activity (PUBLIC_ACCESS §8.2):
 * the one-time code, "not available", the magic link. Written `ready` — no
 * history entry, so `entry_id` empty, and `record_id` empty unless it is
 * about one — with `storedBody` (the code or link blanked out) on the row;
 * the send is given `body`. Sent at once, without the caller waiting.
 * Answers the row's id.
 */
export async function sendPlatformEmail(deps: BackgroundDeps, email: PlatformEmail): Promise<string> {
  const id = await writePlatformEmail(deps.db, email);
  inBackground(deps, sendReadyMessage(deps, id, { body: email.body }));
  return id;
}

/** The same, waiting for the send: whether the provider took the email. */
export async function sendPlatformEmailNow(deps: SendDeps, email: PlatformEmail): Promise<boolean> {
  const id = await writePlatformEmail(deps.db, email);
  await sendReadyMessage(deps, id, { body: email.body });
  // Not `sent`: the provider's report may have come already.
  const [row] = await deps.db.select({ providerMessageId: messages.providerMessageId }).from(messages).where(eq(messages.id, id));
  return row?.providerMessageId != null;
}

async function writePlatformEmail(db: Db, email: PlatformEmail): Promise<string> {
  const [row] = await db
    .insert(messages)
    .values({
      id: newRecordId(),
      channel: 'email',
      operationId: email.operationId,
      recordId: email.recordId,
      entryId: null,
      toAddress: email.to,
      subject: email.subject,
      body: email.storedBody,
      status: 'ready',
      createdAt: sql`clock_timestamp()`,
    })
    .returning({ id: messages.id });
  return row.id;
}

// ── The server's notify sink ──────────────────────────────────────────────────

export interface ServerNotifyDeps extends SendDeps {
  operationId: string;
  /** The activity's store: its connection is the activity's transaction, and its commit starts the sends. */
  store: DatabaseStore;
  /** Where `notify.user` messages go. */
  user: (message: string) => void;
  /** Keeps the function alive after the answer while a send runs (Vercel); absent elsewhere. */
  waitUntil?: (promise: Promise<unknown>) => void;
}

export function serverNotifySink(deps: ServerNotifyDeps): NotifySink {
  // The activity's messages go one after another, in the order its hooks sent them.
  let chain: Promise<void> = Promise.resolve();

  /** Write the row on the activity's transaction, put its id on the entry, and send it after the commit. */
  const write = async (
    activity: RunHandle,
    values: Pick<typeof messages.$inferInsert, 'channel' | 'toAddress' | 'replyTo' | 'subject' | 'body' | 'attachmentIds'>,
    problem: string | null,
  ) => {
    const [row] = await deps.store.connection
      .insert(messages)
      .values({
        // UUIDv7, as records' and entries' ids: ordered by creation even
        // within one millisecond, so it breaks a tie in `created_at` — which
        // PGlite's clock (milliseconds only) leaves between the messages of
        // one activity.
        id: newRecordId(),
        operationId: deps.operationId,
        recordId: activity.recordId,
        entryId: activity.entryId,
        ...values,
        status: problem ? 'failed' : 'pending',
        ...(problem ? { error: problem } : {}),
        // The clock, not the column's `now()` — that is the transaction's
        // start, the same for every message of one activity, so their order
        // would be lost (cold test 2026-12-24).
        createdAt: sql`clock_timestamp()`,
      })
      .returning({ id: messages.id });
    activity.addMessage(row.id);
    if (problem) return;

    // After the commit — dropped with everything else if the activity is
    // rolled back. The person's answer never waits for it.
    deps.store.afterCommit(() => {
      const send = chain.then(() => sendReadyMessage(deps, row.id));
      chain = send;
      inFlight.add(send);
      void send.finally(() => inFlight.delete(send));
      deps.waitUntil?.(send);
      return send;
    });
  };

  return {
    user: deps.user,

    email: async (email: EmailRequest, activity: RunHandle | undefined) => {
      if (!activity) throw new Error('services.notify.email is sent by an activity — call it in its after hook');
      const connection = deps.store.connection;

      // Each attachment is a file of this operation; together within the limit.
      if (email.attachmentIds.length > 0) {
        const rows = await connection
          .select({ id: attachments.id, size: attachments.size })
          .from(attachments)
          .where(and(eq(attachments.operationId, deps.operationId), sql`${attachments.id}::text IN (SELECT jsonb_array_elements_text(${JSON.stringify(email.attachmentIds)}::jsonb))`));
        const found = new Map(rows.map((r) => [r.id, r.size]));
        email.attachmentIds.forEach((attachmentId, i) => {
          if (!found.has(attachmentId)) throw new Error(`services.notify.email: attachment ${i + 1} is not a file of this operation`);
        });
        const total = email.attachmentIds.reduce((sum, attachmentId) => sum + (found.get(attachmentId) ?? 0), 0);
        if (total > MAX_EMAIL_ATTACHMENT_BYTES) {
          throw new Error(`services.notify.email: the attachments come to more than ${MAX_EMAIL_ATTACHMENT_BYTES / (1024 * 1024)} MB`);
        }
      }

      // A blank address is the record's problem, not the script's: the row
      // says so and is never sent, and the activity goes on.
      await write(activity, {
        channel: 'email',
        toAddress: email.to,
        replyTo: email.replyTo,
        subject: email.subject,
        body: email.body,
        attachmentIds: email.attachmentIds,
      }, email.to === '' ? 'No address to send to' : null);
    },

    sms: async (sms: SmsRequest, activity: RunHandle | undefined) => {
      if (!activity) throw new Error('services.notify.sms is sent by an activity — call it in its after hook');
      // The org's name in front, written into the row so it holds the text as
      // sent (SMS_SERVICE 2.3) — a script cannot name its org.
      const orgName = (await orgNameOf(deps.store.connection, deps.operationId)).trim();
      const body = orgName === '' ? sms.body : `${orgName}: ${sms.body}`;
      // A blank or wrong number is the record's problem, not the script's.
      const problem = sms.to === ''
        ? 'No mobile number to send to'
        : sms.number === null ? `Not an Australian mobile number: ${sms.to}` : null;
      await write(activity, {
        channel: 'sms',
        toAddress: sms.number ?? sms.to,
        replyTo: null,
        subject: null,
        body,
        attachmentIds: [],
      }, problem);
    },
  };
}
