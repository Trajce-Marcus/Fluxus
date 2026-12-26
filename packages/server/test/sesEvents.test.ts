// SES's reports (EMAIL_SERVICE Part 2): `POST /ses/events`, posted by SNS.
// The signature check is faked here (a real one needs AWS's certificate),
// except where the real one refuses a forged message before any network.

import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, type Db } from '../src/db/client';
import { createApp } from '../src/app';
import { messages } from '../src/db/schema';
import { SnsRefused, type SnsMessage } from '../src/services/sns';

const TOPIC = 'arn:aws:sns:ap-southeast-2:123456789012:fluxus-ses-events-test';
const OP = 'test/ses-events';

let db: Db;
let confirmed: string[];

/** A fake check: the body as the message, refused when its signature is 'bad'. */
const verify = async (body: string): Promise<SnsMessage> => {
  const m = JSON.parse(body) as SnsMessage & { Signature?: string };
  if (m.Signature === 'bad') throw new SnsRefused('bad signature');
  return m;
};

const app = () => createApp({ db, sesEvents: { topicArn: TOPIC, verify, confirm: async (url) => { confirmed.push(url); } } });

const post = (body: unknown, a = app()) =>
  a.request('/ses/events', { method: 'POST', headers: { 'content-type': 'text/plain; charset=UTF-8' }, body: JSON.stringify(body) });

const notification = (event: unknown, extra: Record<string, unknown> = {}) => ({
  Type: 'Notification', TopicArn: TOPIC, MessageId: 'sns-1', Message: JSON.stringify(event), Signature: 'good', ...extra,
});
const delivery = (messageId: string) => ({ eventType: 'Delivery', mail: { messageId }, delivery: { timestamp: '2026-12-25T00:00:00Z' } });
const bounce = (messageId: string) => ({
  eventType: 'Bounce',
  mail: { messageId },
  bounce: { bounceType: 'Permanent', bounceSubType: 'General', bouncedRecipients: [{ emailAddress: 'x@example.com', diagnosticCode: 'smtp; 550 5.1.1 user unknown' }] },
});
const complaint = (messageId: string) => ({ eventType: 'Complaint', mail: { messageId }, complaint: { complaintFeedbackType: 'abuse' } });

async function sentEmail(providerMessageId: string, status = 'sent') {
  const [row] = await db.insert(messages).values({
    channel: 'email', operationId: OP, recordId: 'r1', entryId: '00000000-0000-7000-8000-000000000000',
    toAddress: 'x@example.com', subject: 's', body: 'b', status, providerMessageId,
  }).returning();
  return row.id;
}
const rowOf = async (id: string) => (await db.select().from(messages).where(eq(messages.id, id)))[0];

beforeEach(async () => {
  db = await createDb();
  confirmed = [];
});

