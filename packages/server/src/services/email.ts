// The email sender (docs/EMAIL_SERVICE.md 1.4) — the one place SES is named:
// SES v2 `SendEmail` in Sydney, simple content (it carries attachments, so no
// MIME library), the SDK's own retry for three attempts. `sesSender()` reads
// the environment; null when it is not configured. Tests inject a sender, as
// they inject a PDF converter. And SES's reports (Part 2, `applySesEvent`):
// delivered, bounced or complained, onto the row.
//
// The row, the send and the sink are the messages service's (messages.ts) —
// emails and text messages share one table and one way of sending
// (SMS_SERVICE Part 1).

import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import { messages } from '../db/schema';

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

// ── SES's reports (EMAIL_SERVICE Part 2) ──────────────────────────────────────

/** What one report did: changed the row, changed nothing, or found no row. */
export type SesEventOutcome = 'updated' | 'ignored' | 'not-found';

const asRecord = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/**
 * Apply one SES event — what the configuration set publishes to SNS — to the
 * email it is about, found by SES's message id. **Delivery** → `delivered`;
 * **Bounce** → `bounced`, `error` the bounce type and the receiving server's
 * reason; **Complaint** → `complained`; `outcome_at` set. Forwards only:
 * `sent` → any of the three, `delivered` → `bounced` or `complained`, the last
 * two final — a report that would go backwards changes nothing. Other event
 * types change nothing. **No row with that id** is `not-found`: the report can
 * arrive before the send's `sent` is saved, so the route answers 500 and SNS
 * tries again later.
 */
export async function applySesEvent(db: DbOrTx, event: unknown): Promise<SesEventOutcome> {
  const e = asRecord(event);
  // Configuration-set events say `eventType`; identity notifications, `notificationType`.
  const type = text(e.eventType) ?? text(e.notificationType);
  const messageId = text(asRecord(e.mail).messageId);
  // An event type not recorded is nothing to do, whether or not the email is
  // known — never a 500 that SNS would retry for ever (cold test 2026-12-25).
  if (!messageId || (type !== 'Delivery' && type !== 'Bounce' && type !== 'Complaint')) return 'ignored';

  let change: { status: string; from: string[]; error: string | null } | null = null;
  if (type === 'Delivery') {
    change = { status: 'delivered', from: ['sent'], error: null };
  } else if (type === 'Bounce') {
    const bounce = asRecord(e.bounce);
    const recipient = asRecord(Array.isArray(bounce.bouncedRecipients) ? bounce.bouncedRecipients[0] : null);
    const kind = [text(bounce.bounceType), text(bounce.bounceSubType)].filter(Boolean).join('/') || 'Bounce';
    const reason = text(recipient.diagnosticCode) ?? text(recipient.action) ?? text(recipient.status);
    change = { status: 'bounced', from: ['sent', 'delivered'], error: reason ? `${kind}: ${reason}` : kind };
  } else if (type === 'Complaint') {
    const feedback = text(asRecord(e.complaint).complaintFeedbackType);
    change = { status: 'complained', from: ['sent', 'delivered'], error: `Complaint: ${feedback ?? 'marked as spam'}` };
  }

  const byId = and(eq(messages.channel, 'email'), eq(messages.providerMessageId, messageId));
  if (change) {
    const updated = await db
      .update(messages)
      .set({ status: change.status, error: change.error, outcomeAt: sql`now()` })
      .where(and(byId, inArray(messages.status, change.from)))
      .returning({ id: messages.id });
    if (updated.length > 0) return 'updated';
  }
  const [found] = await db.select({ id: messages.id }).from(messages).where(byId).limit(1);
  return found ? 'ignored' : 'not-found';
}
