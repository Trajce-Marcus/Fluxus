// Public access Part 3 (docs/PUBLIC_ACCESS.md §8): the one-time code, the
// 2-hour session a right code starts, a visitor's run and files, and the
// platform's own emails stored with the code blanked out.

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { createDb, type Db } from '../src/db/client';
import { addOpUser, appointOpAdmin, ensureOperation, ensureOrg, ensureSolution, inviteUser, putModel, setUserStatus } from '../src/host';
import { appRouter, type AppContext } from '../src/router';
import { createDbRolesResolver } from '../src/auth';
import { attachments, messages, publicAccess, records } from '../src/db/schema';
import { sha256 } from '../src/visitors';
import { settleMessageSends } from '../src/services/messages';
import type { BlobStore } from '../src/services/blob';
import type { EmailSender, OutgoingEmail } from '../src/services/email';
import type { CaptchaVerifier } from '../src/services/captcha';
import type { ActivityHistoryEntry, ActivityRawDef, ContextUser, SolutionModel } from '@fluxus/engine';

const SOL = 'test/public-code';
const OP = 'test/public-code';
const PUBLIC = 'sys_role_public';

const act = (id: string, record_map: ActivityRawDef['record_map'], attrs: string[] = [], extra: Partial<ActivityRawDef> = {}): ActivityRawDef => ({
  id, name: id, description: '', record_map, attributes: attrs.map((attribute_ref) => ({ attribute_ref })), before_hook: null, after_hook: null, ...extra,
});

const config: SolutionModel = {
  access: { roles: [{ id: 'role_staff', name: 'Staff' }] },
  attributes: [
    { key: 'access_email', label: 'Email', description: '', type: 'text' },
    { key: 'note', label: 'Note', description: '', type: 'text', required: true },
    { key: 'photo', label: 'Photo', description: '', type: 'file', type_config: { max_size_mb: 1 } },
    { key: 'plan', label: 'Plan', description: '', type: 'file', required: true },
    { key: 'place', label: 'Place', description: '', type: 'text', required: true },
    { key: 'site', label: 'Site', description: '', type: 'composite', type_config: { attributes: [{ attribute_ref: 'place' }, { attribute_ref: 'plan' }] } },
    { key: 'contact', label: 'Contact', description: '', type: 'composite', type_config: { attributes: [{ attribute_ref: 'access_email' }] } },
    { key: 'phone', label: 'Phone', description: '', type: 'text', required: true, can_waive: true },
  ],
  recordTypes: [{
    id: 'rt_enquiries', name: 'Enquiries', description: '', workflow_ref: 'wf_enquiries',
    custom_fields: [{ key: 'note', type: 'text' }, { key: 'access_email', type: 'text' }, { key: 'photo', type: 'file' }],
    access: { read: ['role_staff'] },
  }],
  activities: [
    act('act_create_enquiries', 'CREATE', ['access_email', 'note', 'photo']),
    act('act_note_enquiries', 'UPDATE', ['note', 'photo']),
    act('act_site_enquiries', 'CREATE', ['access_email', 'site', 'phone']),
    act('act_email_enquiries', 'UPDATE', ['access_email', 'contact']),
  ],
  workflows: [
    { id: 'wf_enquiries', name: 'Enquiries', description: '', activities: ['act_create_enquiries', 'act_note_enquiries', 'act_site_enquiries', 'act_email_enquiries'].map((activity_ref) => ({ activity_ref })) },
    { id: 'wf_public', name: 'Public', description: '', activities: ['act_create_enquiries', 'act_note_enquiries', 'act_site_enquiries', 'act_email_enquiries'].map((activity_ref) => ({ activity_ref })) },
  ],
};

let db: Db;
let appId: string;
let sent: OutgoingEmail[];
let objects: Map<string, number>;
let captchaOk = true;
const boss: ContextUser = { id: 'u-boss', name: 'Boss', email: 'boss@example.com', roles: [] };

const emailSender: EmailSender = { send: async (email) => { sent.push(email); return { messageId: `ses-${sent.length}`, attempts: 1 }; } };
const captcha: CaptchaVerifier = { verify: async (token) => captchaOk && token === 'ok' };
const blob: BlobStore = {
  configured: true,
  presignUpload: async (key) => `https://put.example/${key}`,
  presignGet: async (key) => `https://get.example/${key}`,
  exists: async (key) => objects.has(key),
  read: async () => null,
  write: async () => {},
  sizeOf: async (key) => objects.get(key) ?? null,
  remove: async (key) => { objects.delete(key); },
};

