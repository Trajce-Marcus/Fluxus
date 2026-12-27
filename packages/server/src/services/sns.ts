// Receiving from Amazon SNS (EMAIL_SERVICE Part 2) — one function any topic
// uses: SES's reports now (`/ses/events`), AWS SMS's later (SMS_SERVICE Part 3).
//
// `receiveSnsMessage(body, topicArn)`, in order:
// 1. **the signature** — checked before anything in the body is trusted, by
//    AWS's own validator (`sns-validator`): the signing certificate must come
//    from an SNS host, and the message must verify against it (signature
//    versions 1 and 2). A failure is `SnsRefused` — the route answers 403;
// 2. **the topic** — only the one this route was set up for; any other is
//    refused the same way, so a subscription to someone else's topic, or a
//    message from one, gets nowhere;
// 3. **the kind** — a subscription confirmation is confirmed by fetching its
//    `SubscribeURL` (signed, so it is SNS's), and an unsubscribe confirmation
//    is acknowledged; neither has anything for the caller (null). A
//    notification answers its `Message`, parsed from JSON — or null, logged,
//    when it is not JSON: the message is genuine, just nothing to act on.
//    `SnsRefused` (403) means only a bad signature or another topic.
//
// The check and the confirmation can be swapped for tests (`SnsDeps`).
//
// The reference below loads the validator's types wherever this file is
// compiled — packages that reach server code through imports (page-runtime,
// the apps) do not include the server's `src/types`.
/// <reference path="../types/sns-validator.d.ts" />

import MessageValidator from 'sns-validator';

export interface SnsMessage {
  Type: string;
  TopicArn: string;
  MessageId: string;
  Message: string;
  SubscribeURL?: string;
}

/** The message's signature did not verify, or it is for another topic. */
export class SnsRefused extends Error {}

export interface SnsDeps {
  /** Check the signature: the message as verified, or a throw. */
  verify?: (body: string) => Promise<SnsMessage>;
  /** Confirm a subscription by fetching its `SubscribeURL`. */
  confirm?: (subscribeUrl: string) => Promise<void>;
}

// One validator for the process: it keeps the certificates it has fetched.
const validator = new MessageValidator();

export function verifySnsSignature(body: string): Promise<SnsMessage> {
  return new Promise((resolve, reject) => {
    validator.validate(body, (err, message) => {
      if (err || !message) reject(new SnsRefused(`SNS signature check failed: ${err?.message ?? 'no message'}`));
      else resolve(message as unknown as SnsMessage);
    });
  });
}

export async function confirmSnsSubscription(subscribeUrl: string): Promise<void> {
  const res = await fetch(subscribeUrl);
  if (!res.ok) throw new Error(`Confirming the SNS subscription failed: HTTP ${res.status}`);
}

/**
 * A verified notification's message, parsed; null when there is nothing for
 * the caller (a subscription confirmed, an unsubscribe acknowledged). Throws
 * `SnsRefused` for a bad signature or another topic.
 */
export async function receiveSnsMessage(body: string, topicArn: string, deps: SnsDeps = {}): Promise<unknown | null> {
  let message: SnsMessage;
  try {
    message = await (deps.verify ?? verifySnsSignature)(body);
  } catch (err) {
    throw err instanceof SnsRefused ? err : new SnsRefused(err instanceof Error ? err.message : String(err));
  }
  if (message.TopicArn !== topicArn) throw new SnsRefused(`SNS topic ${message.TopicArn} is not this route's`);
  if (message.Type === 'SubscriptionConfirmation') {
    if (!message.SubscribeURL) throw new SnsRefused('SNS subscription confirmation without a SubscribeURL');
    await (deps.confirm ?? confirmSnsSubscription)(message.SubscribeURL);
    console.log(`[sns] subscription to ${topicArn} confirmed`);
    return null;
  }
  if (message.Type !== 'Notification') return null;
  try {
    return JSON.parse(message.Message);
  } catch {
    console.warn(`[sns] a notification on ${topicArn} whose Message is not JSON — ignored`);
    return null;
  }
}
