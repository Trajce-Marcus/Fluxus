// Sending email (docs/EMAIL_SERVICE.md Part 1). Emails work the way files do:
// `services.notify.email` writes a row in `messages` (channel `email` — the
// table every kind of message shares, SMS_SERVICE Part 1), `pending`, on the
// activity's own transaction; the engine puts the row's id on the activity's
// history entry (`system_messages`); saving that entry turns the row `ready`
// (appendHistoryEntry). Only `ready` rows are sent — after the activity's
// transaction commits, in order, without the person waiting.
//
// Three pieces:
//
// - **the sender** — the one place SES is named: SES v2 `SendEmail` in Sydney,
//   simple content (it carries attachments, so no MIME library), the SDK's own
//   retry for three attempts. `sesSender()` reads the environment; null when
//   it is not configured. Tests inject a sender, as they inject a PDF converter.
// - **the send** (`sendReadyEmail`) — a `ready` row → the sender → `sent` or
//   `failed`. Nothing it meets reaches the person who did the activity: the
//   outcome goes on the row, and to the server log when the row cannot take it.
// - **the server's notify sink** (`serverNotifySink`) — what the call does on
//   the server: check the attachments' rows, write the row, put its id on the
//   entry, and register the send for after the commit.

import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { and, eq, sql } from 'drizzle-orm';
import { newRecordId, type EmailRequest, type NotifySink, type RunHandle } from '@fluxus/engine';
import type { Db, DbOrTx } from '../db/client';
import { attachments, messages, operations, orgs } from '../db/schema';
import type { DatabaseStore } from '../databaseStore';
import type { BlobStore } from './blob';

/** The attachments of one email together, at most (EMAIL_SERVICE 1.7). */
export const MAX_EMAIL_ATTACHMENT_BYTES = 25 * 1024 * 1024;

// ── The sender ────────────────────────────────────────────────────────────────

/** An email ready to hand to the provider. */
export interface OutgoingEmail {
  /** The display name the email is sent under — the org's name. */
  fromName: string;
  to: string;
  replyTo: string | null;
  subject: string;
  body: string;
  attachments: { name: string; mime: string; bytes: Uint8Array }[];
}

/** The provider refused the email, or every attempt failed. */
export class EmailSendError extends Error {
  constructor(message: string, readonly attempts: number) {
    super(message);
  }
}

export interface EmailSender {
  /** Hand the email over: the provider's id for it, and the attempts it took. Throws `EmailSendError`. */
  send(email: OutgoingEmail): Promise<{ messageId: string; attempts: number }>;
}

/**
 * `"Name" <address>`, the name encoded when it is not plain ASCII (RFC 2047)
 * and quoted otherwise, so a quote or a comma in an org's name stays in the name.
 */
export function formatFrom(name: string, address: string): string {
  const trimmed = name.trim();
  if (trimmed === '') return address;
  // eslint-disable-next-line no-control-regex
  if (/^[\x20-\x7e]*$/.test(trimmed)) return `"${trimmed.replace(/[\\"]/g, (c) => `\\${c}`)}" <${address}>`;
  return `=?UTF-8?B?${Buffer.from(trimmed, 'utf8').toString('base64')}?= <${address}>`;
}

/** SES in the region the environment names; null when it is not configured. */
export function sesSender(env: NodeJS.ProcessEnv = process.env): EmailSender | null {
  const accessKeyId = env.FLUXUS_SES_ACCESS_KEY_ID;
  const secretAccessKey = env.FLUXUS_SES_SECRET_ACCESS_KEY;
  const region = env.FLUXUS_SES_REGION;
  const from = env.FLUXUS_EMAIL_FROM;
  if (!accessKeyId || !secretAccessKey || !region || !from) return null;
  const configurationSet = env.FLUXUS_SES_CONFIGURATION_SET || undefined;
  // Standard retry mode retries what can succeed on a retry — throttling,
  // network, server errors — never a refusal (EMAIL_SERVICE 1.4).
  const client = new SESv2Client({ region, credentials: { accessKeyId, secretAccessKey }, maxAttempts: 3, retryMode: 'standard' });
  return {
    async send(email) {
      try {
        const out = await client.send(new SendEmailCommand({
          FromEmailAddress: formatFrom(email.fromName, from),
          Destination: { ToAddresses: [email.to] },
          ...(email.replyTo ? { ReplyToAddresses: [email.replyTo] } : {}),
          Content: {
            Simple: {
              Subject: { Data: email.subject, Charset: 'UTF-8' },
              Body: { Text: { Data: email.body, Charset: 'UTF-8' } },
              ...(email.attachments.length > 0
                ? {
                    Attachments: email.attachments.map((a) => ({
                      RawContent: a.bytes,
                      FileName: a.name,
                      ContentType: a.mime,
                      ContentDisposition: 'ATTACHMENT' as const,
                    })),
                  }
                : {}),
            },
          },
          ...(configurationSet ? { ConfigurationSetName: configurationSet } : {}),
        }));
        if (!out.MessageId) throw new EmailSendError('SES accepted the email but gave no message id', out.$metadata.attempts ?? 1);
        return { messageId: out.MessageId, attempts: out.$metadata.attempts ?? 1 };
      } catch (err) {
        if (err instanceof EmailSendError) throw err;
        // The SDK's retry puts the attempts on every error from a request,
        // a network failure included; one raised before any request (bad
        // configuration) carries none — it never reached SES.
        const e = err as { name?: string; message?: string; $metadata?: { attempts?: number } };
        throw new EmailSendError(`${e.name ?? 'Error'}: ${e.message ?? String(err)}`, e.$metadata?.attempts ?? 0);
      }
    },
  };
}

