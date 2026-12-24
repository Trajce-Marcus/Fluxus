// services.notify.sms on the server (SMS_SERVICE Part 2), over the real stack
// — tRPC → engine → DatabaseStore → PGlite — with a fake sender: a `messages`
// row of channel `sms`, its body as sent (the org's name in front), `ready`
// when the entry holding its id is saved, then sent after the commit through
// the SMS sender, never the email one; a blank or wrong number fails only the
// message.

import { beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { ActivityHistoryEntry, SolutionModel } from '@fluxus/engine';
import { createDb, type Db } from '../src/db/client';
import { ensureOperation, ensureOrg, ensureSolution, putModel } from '../src/host';
import { appRouter } from '../src/router';
import { messages, records } from '../src/db/schema';
import type { EmailSender, OutgoingEmail } from '../src/services/email';
import { settleMessageSends } from '../src/services/messages';
import { awsSmsSender, SmsSendError, type OutgoingSms, type SmsSender } from '../src/services/sms';

const SOL = 'test/sms';
const OP = 'test/sms';

const act = (id: string, name: string, record_map: string | null, attributes: string[], after: string | null = null) => ({
  id, name, description: '', sort_order: 0, record_map, before_hook: null, after_hook: after,
  attributes: attributes.map((attribute_ref) => ({ attribute_ref })),
});

const model = (hook: string): SolutionModel => ({
  attributes: [
    { key: 'job_no', label: 'Job number', description: '', type: 'text' },
    { key: 'customer_mobile', label: 'Customer mobile', description: '', type: 'text' },
  ],
  recordTypes: [
    { id: 'rt_jobs', name: 'Jobs', description: '', workflow_ref: 'wf_jobs', custom_fields: [
      { key: 'job_no', type: 'text', label: 'Job number', default: '' },
      { key: 'customer_mobile', type: 'text', label: 'Customer mobile', default: '' },
    ] },
  ],
  activities: [
    act('act_create_jobs', 'Create Job', 'CREATE', ['job_no', 'customer_mobile']),
    act('act_send_jobs', 'Send', null, [], hook),
  ],
  workflows: [
    { id: 'wf_jobs', name: 'Jobs', description: '', activities: ['act_create_jobs', 'act_send_jobs'].map((activity_ref) => ({ activity_ref })) },
  ],
} as unknown as SolutionModel);

const SEND = `services.notify.sms({ to: context.record.customer_mobile, body: 'Job ' + context.record.job_no + ' is booked' })`;

let db: Db;
let texts: OutgoingSms[];
let emails: OutgoingEmail[];
let smsSender: SmsSender | null;
const emailSender: EmailSender = { send: async (email) => { emails.push(email); return { messageId: `ses-${emails.length}`, attempts: 1 }; } };
const fakeSms = (): SmsSender => ({ send: async (sms) => { texts.push(sms); return { messageId: `sms-${texts.length}`, attempts: 1 }; } });
const caller = () => appRouter.createCaller({ db, emailSender, smsSender });

async function setUp(hook: string, mobile = '0412 345 678'): Promise<string> {
  await putModel(db, SOL, model(hook));
  return (await caller().activities.run({ operationId: OP, activityId: 'act_create_jobs', attributes: { job_no: 'J-1', customer_mobile: mobile } })).recordId!;
}
const send = (id: string) => caller().activities.run({ operationId: OP, activityId: 'act_send_jobs', recordId: id, attributes: {} });
async function job(id: string) {
  const [r] = await db.select().from(records).where(and(eq(records.operationId, OP), eq(records.id, id)));
  return r as { activityHistory: ActivityHistoryEntry[] };
}
const allMessages = () => db.select().from(messages).where(eq(messages.operationId, OP)).orderBy(messages.createdAt, messages.id);

beforeEach(async () => {
  db = await createDb();
  texts = [];
  emails = [];
  smsSender = fakeSms();
  await ensureOrg(db, 'default', 'Bayside Inspections');
  await ensureSolution(db, SOL, 'SMS');
  await putModel(db, SOL, model(''));
  await ensureOperation(db, OP, SOL, 'SMS');
});

describe('a text message sent by an activity', () => {
  it('is written with the org’s name in front, held on the entry, and sent after the commit', async () => {
    const id = await setUp(SEND);
    expect((await send(id)).status).toBe('done');
    await settleMessageSends();

    const [row] = await allMessages();
    const entry = (await job(id)).activityHistory.at(-1)!;
    expect(entry.capturedAttributes.system_messages).toEqual([row.id]);
    expect(row).toMatchObject({
      channel: 'sms', operationId: OP, recordId: id, entryId: entry.id,
      toAddress: '+61412345678', subject: null, replyTo: null, attachmentIds: [],
      body: 'Bayside Inspections: Job J-1 is booked',
      status: 'sent', attempts: 1, error: null, providerMessageId: 'sms-1',
    });
    expect(texts).toEqual([{ to: '+61412345678', body: 'Bayside Inspections: Job J-1 is booked' }]);
    expect(emails).toEqual([]);
  });

  it('an email and a text message of one activity each go through their own sender, in order', async () => {
    const id = await setUp(`services.notify.email({ to: 'a@example.com', subject: 'S', body: 'B' })\n${SEND}`);
    await send(id);
    await settleMessageSends();
    const rows = await allMessages();
    expect(rows.map((r) => [r.channel, r.status, r.providerMessageId])).toEqual([['email', 'sent', 'ses-1'], ['sms', 'sent', 'sms-1']]);
    expect((await job(id)).activityHistory.at(-1)!.capturedAttributes.system_messages).toEqual(rows.map((r) => r.id));
  });

  it('a blank number fails the message, not the activity, and nothing is sent', async () => {
    const id = await setUp(SEND, '');
    expect((await send(id)).status).toBe('done');
    await settleMessageSends();
    const [row] = await allMessages();
    expect(row).toMatchObject({ status: 'failed', error: 'No mobile number to send to', toAddress: '' });
    expect(texts).toEqual([]);
  });

  it('a number that is not an Australian mobile fails the message, kept as given', async () => {
    const id = await setUp(SEND, '02 9876 5432');
    expect((await send(id)).status).toBe('done');
    await settleMessageSends();
    const [row] = await allMessages();
    expect(row).toMatchObject({ status: 'failed', error: 'Not an Australian mobile number: 02 9876 5432', toAddress: '02 9876 5432' });
    expect(texts).toEqual([]);
  });

  it('AWS refusing it is recorded on the row, with the attempts', async () => {
    smsSender = { send: async () => { throw new SmsSendError('ValidationException: bad number', 1); } };
    const id = await setUp(SEND);
    expect((await send(id)).status).toBe('done');
    await settleMessageSends();
    expect((await allMessages())[0]).toMatchObject({ status: 'failed', error: 'ValidationException: bad number', attempts: 1 });
  });

  it('not configured: failed, "SMS is not configured"', async () => {
    smsSender = null;
    const id = await setUp(SEND);
    await send(id);
    await settleMessageSends();
    expect((await allMessages())[0]).toMatchObject({ status: 'failed', error: 'SMS is not configured' });
  });

  it('a failed activity takes its text message with it', async () => {
    const id = await setUp(`${SEND}\nfail('stop')`);
    await expect(send(id)).rejects.toThrow(/stop/);
    await settleMessageSends();
    expect(await allMessages()).toEqual([]);
    expect(texts).toEqual([]);
  });
});

describe('model save', () => {
  it('a wrong key and queue are refused', async () => {
    await expect(putModel(db, SOL, model(`services.notify.sms({ to: '0412345678', text: 'x' })`))).rejects.toThrow(/has no key 'text'/);
    await expect(putModel(db, SOL, model(`queue services.notify.sms({ to: '0412345678', body: 'b' })`))).rejects.toThrow(/sent once the activity is saved, by itself — call it without queue/);
  });
});

describe('the sender’s configuration (SMS_SERVICE 2.4)', () => {
  it('needs the four sending variables; the configuration set and topic are optional', () => {
    const full = { FLUXUS_SMS_ACCESS_KEY_ID: 'k', FLUXUS_SMS_SECRET_ACCESS_KEY: 's', FLUXUS_SMS_REGION: 'ap-southeast-2', FLUXUS_SMS_SENDER: '+61400000000' };
    expect(awsSmsSender(full)).not.toBeNull();
    for (const key of Object.keys(full)) {
      expect(awsSmsSender({ ...full, [key]: '' })).toBeNull();
    }
  });
});
