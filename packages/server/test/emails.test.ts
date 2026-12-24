// services.notify.email on the server (EMAIL_SERVICE Part 1), over the real
// stack — tRPC → engine → DatabaseStore → PGlite — with a fake sender and an
// in-memory file store: the row written `pending` on the activity's
// transaction, `ready` when the entry holding its id is saved, then sent after
// the commit without the person waiting; what fails the hook and what only
// fails the email.

import { beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { ActivityHistoryEntry, SolutionModel, TemplateDef } from '@fluxus/engine';
import { createDb, type Db } from '../src/db/client';
import { ensureOperation, ensureOrg, ensureSolution, insertPendingAttachment, putModel } from '../src/host';
import { appRouter } from '../src/router';
import { messages, records } from '../src/db/schema';
import type { BlobStore } from '../src/services/blob';
import type { PdfConverter } from '../src/services/docraptor';
import { EmailSendError, formatFrom, type EmailSender, type OutgoingEmail } from '../src/services/email';
import { settleMessageSends } from '../src/services/messages';

const SOL = 'test/emails';
const OP = 'test/emails';
const PDF_BYTES = new Uint8Array([37, 80, 68, 70]);
const template: TemplateDef = { id: 'tpl_report', name: 'Report', body: '<h1>{{title}}</h1>' };

const act = (id: string, name: string, record_map: string | null, attributes: string[], after: string | null = null, extra: Record<string, unknown> = {}) => ({
  id, name, description: '', sort_order: 0, record_map, before_hook: null, after_hook: after,
  attributes: attributes.map((attribute_ref) => ({ attribute_ref })), ...extra,
});

const model = (hook: string): SolutionModel => ({
  attributes: [
    { key: 'job_no', label: 'Job number', description: '', type: 'text' },
    { key: 'customer_email', label: 'Customer email', description: '', type: 'text' },
    { key: 'report', label: 'Report', description: '', type: 'file' },
  ],
  recordTypes: [
    { id: 'rt_jobs', name: 'Jobs', description: '', workflow_ref: 'wf_jobs', custom_fields: [
      { key: 'job_no', type: 'text', label: 'Job number', default: '' },
      { key: 'customer_email', type: 'text', label: 'Customer email', default: '' },
      { key: 'report', type: 'text', label: 'Report', default: '' },
    ] },
  ],
  activities: [
    act('act_create_jobs', 'Create Job', 'CREATE', ['job_no', 'customer_email']),
    act('act_send_jobs', 'Send', null, [], hook),
    act('act_report_jobs', 'Inspection Report', 'UPDATE', ['report'], null, { show_condition: 'false' }),
  ],
  workflows: [
    { id: 'wf_jobs', name: 'Jobs', description: '', activities: ['act_create_jobs', 'act_send_jobs', 'act_report_jobs'].map((activity_ref) => ({ activity_ref })) },
  ],
  templates: [template],
} as unknown as SolutionModel);

const SEND = `services.notify.email({ to: context.record.customer_email, subject: 'Report ready — ' + context.record.job_no, body: 'Hello', replyTo: 'office@example.com' })`;

let db: Db;
let objects: Map<string, Uint8Array>;
let sent: OutgoingEmail[];
let sender: EmailSender | null;
let kept: Promise<unknown>[];
const blob: BlobStore = {
  configured: true,
  presignUpload: async (key) => `https://put.example/${key}`,
  presignGet: async (key) => `https://get.example/${key}`,
  exists: async (key) => objects.has(key),
  read: async (key) => (objects.has(key) ? { size: objects.get(key)!.byteLength, bytes: objects.get(key) } : null),
  write: async (key, bytes) => { objects.set(key, bytes); },
};
const pdfConverter: PdfConverter = async () => ({ bytes: PDF_BYTES, pages: 1 });
const fakeSender = (): EmailSender => ({
  send: async (email) => { sent.push(email); return { messageId: `ses-${sent.length}`, attempts: 1 }; },
});
const caller = () => appRouter.createCaller({ db, blob, pdfConverter, emailSender: sender, waitUntil: (p) => { kept.push(p); } });

async function setUp(hook: string, customerEmail = 'customer@example.com'): Promise<string> {
  await putModel(db, SOL, model(hook));
  return (await caller().activities.run({ operationId: OP, activityId: 'act_create_jobs', attributes: { job_no: 'J-1', customer_email: customerEmail } })).recordId!;
}
const send = (id: string) => caller().activities.run({ operationId: OP, activityId: 'act_send_jobs', recordId: id, attributes: {} });

async function job(id: string) {
  const [r] = await db.select().from(records).where(and(eq(records.operationId, OP), eq(records.id, id)));
  return r as { customFields: Record<string, unknown>; activityHistory: ActivityHistoryEntry[] };
}
const allEmails = () => db.select().from(messages).where(eq(messages.operationId, OP));

beforeEach(async () => {
  db = await createDb();
  objects = new Map();
  sent = [];
  kept = [];
  sender = fakeSender();
  await ensureOrg(db, 'default', 'Bayside "Building" Inspections');
  await ensureSolution(db, SOL, 'Emails');
  await putModel(db, SOL, model(''));
  await ensureOperation(db, OP, SOL, 'Emails');
});

describe('an email sent by an activity', () => {
  it('is written, held on the entry, made ready by the save, and sent after the commit', async () => {
    const id = await setUp(SEND);
    expect((await send(id)).status).toBe('done');
    await settleMessageSends();

    const [email] = await allEmails();
    const entry = (await job(id)).activityHistory.at(-1)!;
    expect(entry.capturedAttributes.system_messages).toEqual([email.id]);
    expect(email).toMatchObject({
      channel: 'email', operationId: OP, recordId: id, entryId: entry.id,
      toAddress: 'customer@example.com', replyTo: 'office@example.com',
      subject: 'Report ready — J-1', body: 'Hello', attachmentIds: [],
      status: 'sent', attempts: 1, error: null, providerMessageId: 'ses-1',
    });
    expect(email.sentAt).toBeInstanceOf(Date);
    expect(sent).toEqual([{ fromName: 'Bayside "Building" Inspections', to: 'customer@example.com', replyTo: 'office@example.com', subject: 'Report ready — J-1', body: 'Hello', attachments: [] }]);
    // The send was handed to the request's waitUntil.
    expect(kept).toHaveLength(1);
  });

  it('the person’s answer does not wait for the send', async () => {
    let release!: () => void;
    sender = { send: () => new Promise((resolve) => { release = () => resolve({ messageId: 'later', attempts: 1 }); }) };
    const id = await setUp(SEND);
    expect((await send(id)).status).toBe('done');
    expect((await allEmails())[0].status).toBe('ready');
    await new Promise((r) => setTimeout(r, 0));
    release();
    await settleMessageSends();
    expect((await allEmails())[0].status).toBe('sent');
  });

  it('carries a file saved in the same activity, read from storage at send time', async () => {
    const id = await setUp(`let pdf = services.pdf.render('tpl_report', { title: context.record.job_no })
let file = services.files.save(pdf, 'report', 'Report')
context.record.addActivity('act_report_jobs', { report: file })
services.notify.email({ to: context.record.customer_email, subject: 'Your report', body: 'Attached.', attachments: [file] })`);
    expect((await send(id)).status).toBe('done');
    await settleMessageSends();
    const [email] = await allEmails();
    expect(email.status).toBe('sent');
    expect(email.attachmentIds).toHaveLength(1);
    expect(sent[0].attachments).toEqual([{ name: 'Report.pdf', mime: 'application/pdf', bytes: PDF_BYTES }]);
  });

  it('sends several in the order the hook sent them', async () => {
    const id = await setUp(`services.notify.email({ to: 'a@example.com', subject: 'First', body: '1' })
services.notify.email({ to: 'b@example.com', subject: 'Second', body: '2' })`);
    await send(id);
    await settleMessageSends();
    expect(sent.map((e) => e.subject)).toEqual(['First', 'Second']);
    const entry = (await job(id)).activityHistory.at(-1)!;
    expect((entry.capturedAttributes.system_messages as string[])).toHaveLength(2);
    // Shown newest first by both lists, in the order the hook sent them
    // (each written with the clock, not the transaction's start).
    expect((await caller().messages.forRecord({ operationId: OP, recordId: id })).map((m) => m.subject)).toEqual(['Second', 'First']);
    expect((await caller().messages.list({ operationId: OP })).map((m) => m.subject)).toEqual(['Second', 'First']);
  });
});

describe('what only fails the email', () => {
  it('a blank address: written failed, never sent, and the activity is saved', async () => {
    const id = await setUp(SEND, '');
    expect((await send(id)).status).toBe('done');
    await settleMessageSends();
    const [email] = await allEmails();
    expect(email).toMatchObject({ status: 'failed', error: 'No address to send to', attempts: 0 });
    expect(sent).toEqual([]);
    expect((await job(id)).activityHistory.at(-1)!.capturedAttributes.system_messages).toEqual([email.id]);
  });

  it('SES refusing it, or three failed attempts: failed, with the attempts and why', async () => {
    sender = { send: async () => { throw new EmailSendError('MessageRejected: Email address is not verified.', 3); } };
    const id = await setUp(SEND);
    expect((await send(id)).status).toBe('done');
    await settleMessageSends();
    expect((await allEmails())[0]).toMatchObject({ status: 'failed', attempts: 3, error: 'MessageRejected: Email address is not verified.' });
  });

  it('email not configured: failed, "Email is not configured"', async () => {
    sender = null;
    const id = await setUp(SEND);
    expect((await send(id)).status).toBe('done');
    await settleMessageSends();
    expect((await allEmails())[0]).toMatchObject({ status: 'failed', error: 'Email is not configured' });
  });

  it('an attachment not committed at send time fails the email, naming it', async () => {
    const fileId = await insertPendingAttachment(db, { storageKey: 'k/notes.pdf', name: 'notes.pdf', addedBy: 'u', operationId: OP, size: 4, mime: 'application/pdf' });
    const id = await setUp(`services.notify.email({ to: 'a@example.com', subject: 's', body: 'b', attachments: [{ id: '${fileId}' }] })`);
    expect((await send(id)).status).toBe('done');
    await settleMessageSends();
    expect((await allEmails())[0]).toMatchObject({ status: 'failed', error: 'notes.pdf was not saved' });
    expect(sent).toEqual([]);
  });
});

describe('what fails the hook — and so the activity', () => {
  it('an activity that fails after the call leaves no email and sends nothing', async () => {
    const id = await setUp(`${SEND}\nfail('stop')`);
    await expect(send(id)).rejects.toThrow(/stop/);
    await settleMessageSends();
    expect(await allEmails()).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('an attachment that is not a file of this operation', async () => {
    const elsewhere = await insertPendingAttachment(db, { storageKey: 'k/x.pdf', name: 'x.pdf', addedBy: 'u', operationId: 'other/op', size: 4, mime: 'application/pdf' });
    const id = await setUp(`services.notify.email({ to: 'a@example.com', subject: 's', body: 'b', attachments: [{ id: '${elsewhere}' }] })`);
    await expect(send(id)).rejects.toThrow(/attachment 1 is not a file of this operation/);
    expect(await allEmails()).toEqual([]);
  });

  it('a map in a variable with a wrong key, checked when it runs', async () => {
    const id = await setUp(`let m = { to: 'a@example.com', subjet: 's', body: 'b' }\nservices.notify.email(m)`);
    await expect(send(id)).rejects.toThrow(/has no key 'subjet'/);
  });
});

describe('model save', () => {
  it('refuses a literal map with a wrong key, and queue', async () => {
    await expect(putModel(db, SOL, model(`services.notify.email({ to: 'a', subjet: 's', body: 'b' })`))).rejects.toThrow(/has no key 'subjet'/);
    await expect(putModel(db, SOL, model(`queue services.notify.email({ to: 'a', subject: 's', body: 'b' })`))).rejects.toThrow(/sent once the activity is saved, by itself — call it without queue/);
  });
});

describe('the sender’s name', () => {
  it('quotes a plain name and encodes one that is not ASCII', () => {
    expect(formatFrom('Bayside "Building" Inspections', 'mail@x.com')).toBe('"Bayside \\"Building\\" Inspections" <mail@x.com>');
    expect(formatFrom('Žarko & Co', 'mail@x.com')).toBe(`=?UTF-8?B?${Buffer.from('Žarko & Co').toString('base64')}?= <mail@x.com>`);
    expect(formatFrom('', 'mail@x.com')).toBe('mail@x.com');
  });
});

describe('the commit', () => {
  it('a failing after-commit step is logged, never passed on, and the next still runs', async () => {
    const { DatabaseStore } = await import('../src/host');
    const store = new DatabaseStore(db, OP, model(''));
    const ran: string[] = [];
    await store.begin();
    store.afterCommit(() => { throw new Error('thrown'); });
    store.afterCommit(() => Promise.reject(new Error('rejected')));
    store.afterCommit(() => { ran.push('third'); });
    await expect(store.commit()).resolves.toBeDefined();
    await new Promise((r) => setTimeout(r, 0));
    expect(ran).toEqual(['third']);
  });
});

describe('messages.forRecord (EMAIL_SERVICE Part 3)', () => {
  it('answers the record’s messages, newest first, with their files’ details', async () => {
    const id = await setUp(`let pdf = services.pdf.render('tpl_report', { title: context.record.job_no })
let file = services.files.save(pdf, 'report', 'Report')
context.record.addActivity('act_report_jobs', { report: file })
services.notify.email({ to: context.record.customer_email, subject: 'Your report', body: 'Attached.', attachments: [file] })`);
    await send(id);
    await settleMessageSends();
    await send(id);
    await settleMessageSends();

    const rows = await caller().messages.forRecord({ operationId: OP, recordId: id });
    expect(rows).toHaveLength(2);
    expect(rows[0].createdAt >= rows[1].createdAt).toBe(true);
    expect(rows[0]).toMatchObject({ channel: 'email', to: 'customer@example.com', subject: 'Your report', body: 'Attached.', status: 'sent', attempts: 1, error: null });
    expect(rows[0].attachments[0]).toMatchObject({ name: 'Report.pdf', mime: 'application/pdf' });
    const entries = (await job(id)).activityHistory.filter((e) => e.activityId === 'act_send_jobs');
    expect(rows.map((r) => r.entryId).sort()).toEqual(entries.map((e) => e.id).sort());
    expect(await caller().messages.forRecord({ operationId: OP, recordId: 'nothing-here' })).toEqual([]);
  });

  it('is for operation admins only when sign-in is on', async () => {
    const { createDbRolesResolver } = await import('../src/auth');
    const { appointOpAdmin, inviteUser, addOpUser } = await import('../src/host');
    const id = await setUp(SEND);
    await send(id);
    await inviteUser(db, { email: 'admin@example.com' });
    await appointOpAdmin(db, { operationId: OP, email: 'admin@example.com' });
    await inviteUser(db, { email: 'user@example.com' });
    await addOpUser(db, { operationId: OP, email: 'user@example.com' });
    const as = (email: string) => appRouter.createCaller({ db, user: { id: email, name: email, email, roles: [] }, roles: createDbRolesResolver(db), authConfigured: true });
    expect(await as('admin@example.com').messages.forRecord({ operationId: OP, recordId: id })).toHaveLength(1);
    await expect(as('user@example.com').messages.forRecord({ operationId: OP, recordId: id })).rejects.toThrow(/names no app, so it is for admins of operation/);
  });
});

describe('messages.list (EMAIL_SERVICE Part 4)', () => {
  const insert = (values: Record<string, unknown>) => db.insert(messages).values({
    channel: 'email', operationId: OP, entryId: '00000000-0000-7000-8000-000000000000', toAddress: 'x@example.com',
    subject: 's', body: 'b', ...values,
  } as typeof messages.$inferInsert);

  it('problems first, then newest; with the record’s type and the activity that sent it', async () => {
    const id = await setUp(SEND);
    await send(id);
    await settleMessageSends();
    const blank = await setUp(SEND, '');
    await send(blank);
    // The server stopped before sending: `ready` for 20 minutes.
    await insert({ recordId: id, status: 'ready', subject: 'stuck', createdAt: new Date(Date.now() - 20 * 60_000) });
    // Ready, but only just — not a problem yet.
    await insert({ recordId: id, status: 'ready', subject: 'fresh' });

    const rows = await caller().messages.list({ operationId: OP });
    expect(rows.map((r) => [r.subject ?? '', r.status, r.problem])).toEqual([
      ['Report ready — J-1', 'failed', true],
      ['stuck', 'ready', true],
      ['fresh', 'ready', false],
      ['Report ready — J-1', 'sent', false],
    ]);
    const sent = rows.find((r) => r.status === 'sent')!;
    expect(sent).toMatchObject({ recordId: id, recordType: 'rt_jobs', appName: null, sentBy: 'Send' });
  });

  it('a deleted record’s message says so; an app’s own activity’s names the app', async () => {
    const { appFor } = await import('./appFor');
    await setUp(SEND);
    const appId = await appFor(db, { solutionId: SOL, operationId: OP, roleIds: [] });
    await insert({ recordId: 'gone-record', status: 'sent', subject: 'orphan' });
    await insert({ recordId: appId, status: 'sent', subject: 'from the app' });
    const rows = await caller().messages.list({ operationId: OP });
    expect(rows.find((r) => r.subject === 'orphan')).toMatchObject({ recordType: null, appName: null, sentBy: null });
    expect(rows.find((r) => r.subject === 'from the app')).toMatchObject({ recordType: 'rt_sys_apps', appName: 'Test app' });
  });

  it('is for operation admins only when sign-in is on', async () => {
    const { createDbRolesResolver } = await import('../src/auth');
    const { inviteUser, addOpUser } = await import('../src/host');
    await inviteUser(db, { email: 'user@example.com' });
    await addOpUser(db, { operationId: OP, email: 'user@example.com' });
    const user = appRouter.createCaller({ db, user: { id: 'u', name: 'u', email: 'user@example.com', roles: [] }, roles: createDbRolesResolver(db), authConfigured: true });
    await expect(user.messages.list({ operationId: OP })).rejects.toThrow(/names no app, so it is for admins of operation/);
  });
});

describe('an app\u2019s own activity', () => {
  it('sends the same way; its message is on the app\u2019s record and names the app', async () => {
    const { appFor } = await import('./appFor');
    const withAppActivity = (): SolutionModel => {
      const m = model('');
      // An activity no record type's workflow lists: the app's own (log only).
      const { record_map: _none, ...own } = act('act_app_mail', 'Mail From App', null, [],
        `services.notify.email({ to: 'office@example.com', subject: 'From the app', body: 'b' })`);
      (m.activities as unknown[]).push(own);
      return m;
    };
    await putModel(db, SOL, withAppActivity());
    const appId = await appFor(db, { solutionId: SOL, operationId: OP, roleIds: [], activities: ['act_app_mail'] });
    const result = await caller().activities.run({ operationId: OP, appId, activityId: 'act_app_mail', attributes: {} });
    expect(result.status).toBe('done');
    await settleMessageSends();

    const [row] = await caller().messages.list({ operationId: OP });
    expect(row).toMatchObject({ subject: 'From the app', status: 'sent', recordId: appId, recordType: 'rt_sys_apps', appName: 'Test app', sentBy: 'Mail From App' });
    expect(sent).toHaveLength(1);
  });
});
