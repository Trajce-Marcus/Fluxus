// signIn.prepare (docs/CODE_SIGN_IN.md §4): a person who has been added gets
// an account at the sign-in provider, nobody else does, and the answer never
// says which.

import { beforeAll, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { createDb, type Db } from '../src/db/client';
import { ensureOrg, expireUser, inviteUser, setUserStatus } from '../src/host';
import { appRouter, type AppContext } from '../src/router';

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

describe('signIn.prepare', () => {
  it("fails when the provider's table is not there, for someone who was added", async () => {
    await inviteUser(db, { email: 'early@example.com', orgId: ORG });
    await expect(caller().signIn.prepare({ email: 'early@example.com' })).rejects.toThrow();
  });

  it('makes one account, unproven and with their name, for a person who was added', async () => {
    // As the provider makes it.
    await db.execute(sql`create schema neon_auth`);
    await db.execute(sql`create table neon_auth."user" (id uuid primary key default gen_random_uuid(), name text not null, email text not null unique, "emailVerified" boolean not null)`);
    await inviteUser(db, { email: 'ann@example.com', orgId: 'other' });
    await inviteUser(db, { email: 'ann@example.com', name: 'Ann Lee', orgId: ORG });
    expect(await caller().signIn.prepare({ email: 'Ann@Example.com' })).toEqual({ ok: true });
    expect(await accounts('ann@example.com')).toEqual([{ name: 'Ann Lee', proven: false }]);
    await db.execute(sql`update neon_auth."user" set "emailVerified" = true`);
    await caller().signIn.prepare({ email: 'ann@example.com' });
    expect(await accounts('ann@example.com')).toEqual([{ name: 'Ann Lee', proven: true }]);
  });

  it('makes none for a stranger, or someone suspended or expired — and answers alike', async () => {
    await inviteUser(db, { email: 'sus@example.com', orgId: ORG });
    await setUserStatus(db, { email: 'sus@example.com', orgId: ORG, status: 'suspended' });
    await inviteUser(db, { email: 'gone@example.com', orgId: ORG });
    await expireUser(db, { email: 'gone@example.com', orgId: ORG });
    for (const email of ['stranger@example.com', 'sus@example.com', 'gone@example.com']) {
      expect(await caller().signIn.prepare({ email })).toEqual({ ok: true });
      expect(await accounts(email)).toEqual([]);
    }
  });

  it('makes one for a platform admin, who is in no organisation', async () => {
    vi.stubEnv('FLUXUS_PLATFORM_ADMINS', 'root@example.com');
    await caller().signIn.prepare({ email: 'root@example.com' });
    vi.unstubAllEnvs();
    expect(await accounts('root@example.com')).toEqual([{ name: '', proven: false }]);
  });

  it('does nothing with sign-in off', async () => {
    await inviteUser(db, { email: 'demo@example.com', orgId: ORG });
    expect(await caller({ authConfigured: false, anonymous: false }).signIn.prepare({ email: 'demo@example.com' })).toEqual({ ok: true });
    expect(await accounts('demo@example.com')).toEqual([]);
  });
});