// ── The send ──────────────────────────────────────────────────────────────────

export interface SendDeps {
  /** Not the activity's transaction — that has committed by now. */
  db: Db;
  blob?: BlobStore;
  sender: EmailSender | null;
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The org an operation belongs to, by name — the name its emails go out under. */
async function orgNameOf(db: DbOrTx, operationId: string): Promise<string> {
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

/**
 * Send one email if it is `ready` — anything else was sent, failed, or never
 * saved, and is left alone. Never throws for the email's own sake: the outcome
 * goes on the row.
 */
export async function sendReadyEmail(deps: SendDeps, id: string): Promise<void> {
  const [row] = await deps.db.select().from(messages).where(and(eq(messages.id, id), eq(messages.status, 'ready')));
  if (!row) return;
  try {
    if (!deps.sender) {
      // Local dev without SES, and tests without a fake: the server log, as
      // before the service was built.
      console.log('[notify:email]', row.toAddress, row.subject, row.body);
      await fail(deps.db, id, 'Email is not configured');
      return;
    }

    // Each file read from storage now — the stated exception to files reaching
    // people as links (BLUEPRINT *Files*). One not committed fails the email.
    const files: OutgoingEmail['attachments'] = [];
    if (row.attachmentIds.length > 0) {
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
      const { messageId, attempts } = await deps.sender.send({
        fromName, to: row.toAddress, replyTo: row.replyTo, subject: row.subject ?? '', body: row.body, attachments: files,
      });
      await deps.db
        .update(messages)
        .set({ status: 'sent', sentAt: new Date(), providerMessageId: messageId, attempts, error: null })
        .where(eq(messages.id, id));
    } catch (err) {
      await fail(deps.db, id, errorText(err), err instanceof EmailSendError ? err.attempts : 0);
    }
  } catch (err) {
    // Reading a file, or the database: still the row's to show where it can be.
    try {
      await fail(deps.db, id, errorText(err));
    } catch (inner) {
      console.error(`[email ${id}] could not record the failure: ${errorText(inner)} (cause: ${errorText(err)})`);
    }
  }
}

// Sends still running, so a test (or a process shutting down) can wait for them.
const inFlight = new Set<Promise<void>>();

/** Wait until every send started so far has finished. */
export async function settleEmailSends(): Promise<void> {
  while (inFlight.size > 0) await Promise.all([...inFlight]);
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
  // The activity's emails go one after another, in the order its hooks sent them.
  let chain: Promise<void> = Promise.resolve();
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
      const blank = email.to === '';
      const [row] = await connection
        .insert(messages)
        .values({
          // UUIDv7, as records' and entries' ids: ordered by creation even
          // within one millisecond, so it breaks a tie in `created_at` — which
          // PGlite's clock (milliseconds only) leaves between the messages of
          // one activity.
          id: newRecordId(),
          channel: 'email',
          operationId: deps.operationId,
          recordId: activity.recordId,
          entryId: activity.entryId,
          toAddress: email.to,
          replyTo: email.replyTo,
          subject: email.subject,
          body: email.body,
          attachmentIds: email.attachmentIds,
          status: blank ? 'failed' : 'pending',
          ...(blank ? { error: 'No address to send to' } : {}),
          // The clock, not the column's `now()` — that is the transaction's
          // start, the same for every message of one activity, so their order
          // would be lost (cold test 2026-12-24).
          createdAt: sql`clock_timestamp()`,
        })
        .returning({ id: messages.id });
      activity.addMessage(row.id);
      if (blank) return;

      // After the commit — dropped with everything else if the activity is
      // rolled back. The person's answer never waits for it.
      deps.store.afterCommit(() => {
        const send = chain.then(() => sendReadyEmail(deps, row.id));
        chain = send;
        inFlight.add(send);
        void send.finally(() => inFlight.delete(send));
        deps.waitUntil?.(send);
        return send;
      });
    },
  };
}
