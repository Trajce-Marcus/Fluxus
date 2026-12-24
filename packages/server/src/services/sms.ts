// The SMS sender (docs/SMS_SERVICE.md 2.4) — the one place AWS End User
// Messaging SMS is named: `SendTextMessage` in Sydney, `TRANSACTIONAL`, from
// the configured sender (a number for now, a registered sender ID later), the
// SDK's own retry for three attempts. `awsSmsSender()` reads the environment;
// null when it is not configured. Tests inject a sender.
//
// The row, the send and the sink are the messages service's (messages.ts) —
// a text message works exactly as an email does.

import { PinpointSMSVoiceV2Client, SendTextMessageCommand } from '@aws-sdk/client-pinpoint-sms-voice-v2';

/** A text message ready to hand to the provider. */
export interface OutgoingSms {
  /** `+614…` */
  to: string;
  /** As sent — the org's name already in front (SMS_SERVICE 2.3). */
  body: string;
}

/** The provider refused the text message, or every attempt failed. */
export class SmsSendError extends Error {
  constructor(message: string, readonly attempts: number) {
    super(message);
  }
}

export interface SmsSender {
  /** Hand the text message over: the provider's id for it, and the attempts it took. Throws `SmsSendError`. */
  send(sms: OutgoingSms): Promise<{ messageId: string; attempts: number }>;
}

/**
 * AWS SMS in the region the environment names; null when it is not
 * configured — the four sending variables (SMS_SERVICE 2.4). The
 * configuration set is only for delivery reports, so optional.
 */
export function awsSmsSender(env: NodeJS.ProcessEnv = process.env): SmsSender | null {
  const accessKeyId = env.FLUXUS_SMS_ACCESS_KEY_ID;
  const secretAccessKey = env.FLUXUS_SMS_SECRET_ACCESS_KEY;
  const region = env.FLUXUS_SMS_REGION;
  const sender = env.FLUXUS_SMS_SENDER;
  if (!accessKeyId || !secretAccessKey || !region || !sender) return null;
  const configurationSet = env.FLUXUS_SMS_CONFIGURATION_SET || undefined;
  // Standard retry mode retries what can succeed on a retry — throttling,
  // network, server errors — never a refusal (as EMAIL_SERVICE 1.4).
  const client = new PinpointSMSVoiceV2Client({ region, credentials: { accessKeyId, secretAccessKey }, maxAttempts: 3, retryMode: 'standard' });
  return {
    async send(sms) {
      try {
        const out = await client.send(new SendTextMessageCommand({
          DestinationPhoneNumber: sms.to,
          OriginationIdentity: sender,
          MessageBody: sms.body,
          MessageType: 'TRANSACTIONAL',
          ...(configurationSet ? { ConfigurationSetName: configurationSet } : {}),
        }));
        if (!out.MessageId) throw new SmsSendError('AWS accepted the text message but gave no message id', out.$metadata.attempts ?? 1);
        return { messageId: out.MessageId, attempts: out.$metadata.attempts ?? 1 };
      } catch (err) {
        if (err instanceof SmsSendError) throw err;
        // As for SES: an error from a request carries the attempts; one
        // raised before any request (bad configuration) never reached AWS.
        const e = err as { name?: string; message?: string; $metadata?: { attempts?: number } };
        throw new SmsSendError(`${e.name ?? 'Error'}: ${e.message ?? String(err)}`, e.$metadata?.attempts ?? 0);
      }
    },
  };
}
