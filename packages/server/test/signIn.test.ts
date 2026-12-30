// signIn.sendCode: a person who has been added gets an account at the sign-in
// provider, nobody else does (docs/CODE_SIGN_IN.md §4); whoever has one is
// emailed a code, in our words (docs/SIGN_IN_EMAILS.md); and the answer never
// says which.

import { createHash } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { createDb, type Db } from '../src/db/client';
import { messages } from '../src/db/schema';
import { addOpUser, ensureOrg, ensureSolution, expireUser, inviteUser, setUserStatus } from '../src/host';
import { appRouter, type AppContext } from '../src/router';
import type { OutgoingEmail } from '../src/services/email';
import { settleMessageSends } from '../src/services/messages';

const ORG = 'bayside';
let db: Db;
const caller = (over: Partial<AppContext> = {}) => appRouter.createCaller({ db, authConfigured: true, anonymous: true, ...over });
const accounts = async (email: string) =>
  (await db.execute(sql`select name, "emailVerified" as proven from neon_auth."user" where email = ${email}`)).rows;

beforeAll(async () => {
  db = await createDb();
  await ensureOrg(db, ORG, 'Bayside');
  await ensureOrg(db, 'other', 'Other');
});

describe('the account', () => {
  it("fails when the provider's table is not there, for someone who was added", async () => {
    await inviteUser(db, { email: 'early@example.com', orgId: ORG });
    await expect(caller().signIn.sendCode({ email: 'early@example.com', type: 'sign-in' })).rejects.toThrow();
  });

  it('makes one account, unproven and with their name, for a person who was added', async () => {
    // As the provider makes it.
    await db.execute(sql`create schema neon_auth`);
    await db.execute(sql`create table neon_auth."user" (id uuid primary key default gen_random_uuid(), name text not null, email text not null unique, "emailVerified" boolean not null)`);
    await inviteUser(db, { email: 'ann@example.com', orgId: 'other' });
    await inviteUser(db, { email: 'ann@example.com', name: 'Ann Lee', orgId: ORG });
    expect(await caller().signIn.sendCode({ email: 'Ann@Example.com', type: 'sign-in' })).toEqual({ ok: true });
    expect(await accounts('ann@example.com')).toEqual([{ name: 'Ann Lee', proven: false }]);
    await db.execute(sql`update neon_auth."user" set "emailVerified" = true`);
    await caller().signIn.sendCode({ email: 'ann@example.com', type: 'sign-in' });
    expect(await accounts('ann@example.com')).toEqual([{ name: 'Ann Lee', proven: true }]);
  });

  it('makes none for a stranger, or someone suspended or expired — and answers alike', async () => {
    await inviteUser(db, { email: 'sus@example.com', orgId: ORG });
    await setUserStatus(db, { email: 'sus@example.com', orgId: ORG, status: 'suspended' });
    await inviteUser(db, { email: 'gone@example.com', orgId: ORG });
    await expireUser(db, { email: 'gone@example.com', orgId: ORG });
    for (const email of ['stranger@example.com', 'sus@example.com', 'gone@example.com']) {
      expect(await caller().signIn.sendCode({ email, type: 'sign-in' })).toEqual({ ok: true });
      expect(await accounts(email)).toEqual([]);
    }
  });

  it('makes one for a platform admin, who is in no organisation', async () => {
    vi.stubEnv('FLUXUS_PLATFORM_ADMINS', 'root@example.com');
    await caller().signIn.sendCode({ email: 'root@example.com', type: 'sign-in' });
    vi.unstubAllEnvs();
    expect(await accounts('root@example.com')).toEqual([{ name: '', proven: false }]);
  });

  it('does nothing with sign-in off', async () => {
    await inviteUser(db, { email: 'demo@example.com', orgId: ORG });
    expect(await caller({ authConfigured: false, anonymous: false }).signIn.sendCode({ email: 'demo@example.com', type: 'sign-in' })).toEqual({ ok: true });
    expect(await accounts('demo@example.com')).toEqual([]);
  });
});