describe('reports onto the row', () => {
  it('Delivery → delivered, with when the report arrived', async () => {
    const id = await sentEmail('ses-a');
    const res = await post(notification(delivery('ses-a')));
    expect(res.status).toBe(200);
    expect(await rowOf(id)).toMatchObject({ status: 'delivered', error: null });
    expect((await rowOf(id)).outcomeAt).toBeInstanceOf(Date);
  });

  it('Bounce → bounced, with the bounce type and the server’s reason', async () => {
    const id = await sentEmail('ses-b');
    expect((await post(notification(bounce('ses-b')))).status).toBe(200);
    expect(await rowOf(id)).toMatchObject({ status: 'bounced', error: 'Permanent/General: smtp; 550 5.1.1 user unknown' });
  });

  it('Complaint → complained', async () => {
    const id = await sentEmail('ses-c');
    await post(notification(complaint('ses-c')));
    expect(await rowOf(id)).toMatchObject({ status: 'complained', error: 'Complaint: abuse' });
  });

  it('only forwards: delivered can still bounce; bounced and complained are final', async () => {
    const id = await sentEmail('ses-d');
    await post(notification(delivery('ses-d')));
    await post(notification(bounce('ses-d')));
    expect((await rowOf(id)).status).toBe('bounced');
    const res = await post(notification(delivery('ses-d')));
    expect(res.status).toBe(200);
    expect((await rowOf(id)).status).toBe('bounced');
  });

  it('a row not yet sent is not moved, and other event types change nothing', async () => {
    const failed = await sentEmail('ses-e', 'failed');
    await post(notification(delivery('ses-e')));
    expect((await rowOf(failed)).status).toBe('failed');
    const id = await sentEmail('ses-f');
    expect((await post(notification({ eventType: 'Send', mail: { messageId: 'ses-f' } }))).status).toBe(200);
    expect((await rowOf(id)).status).toBe('sent');
  });

  it('a report for an email not found answers 500, so SNS tries again', async () => {
    expect((await post(notification(delivery('ses-unknown')))).status).toBe(500);
  });

  it('an event type not recorded is 200 even for an email not found', async () => {
    expect((await post(notification({ eventType: 'Send', mail: { messageId: 'ses-nope' } }))).status).toBe(200);
  });

  it('a genuine notification whose Message is not JSON is 200, nothing changed', async () => {
    const res = await post({ Type: 'Notification', TopicArn: TOPIC, MessageId: 'm', Message: 'hello', Signature: 'good' });
    expect(res.status).toBe(200);
  });
});

describe('what is refused', () => {
  it('a bad signature: 403, nothing changed', async () => {
    const id = await sentEmail('ses-g');
    expect((await post(notification(delivery('ses-g'), { Signature: 'bad' }))).status).toBe(403);
    expect((await rowOf(id)).status).toBe('sent');
  });

  it('another topic’s notification or subscription: 403', async () => {
    expect((await post(notification(delivery('ses-h'), { TopicArn: 'arn:aws:sns:ap-southeast-2:999:other' }))).status).toBe(403);
    expect((await post({ Type: 'SubscriptionConfirmation', TopicArn: 'arn:aws:sns:ap-southeast-2:999:other', MessageId: 'm', Message: 'x', SubscribeURL: 'https://sns.ap-southeast-2.amazonaws.com/?Action=ConfirmSubscription&x' })).status).toBe(403);
    expect(confirmed).toEqual([]);
  });

  it('no topic configured: 503', async () => {
    const res = await createApp({ db, sesEvents: { verify } }).request('/ses/events', { method: 'POST', body: '{}' });
    expect(res.status).toBe(process.env.FLUXUS_SES_TOPIC_ARN ? 403 : 503);
  });

  it('the real check refuses a certificate not on an SNS host, before any network', async () => {
    const forged = {
      Type: 'Notification', TopicArn: TOPIC, MessageId: 'm', Message: JSON.stringify(delivery('x')), Timestamp: '2026-12-25T00:00:00Z',
      SignatureVersion: '2', Signature: 'AAAA', SigningCertURL: 'https://attacker.example.com/cert.pem',
    };
    const res = await createApp({ db, sesEvents: { topicArn: TOPIC } }).request('/ses/events', { method: 'POST', body: JSON.stringify(forged) });
    expect(res.status).toBe(403);
  });
});

describe('the subscription', () => {
  it('the configured topic’s confirmation is confirmed by fetching its SubscribeURL', async () => {
    const url = 'https://sns.ap-southeast-2.amazonaws.com/?Action=ConfirmSubscription&TopicArn=x&Token=t';
    const res = await post({ Type: 'SubscriptionConfirmation', TopicArn: TOPIC, MessageId: 'm', Message: 'You have chosen to subscribe', SubscribeURL: url });
    expect(res.status).toBe(200);
    expect(confirmed).toEqual([url]);
  });

  it('an unsubscribe confirmation is acknowledged, nothing else', async () => {
    const res = await post({ Type: 'UnsubscribeConfirmation', TopicArn: TOPIC, MessageId: 'm', Message: 'x' });
    expect(res.status).toBe(200);
    expect(confirmed).toEqual([]);
  });
});