const base = (): AppContext => ({ db, roles: createDbRolesResolver(db), authConfigured: true, emailSender, captcha, blob, runtimeUrl: 'https://run.example' });
const visitor = (accessToken?: string) => appRouter.createCaller({ ...base(), anonymous: true, accessToken: accessToken ?? null });
const as = (user: ContextUser) => appRouter.createCaller({ ...base(), user });

const form = (email: string, extra: Record<string, unknown> = {}) => ({ appId, activityId: 'act_create_enquiries', attributes: { access_email: email, note: 'Leaking roof', ...extra }, captchaToken: 'ok' });
/** The code in the last email sent. */
const lastCode = () => /Your code is (\d{6})/.exec(sent.at(-1)!.body)![1];

/** Ask for a code and confirm it: the session token. */
async function confirmed(email = 'ann@example.com'): Promise<string> {
  const { publicAccessId } = await visitor().publicAccess.sendCode(form(email));
  await settleMessageSends();
  return (await visitor().publicAccess.openPage({ publicAccessId, code: lastCode() })).accessToken;
}
/** The magic link's key in the last email sent. */
const lastKey = () => /https:\/\/run\.example\/\?access=([A-Za-z0-9_-]{43})\n/.exec(sent.at(-1)!.body)![1];
const create = (token: string, attributes: Record<string, unknown> = { access_email: 'ann@example.com', note: 'Leaking roof' }) =>
  visitor(token).activities.run({ operationId: OP, appId, activityId: 'act_create_enquiries', typeId: 'rt_enquiries', attributes });

beforeAll(async () => {
  db = await createDb();
  await ensureOrg(db, 'default', 'Bayside Inspections');
  await ensureSolution(db, SOL, 'Public code');
  await putModel(db, SOL, config);
  await ensureOperation(db, OP, SOL, 'Bayside office');
  await inviteUser(db, { email: 'boss@example.com' });
  await appointOpAdmin(db, { operationId: OP, email: 'boss@example.com' });
  await inviteUser(db, { email: 'staff@example.com' });
  await addOpUser(db, { operationId: OP, email: 'staff@example.com' });
  const open = appRouter.createCaller({ db });
  await open.pages.put({ solutionId: SOL, path: 'pages/enquire', def: { workflowId: 'wf_public', record: { type: 'rt_enquiries' } } });
  await open.pages.publish({ solutionId: SOL, path: 'pages/enquire', readme: 'test' });
  appId = (await as(boss).apps.put({ operationId: OP, pageId: 'pages/enquire', label: 'Enquire', roleIds: [PUBLIC], definition: '{}' })).id;
});

beforeEach(() => {
  sent = [];
  objects = new Map();
  captchaOk = true;
});