describe('the code', () => {
  const NEON = 'https://auth.test/db/auth';
  const CHECK = '/email-otp/check-verification-otp';
  const SEND = '/email-otp/send-verification-otp';
  const RESET = '/email-otp/request-password-reset';
  const OP = 'bayside-office';
  let sent: OutgoingEmail[];
  let asked: { path: string; origin: string | null; body: Record<string, unknown> }[];
  /** What the provider answers a check with; null: it is not reached. */
  let check: number | null;
  const amazon = { send: async (email: OutgoingEmail) => { sent.push(email); return { messageId: `ses-${sent.length}`, attempts: 1 }; } };
  const amazonRefuses = { send: async () => { throw new Error('MessageRejected: Email address is not verified'); } };

  const ask = async (input: { email: string; type?: 'sign-in' | 'password'; operationId?: string }, over: Partial<AppContext> = {}) => {
    const answer = await caller({ emailSender: amazon, ...over }).signIn.sendCode({ type: 'sign-in', ...input });
    await settleMessageSends();
    return answer;
  };
  const codes = async (identifier: string) =>
    (await db.execute(sql`select value, extract(epoch from "expiresAt" - now())::float as left from neon_auth.verification where identifier = ${identifier}`)).rows as { value: string; left: number }[];
  const kept = async (to: string) => (await db.select().from(messages)).filter((m) => m.toAddress === to);
  const asKept = (code: string) => createHash('sha256').update(code).digest('base64url');
  const codeIn = (email: OutgoingEmail) => /is (\d{6})\./.exec(email.body)![1];

  beforeAll(async () => {
    // As the provider keeps them.
    await db.execute(sql`create table neon_auth.verification (id uuid primary key default gen_random_uuid(), identifier text not null, value text not null, "expiresAt" timestamptz not null, "createdAt" timestamptz not null default now(), "updatedAt" timestamptz not null default now())`);
    await ensureSolution(db, 'inspections', 'Inspections', ORG);
    await db.execute(sql`insert into operations (id, org_id, solution_id, name, time_zone) values (${OP}, ${ORG}, 'inspections', 'Bayside office', 'Australia/Melbourne')`);
    for (const name of ['cus', 'other', 'pass', 'refused', 'unset', 'changed', 'busy', 'twice']) await inviteUser(db, { email: `${name}@example.com`, orgId: ORG });
    await addOpUser(db, { operationId: OP, email: 'cus@example.com', orgId: ORG });
  });
  beforeEach(() => {
    sent = [];
    asked = [];
    check = 200;
    vi.stubEnv('NEON_AUTH_URL', `${NEON}/`);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const path = url.replace(NEON, '');
      asked.push({ path, origin: new Headers(init.headers).get('origin'), body: JSON.parse(String(init.body)) as Record<string, unknown> });
      if (path === CHECK && check === null) throw new TypeError('fetch failed');
      return new Response('{}', { status: path === CHECK ? check! : 200 });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('goes in our email, naming the operation, and is kept as the provider keeps its own', async () => {
    expect(await ask({ email: 'Cus@Example.com', operationId: OP })).toEqual({ ok: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'cus@example.com', fromName: 'Bayside', subject: 'Your code to sign in' });
    expect(sent[0].body).toContain('Your code to sign in to Bayside office is ');
    const code = codeIn(sent[0]);
    const rows = await codes('sign-in-otp-cus@example.com');
    expect(rows.map((r) => r.value)).toEqual([`${asKept(code)}:0`]);
    expect(rows[0].left).toBeGreaterThan(290);
    expect(rows[0].left).toBeLessThanOrEqual(300);
    // Asked whether it accepts the code, and not to send one.
    expect(asked).toEqual([{ path: CHECK, origin: 'https://auth.test', body: { email: 'cus@example.com', type: 'sign-in', otp: code } }]);
    const [message, ...more] = await kept('cus@example.com');
    expect(more).toEqual([]);
    expect(message).toMatchObject({ operationId: OP, recordId: null, entryId: null, status: 'sent' });
    expect(message.body).toContain('is ••••••.');
    expect(message.body).not.toContain(code);
  });

  it('names no operation to someone who is not its user', async () => {
    await ask({ email: 'other@example.com', operationId: OP });
    expect(sent[0]).toMatchObject({ fromName: 'Fluxus' });
    expect(sent[0].body).toMatch(/^Your code to sign in is \d{6}\./);
    expect((await kept('other@example.com'))[0]).toMatchObject({ operationId: null, status: 'sent' });
  });

  it('to set a password is its own kind', async () => {
    await ask({ email: 'pass@example.com', type: 'password' });
    expect(sent[0].subject).toBe('Your code to set your password');
    const code = codeIn(sent[0]);
    expect((await codes('forget-password-otp-pass@example.com')).map((r) => r.value)).toEqual([`${asKept(code)}:0`]);
    expect(asked.map((a) => a.body)).toEqual([{ email: 'pass@example.com', type: 'forget-password', otp: code }]);
  });

  it('is left to the provider when our email is refused, with ours removed', async () => {
    await ask({ email: 'refused@example.com' }, { emailSender: amazonRefuses });
    expect(asked.map((a) => a.path)).toEqual([CHECK, SEND]);
    expect(asked[1].body).toEqual({ email: 'refused@example.com', type: 'sign-in' });
    expect(await codes('sign-in-otp-refused@example.com')).toEqual([]);
    const [message] = await kept('refused@example.com');
    expect(message).toMatchObject({ status: 'failed' });
    expect(message.error).toMatch(/not verified/);
  });

  it('is left to the provider when email is not set up', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await ask({ email: 'unset@example.com', type: 'password' }, { emailSender: null });
    expect(asked.map((a) => a.path)).toEqual([CHECK, RESET]);
    expect(await codes('forget-password-otp-unset@example.com')).toEqual([]);
  });

  it('is left to the provider when it does not accept ours: nothing of ours is sent', async () => {
    check = 400;
    await ask({ email: 'changed@example.com' });
    expect(sent).toEqual([]);
    expect(asked.map((a) => a.path)).toEqual([CHECK, SEND]);
    expect(await codes('sign-in-otp-changed@example.com')).toEqual([]);
  });

  it('is still ours when the provider is busy, or cannot be reached', async () => {
    for (const status of [429, 503, null]) {
      check = status;
      await db.execute(sql`delete from neon_auth.verification`);
      await ask({ email: 'busy@example.com' });
      expect(asked.map((a) => a.path)).not.toContain(SEND);
    }
    expect(sent).toHaveLength(3);
  });

  it('asked for again at once stands; tried wrongly, or after a while, there is a new one', async () => {
    const id = 'sign-in-otp-twice@example.com';
    await ask({ email: 'twice@example.com' });
    await ask({ email: 'twice@example.com' });
    expect(sent).toHaveLength(1);
    await db.execute(sql`update neon_auth.verification set value = replace(value, ':0', ':1') where identifier = ${id}`);
    await ask({ email: 'twice@example.com' });
    expect(sent).toHaveLength(2);
    await db.execute(sql`update neon_auth.verification set "createdAt" = now() - interval '31 seconds' where identifier = ${id}`);
    await ask({ email: 'twice@example.com' });
    expect(sent).toHaveLength(3);
    expect((await codes(id)).map((r) => r.value)).toEqual([`${asKept(codeIn(sent[2]))}:0`]);
  });

  it('is not sent to a stranger, and the answer is the same', async () => {
    expect(await ask({ email: 'nobody@example.com', operationId: OP })).toEqual({ ok: true });
    expect(sent).toEqual([]);
    expect(asked).toEqual([]);
    expect(await kept('nobody@example.com')).toEqual([]);
  });
});