describe('sendCode for a form (§8.1, §8.5)', () => {
  it('checks the CAPTCHA first', async () => {
    captchaOk = false;
    await expect(visitor().publicAccess.sendCode(form('ann@example.com'))).rejects.toThrow(/not a robot/);
    await expect(appRouter.createCaller({ ...base(), anonymous: true, captcha: null }).publicAccess.sendCode(form('ann@example.com')))
      .rejects.toThrow(/CAPTCHA is not configured/);
  });

  it('validates the form, except its file fields, and needs an email', async () => {
    await expect(visitor().publicAccess.sendCode({ ...form('ann@example.com'), attributes: { access_email: 'ann@example.com' } })).rejects.toThrow(/Note is required/);
    // One a mail server could read as somebody else's is no address either.
    for (const email of ['not-an-email', 'x<staff@example.com>', 'a@b.com,staff@example.com', '"x"@example.com']) {
      await expect(visitor().publicAccess.sendCode(form(email))).rejects.toThrow(/Enter your email address/);
    }
    // A file field's value is not checked now: its file uploads after the code.
    await expect(visitor().publicAccess.sendCode(form('ann@example.com', { photo: { id: 'not-yet' } }))).resolves.toMatchObject({ publicAccessId: expect.any(String) });
  });

  it("leaves out a composite's file cells, and takes a waived attribute's reason", async () => {
    const send = (attributes: Record<string, unknown>, waived?: Record<string, string>) =>
      visitor().publicAccess.sendCode({ appId, activityId: 'act_site_enquiries', attributes: { access_email: 'ann@example.com', ...attributes }, waived, captchaToken: 'ok' });
    const sentOne = { publicAccessId: expect.any(String) };
    await expect(send({ 'site.place': 'Kew', phone: '1' })).resolves.toMatchObject(sentOne);
    await expect(send({ site: { place: 'Kew', plan: { id: 'not-yet' } } }, { phone: 'No phone' })).resolves.toMatchObject(sentOne);
    // Everything else is still checked.
    await expect(send({ phone: '1' })).rejects.toThrow(/Place is required/);
    await expect(send({ 'site.place': 'Kew' })).rejects.toThrow(/Phone is required/);
    await expect(send({ 'site.place': 'Kew' }, { phone: ' ' })).rejects.toThrow(/reason/);
  });

  it('deletes rows with no record a day after the code, or the session it started, expired', async () => {
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
    const live = new Date(Date.now() + 60 * 60 * 1000);
    await db.insert(records).values({ operationId: OP, id: 'KEEP', typeRef: 'rt_enquiries', customFields: {}, activityHistory: [] });
    const row = (email: string, extra: Partial<typeof publicAccess.$inferInsert>) => ({ operationId: OP, appId, email, ...extra });
    await db.insert(publicAccess).values([
      row('lapsed@x.com', { codeExpiresAt: old }),
      row('confirmed@x.com', { sessionHash: 'h1', sessionExpiresAt: old }),
      row('live@x.com', { sessionHash: 'h2', sessionExpiresAt: live }),
      row('made@x.com', { sessionHash: 'h3', sessionExpiresAt: old, recordId: 'KEEP' }),
    ]);
    await visitor().publicAccess.sendCode(form('ann@example.com'));
    const left = (await db.select().from(publicAccess)).map((r) => r.email).filter((e) => e.endsWith('@x.com'));
    expect(left.sort()).toEqual(['live@x.com', 'made@x.com']);
  });

  it('emails a code and makes a row holding only its hash; the stored email has the code blanked', async () => {
    const { publicAccessId } = await visitor().publicAccess.sendCode(form('Ann@Example.com '));
    await settleMessageSends();
    const code = lastCode();
    expect(sent.at(-1)).toMatchObject({ to: 'ann@example.com', subject: 'Your code', fromName: 'Bayside Inspections' });
    const [row] = await db.select().from(publicAccess).where(eq(publicAccess.id, publicAccessId));
    expect(row).toMatchObject({ email: 'ann@example.com', appId, codeTries: 0, recordId: null, sessionHash: null });
    expect(row.codeHash).toBe(sha256(`${publicAccessId}:${code}`));
    const [stored] = await db.select().from(messages).where(eq(messages.toAddress, 'ann@example.com')).orderBy(messages.createdAt);
    expect(stored).toMatchObject({ recordId: null, entryId: null, status: 'sent' });
    expect(stored.body).toContain('••••••');
    expect(stored.body).not.toContain(code);
  });

  it('with no email set up, the server log does not show the code', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await appRouter.createCaller({ ...base(), emailSender: null, anonymous: true }).publicAccess.sendCode(form('ann@example.com'));
      await settleMessageSends();
      const logged = log.mock.calls.flat().join(' ');
      expect(logged).toMatch(/Your code is ••••••/);
      expect(logged).not.toMatch(/\d{6}/);
    } finally {
      log.mockRestore();
    }
  });

  it('an operation user gets "not available", no row, and the same answer', async () => {
    const before = (await db.select().from(publicAccess)).length;
    const { publicAccessId } = await visitor().publicAccess.sendCode(form('staff@example.com'));
    await settleMessageSends();
    expect(publicAccessId).toMatch(/^[0-9a-f-]{36}$/);
    expect((await db.select().from(publicAccess)).length).toBe(before);
    expect(sent.at(-1)).toMatchObject({ to: 'staff@example.com', subject: 'Please sign in instead' });
    expect(sent.at(-1)!.body).toContain('please sign in and use your apps instead');
    // The made-up id answers like a wrong code.
    await expect(visitor().publicAccess.openPage({ publicAccessId, code: '123456' })).rejects.toThrow(/not right, or it has expired/);
  });
});

describe('a suspended user of the operation', () => {
  it('is still told to sign in on a public app — never a visitor', async () => {
    await inviteUser(db, { email: 'sus@example.com' });
    await addOpUser(db, { operationId: OP, email: 'sus@example.com' });
    await setUserStatus(db, { email: 'sus@example.com', status: 'suspended' });
    await visitor().publicAccess.sendCode(form('sus@example.com'));
    await settleMessageSends();
    expect(sent.at(-1)).toMatchObject({ to: 'sus@example.com', subject: 'Please sign in instead' });
  });
});

describe('openPage — using a code (§5, §8.1)', () => {
  it('a right code is used up at once and starts a session; reusing it fails', async () => {
    const { publicAccessId } = await visitor().publicAccess.sendCode(form('ann@example.com'));
    await settleMessageSends();
    const code = lastCode();
    const { accessToken, recordId } = await visitor().publicAccess.openPage({ publicAccessId, code });
    expect(accessToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(recordId).toBeNull();
    const [row] = await db.select().from(publicAccess).where(eq(publicAccess.id, publicAccessId));
    expect(row).toMatchObject({ codeHash: null, sessionHash: sha256(accessToken) });
    expect(row.sessionExpiresAt!.getTime() - Date.now()).toBeGreaterThan(119 * 60 * 1000);
    await expect(visitor().publicAccess.openPage({ publicAccessId, code })).rejects.toThrow(/not right/);
  });

  it('wrong tries count, and five clear the code', async () => {
    const { publicAccessId } = await visitor().publicAccess.sendCode(form('ann@example.com'));
    await settleMessageSends();
    const code = lastCode();
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await expect(visitor().publicAccess.openPage({ publicAccessId, code: wrong })).rejects.toThrow(/not right/);
    const [row] = await db.select().from(publicAccess).where(eq(publicAccess.id, publicAccessId));
    expect(row).toMatchObject({ codeHash: null, codeTries: 5 });
    await expect(visitor().publicAccess.openPage({ publicAccessId, code })).rejects.toThrow(/not right/);
  });

  it('a code is compared five times at most, however many tries arrive at once', async () => {
    const { publicAccessId } = await visitor().publicAccess.sendCode(form('ann@example.com'));
    await settleMessageSends();
    const code = lastCode();
    const wrong = code === '000000' ? '111111' : '000000';
    const results = await Promise.allSettled([...Array(7).fill(wrong), code].map((c: string) => visitor().publicAccess.openPage({ publicAccessId, code: c })));
    expect(results.filter((r) => r.status === 'fulfilled')).toEqual([]);
    const [row] = await db.select().from(publicAccess).where(eq(publicAccess.id, publicAccessId));
    expect(row).toMatchObject({ codeHash: null, codeTries: 5, sessionHash: null });
  });

  it('an expired code fails', async () => {
    const { publicAccessId } = await visitor().publicAccess.sendCode(form('ann@example.com'));
    await settleMessageSends();
    await db.update(publicAccess).set({ codeExpiresAt: new Date(Date.now() - 1000) }).where(eq(publicAccess.id, publicAccessId));
    await expect(visitor().publicAccess.openPage({ publicAccessId, code: lastCode() })).rejects.toThrow(/not right/);
  });

  it('two sends of one code at once: one wins', async () => {
    const { publicAccessId } = await visitor().publicAccess.sendCode(form('ann@example.com'));
    await settleMessageSends();
    const code = lastCode();
    const results = await Promise.allSettled([1, 2].map(() => visitor().publicAccess.openPage({ publicAccessId, code })));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });
});

describe("a visitor's run (§7.3, §8.1)", () => {
  it('needs the session', async () => {
    await expect(create('no-such-token')).rejects.toThrow(/session has ended/);
  });

  it('a create saves, by the confirmed email, and the session gains its record; a second create is refused', async () => {
    const token = await confirmed();
    const result = await create(token);
    expect(result.status).toBe('done');
    const [record] = await db.select().from(records).where(and(eq(records.operationId, OP), eq(records.id, result.recordId!)));
    expect((record.activityHistory as ActivityHistoryEntry[])[0].author).toBe('ann@example.com');
    const [row] = await db.select().from(publicAccess).where(eq(publicAccess.sessionHash, sha256(token)));
    expect(row.recordId).toBe(result.recordId);
    await expect(create(token)).rejects.toThrow(/made its record already/);
    // Then it is about that record — and no other.
    await expect(visitor(token).activities.run({ operationId: OP, appId, activityId: 'act_note_enquiries', typeId: 'rt_enquiries', recordId: result.recordId!, attributes: { note: 'More' } }))
      .resolves.toMatchObject({ status: 'done' });
  });

  it("refuses an access_email that is not the one the code went to", async () => {
    const token = await confirmed();
    await expect(create(token, { access_email: 'eve@example.com', note: 'x' })).rejects.toThrow(/must be the one the code was sent to/);
  });

  it('on any other activity too, access_email is the email the code went to, or blank', async () => {
    const token = await confirmed();
    const { recordId } = await create(token);
    const change = (attributes: Record<string, unknown>) =>
      visitor(token).activities.run({ operationId: OP, appId, activityId: 'act_email_enquiries', typeId: 'rt_enquiries', recordId: recordId!, attributes });
    const theirs = 'eve@example.com';
    for (const attributes of [{ access_email: theirs }, { access_email: [theirs] }, { contact: { access_email: theirs } }, { 'contact.access_email': theirs }]) {
      await expect(change(attributes)).rejects.toThrow(/must be the one the code was sent to/);
    }
    await expect(change({ access_email: 'Ann@Example.com' })).resolves.toMatchObject({ status: 'done' });
    await expect(change({})).resolves.toMatchObject({ status: 'done' });
  });

  it('saves the email the code went to, not the one typed — spaces and capitals would make it another person', async () => {
    const token = await confirmed();
    const { recordId } = await create(token, { access_email: ' Ann@Example.com ', note: 'x' });
    const saved = async () => (await db.select().from(records).where(and(eq(records.operationId, OP), eq(records.id, recordId!))))[0];
    expect((await saved()).customFields).toMatchObject({ access_email: 'ann@example.com' });
    expect(JSON.stringify((await saved()).activityHistory)).not.toContain('Ann@Example.com');

    const typed = 'ANN@example.com ';
    for (const attributes of [{ access_email: typed }, { contact: { access_email: typed } }, { 'contact.access_email': typed }]) {
      await visitor(token).activities.run({ operationId: OP, appId, activityId: 'act_email_enquiries', typeId: 'rt_enquiries', recordId: recordId!, attributes });
      const { activityHistory } = await saved();
      expect(JSON.stringify(activityHistory)).not.toContain('ANN@example.com');
      expect(JSON.stringify(activityHistory.at(-1))).toContain('"access_email":"ann@example.com"');
    }
  });

  it("an update on another record is refused", async () => {
    await db.insert(records).values({ operationId: OP, id: 'X1', typeRef: 'rt_enquiries', customFields: { note: 'theirs' }, activityHistory: [] });
    const token = await confirmed();
    await create(token);
    await expect(visitor(token).activities.run({ operationId: OP, appId, activityId: 'act_note_enquiries', typeId: 'rt_enquiries', recordId: 'X1', attributes: { note: 'x' } }))
      .rejects.toThrow(/Record access denied/);
  });
});

describe("a visitor's files (§8.4)", () => {
  const presign = (token: string | undefined, size: number) => visitor(token).files.presignUpload({ solutionId: SOL, operationId: OP, appId, attributeKey: 'photo', name: 'roof.jpg', mime: 'image/jpeg', size });

  it('uploads only in the session, as their email', async () => {
    await expect(presign(undefined, 10)).rejects.toThrow(/session has ended/);
    const token = await confirmed();
    const { id } = await presign(token, 10);
    const [row] = await db.select().from(attachments).where(eq(attachments.id, id));
    expect(row.addedBy).toBe('ann@example.com');
  });

  it('a file whose real size is not what was declared is refused, and its object and row deleted', async () => {
    const token = await confirmed();
    const { id, storageKey } = await presign(token, 10);
    objects.set(storageKey, 5000);
    await expect(create(token, { access_email: 'ann@example.com', note: 'x', photo: { id } })).rejects.toThrow(/'roof.jpg' is not the size it was said to be/);
    expect(objects.has(storageKey)).toBe(false);
    expect(await db.select().from(attachments).where(eq(attachments.id, id))).toEqual([]);
  });

  it('a file over the field\'s limit is refused, even if declared small', async () => {
    const token = await confirmed();
    const { id, storageKey } = await presign(token, 10);
    objects.set(storageKey, 2 * 1024 * 1024);
    await expect(create(token, { access_email: 'ann@example.com', note: 'x', photo: { id } })).rejects.toThrow(/is too big/);
  });

  it('their own file at its real size is attached; someone else\'s is "File not found"', async () => {
    const other = await confirmed('bob@example.com');
    const theirs = await presign(other, 10);
    objects.set(theirs.storageKey, 10);
    const token = await confirmed();
    await expect(create(token, { access_email: 'ann@example.com', note: 'x', photo: { id: theirs.id } })).rejects.toThrow(/File not found/);
    const mine = await presign(token, 10);
    objects.set(mine.storageKey, 10);
    await expect(create(token, { access_email: 'ann@example.com', note: 'x', photo: { id: mine.id } })).resolves.toMatchObject({ status: 'done' });
  });

  /** A file staff have put on a record. */
  const staffFile = async () => {
    const [row] = await db.insert(attachments)
      .values({ operationId: OP, storageKey: `k/${Math.random()}`, name: 'plan.pdf', mime: 'application/pdf', size: 10, status: 'committed', addedBy: 'staff@example.com' })
      .returning();
    return row;
  };

  it("a file already on their record goes back with an update, though it is not the visitor's own", async () => {
    const token = await confirmed();
    const { recordId } = await create(token);
    const file = await staffFile();
    await db.update(records).set({ customFields: { note: 'x', photo: { id: file.id } } }).where(and(eq(records.operationId, OP), eq(records.id, recordId!)));
    const note = (photo: unknown) =>
      visitor(token).activities.run({ operationId: OP, appId, activityId: 'act_note_enquiries', typeId: 'rt_enquiries', recordId: recordId!, attributes: { note: 'More', photo } });
    await expect(note({ id: file.id })).resolves.toMatchObject({ status: 'done' });
    // One that is not on it stays out of reach.
    await expect(note({ id: (await staffFile()).id })).rejects.toThrow(/File not found/);
  });

  it('a file sent in an attribute that takes none is refused, for a visitor and for staff', async () => {
    const token = await confirmed();
    const file = await staffFile();
    const details = { id: file.id, storage_key: file.storageKey, name: file.name, mime: file.mime, size: file.size };
    for (const note of [{ id: file.id }, [{ id: file.id }], { deep: { id: file.id } }, details]) {
      await expect(create(token, { access_email: 'ann@example.com', note })).rejects.toThrow(/'note' does not take a file/);
    }
    await expect(create(token, { access_email: 'ann@example.com', note: 'x', other: { id: file.id } })).rejects.toThrow(/'other' does not take a file/);
    await expect(visitor(token).activities.run({
      operationId: OP, appId, activityId: 'act_site_enquiries', typeId: 'rt_enquiries',
      attributes: { access_email: 'ann@example.com', phone: '1', site: { place: { id: file.id } } },
    })).rejects.toThrow(/'site' does not take a file/);
    await expect(as(boss).activities.run({ operationId: OP, activityId: 'act_create_enquiries', typeId: 'rt_enquiries', attributes: { note: { id: file.id } } }))
      .rejects.toThrow(/'note' does not take a file/);
  });
});

describe('a magic link\'s key (§8.3)', () => {
  it('sendCode with the key emails a fresh code to the row; openPage with key and code answers the page about the record', async () => {
    const token = await confirmed();
    const { recordId } = await create(token);
    await settleMessageSends();
    const key = lastKey();
    const [row] = await db.select().from(publicAccess).where(eq(publicAccess.recordId, recordId!));
    await db.update(publicAccess).set({ keyExpiresAt: new Date(Date.now() + 60_000) }).where(eq(publicAccess.id, row.id));

    const { publicAccessId } = await visitor().publicAccess.sendCode({ key, captchaToken: 'ok' });
    await settleMessageSends();
    expect(publicAccessId).toBe(row.id);
    expect(sent.at(-1)!.to).toBe('ann@example.com');
    // The code email belongs to no record, though the link is about one:
    // the record's only email is the link's own.
    expect((await db.select().from(messages).where(eq(messages.recordId, recordId!))).map((m) => m.subject)).toEqual(['Your link to Bayside office']);
    const opened = await visitor().publicAccess.openPage({ publicAccessId, code: lastCode(), key });
    expect(opened).toMatchObject({ recordId, opened: { app: { id: appId }, operationId: OP } });
    const [after] = await db.select().from(publicAccess).where(eq(publicAccess.id, row.id));
    expect(after.keyExpiresAt!.getTime() - Date.now()).toBeGreaterThan(29 * 24 * 60 * 60 * 1000);
    // The new session reaches the record.
    await expect(visitor(opened.accessToken).activities.activityValues({ operationId: OP, appId, activityId: 'act_note_enquiries', recordId: recordId! }))
      .resolves.toMatchObject({ id: recordId });
  });

  it('an expired key gets the same answer and no email; an unknown one is no longer available', async () => {
    const token = await confirmed();
    const { recordId } = await create(token);
    await settleMessageSends();
    const key = lastKey();
    await db.update(publicAccess).set({ keyExpiresAt: new Date(Date.now() - 1000) }).where(eq(publicAccess.recordId, recordId!));
    sent = [];
    const { publicAccessId } = await visitor().publicAccess.sendCode({ key, captchaToken: 'ok' });
    await settleMessageSends();
    expect(publicAccessId).toMatch(/^[0-9a-f-]{36}$/);
    await expect(visitor().publicAccess.sendCode({ key: 'nope', captchaToken: 'ok' })).rejects.toThrow(/no longer available/);
    expect(sent).toEqual([]);
  });

  it('a code sent before its email became a user of the operation starts no session, and says to sign in', async () => {
    const email = 'eli@example.com';
    const token = await confirmed(email);
    await create(token, { access_email: email, note: 'x' });
    await settleMessageSends();
    const key = lastKey();
    const { publicAccessId } = await visitor().publicAccess.sendCode({ key, captchaToken: 'ok' });
    await settleMessageSends();
    const code = lastCode();
    const [before] = await db.select().from(publicAccess).where(eq(publicAccess.id, publicAccessId));
    await inviteUser(db, { email });
    await addOpUser(db, { operationId: OP, email });
    await expect(visitor().publicAccess.openPage({ publicAccessId, code, key })).rejects.toThrow(/now a user of Bayside office — please sign in/);
    // A wrong code does not say so.
    await expect(visitor().publicAccess.openPage({ publicAccessId, code: code === '000000' ? '111111' : '000000', key })).rejects.toThrow(/not right/);
    const [after] = await db.select().from(publicAccess).where(eq(publicAccess.id, publicAccessId));
    expect(after.sessionHash).toBe(before.sessionHash);
  });

  it('a link to an app that cannot be opened sends no code, and a code already sent renews nothing', async () => {
    const token = await confirmed();
    const { recordId } = await create(token);
    await settleMessageSends();
    const key = lastKey();
    const { publicAccessId } = await visitor().publicAccess.sendCode({ key, captchaToken: 'ok' });
    await settleMessageSends();
    const code = lastCode();
    const soon = new Date(Date.now() + 60_000);
    await db.update(publicAccess).set({ keyExpiresAt: soon }).where(eq(publicAccess.recordId, recordId!));
    const isApp = and(eq(records.operationId, OP), eq(records.id, appId));
    const [{ customFields }] = await db.select().from(records).where(isApp);
    await db.update(records).set({ customFields: { ...customFields, status: 'expired' } }).where(isApp);
    try {
      sent = [];
      await expect(visitor().publicAccess.sendCode({ key, captchaToken: 'ok' })).resolves.toMatchObject({ publicAccessId: expect.any(String) });
      await settleMessageSends();
      expect(sent).toEqual([]);
      await expect(visitor().publicAccess.openPage({ publicAccessId, code, key })).rejects.toThrow(/not available/);
      const [row] = await db.select().from(publicAccess).where(eq(publicAccess.recordId, recordId!));
      expect(row.keyExpiresAt).toEqual(soon);
    } finally {
      await db.update(records).set({ customFields }).where(isApp);
    }
  });
});

describe('making the magic link (§9.1)', () => {
  const rowOf = async (token: string) => (await db.select().from(publicAccess).where(eq(publicAccess.sessionHash, sha256(token))))[0];

  it("a create that saves gives its record a key and emails the link; only the key's hash is kept, and the stored email has the link blanked", async () => {
    const token = await confirmed();
    const { recordId } = await create(token);
    await settleMessageSends();
    expect(sent.at(-1)).toMatchObject({ to: 'ann@example.com', subject: 'Your link to Bayside office', fromName: 'Bayside Inspections' });
    const key = lastKey();
    const row = await rowOf(token);
    expect(row).toMatchObject({ recordId, keyHash: sha256(key) });
    expect(row.keyExpiresAt!.getTime() - Date.now()).toBeGreaterThan(29 * 24 * 60 * 60 * 1000);
    const [stored] = await db.select().from(messages).where(eq(messages.recordId, recordId!));
    expect(stored).toMatchObject({ entryId: null, status: 'sent' });
    expect(stored.body).toContain('••••••');
    expect(stored.body).not.toContain(key);
    expect(stored.body).not.toContain('access=');
  });

  it('an activity on the record keeps the key and sends no link; a create that fails makes none', async () => {
    const token = await confirmed();
    await expect(create(token, { access_email: 'ann@example.com' })).rejects.toThrow(/Note is required/);
    expect(await rowOf(token)).toMatchObject({ recordId: null, keyHash: null });
    const { recordId } = await create(token);
    await settleMessageSends();
    const { keyHash } = await rowOf(token);
    const emails = sent.length;
    await visitor(token).activities.run({ operationId: OP, appId, activityId: 'act_note_enquiries', typeId: 'rt_enquiries', recordId: recordId!, attributes: { note: 'More' } });
    await settleMessageSends();
    expect(sent.length).toBe(emails);
    expect((await rowOf(token)).keyHash).toBe(keyHash);
  });

  it('deleting the record ends its link', async () => {
    const token = await confirmed();
    const { recordId } = await create(token);
    await settleMessageSends();
    const key = lastKey();
    await db.delete(records).where(and(eq(records.operationId, OP), eq(records.id, recordId!)));
    sent = [];
    await expect(visitor().publicAccess.sendCode({ key, captchaToken: 'ok' })).rejects.toThrow(/no longer available/);
    await settleMessageSends();
    expect(sent).toEqual([]);
  });

  it('someone who has since become a user of the operation is told to sign in', async () => {
    const token = await confirmed('dee@example.com');
    await create(token, { access_email: 'dee@example.com', note: 'x' });
    await settleMessageSends();
    const key = lastKey();
    await inviteUser(db, { email: 'dee@example.com' });
    await addOpUser(db, { operationId: OP, email: 'dee@example.com' });
    await visitor().publicAccess.sendCode({ key, captchaToken: 'ok' });
    await settleMessageSends();
    expect(sent.at(-1)).toMatchObject({ to: 'dee@example.com', subject: 'Please sign in instead' });
    expect(sent.at(-1)!.body).toContain('in Enquire of Bayside office');
  });

  it("with no Runtime address, a form is refused before a code is sent, and a create before it runs", async () => {
    const token = await confirmed();
    const unset = (accessToken: string | null) => appRouter.createCaller({ ...base(), anonymous: true, accessToken, runtimeUrl: null });
    await expect(unset(null).publicAccess.sendCode(form('ann@example.com'))).rejects.toThrow(/FLUXUS_RUNTIME_URL/);
    await expect(unset(token).activities.run({ operationId: OP, appId, activityId: 'act_create_enquiries', typeId: 'rt_enquiries', attributes: { access_email: 'ann@example.com', note: 'x' } }))
      .rejects.toThrow(/FLUXUS_RUNTIME_URL/);
    expect((await rowOf(token)).recordId).toBeNull();
  });

  it('a Runtime address must start with http:// or https://', async () => {
    for (const runtimeUrl of ['localhost:5173', 'run.example']) {
      await expect(appRouter.createCaller({ ...base(), anonymous: true, runtimeUrl }).publicAccess.sendCode(form('ann@example.com'))).rejects.toThrow(/starting with http/);
    }
  });
});

describe('the Console lists platform emails (§8.2)', () => {
  it('with no record and no entry', async () => {
    await visitor().publicAccess.sendCode(form('cat@example.com'));
    await settleMessageSends();
    const list = await as(boss).messages.list({ operationId: OP });
    const code = list.find((m) => m.to === 'cat@example.com');
    expect(code).toMatchObject({ recordId: null, entryId: null, subject: 'Your code', sentBy: null });
  });
});
