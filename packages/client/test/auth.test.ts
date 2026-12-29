// The apps' sign-in door (docs/CODE_SIGN_IN.md §3, §4), over a stand-in for
// the provider and for our own server.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHostAuth } from '../src/index';

const AUTH = 'https://auth.test/db/auth';
const API = 'http://server.test/trpc';

/** The one signed in, as the provider's token says it. */
let claims: Record<string, unknown> | null;
let calls: { path: string; body: Record<string, unknown> | null }[];
/** What a path answers when not simply yes. */
let refuse: Record<string, { status: number; message: string }>;
const jwt = (payload: unknown) => `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const exp = () => Math.floor(Date.now() / 1000) + 900;

beforeEach(() => {
  claims = null;
  calls = [];
  refuse = {};
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const path = url.pathname.replace('/db/auth', '') + url.search;
    const body = typeof init?.body === 'string' && init.body ? JSON.parse(init.body) : null;
    calls.push({ path, body });
    if (refuse[path]) return json({ message: refuse[path].message }, refuse[path].status);
    if (path.startsWith('/trpc/')) return json([{ result: { data: { ok: true } } }]);
    if (path.startsWith('/token')) return claims ? json({ token: jwt({ exp: exp(), ...claims }) }) : json({}, 401);
    if (path === '/sign-out') claims = null;
    return json({ success: true });
  });
});
afterEach(() => vi.unstubAllGlobals());

const ann = { sub: 'u1', email: 'ann@example.com', name: 'Ánn', emailVerified: true };
const auth = () => createHostAuth(AUTH, API);
const paths = () => calls.map((c) => c.path);

describe('who is signed in', () => {
  it('is read from the token, past the kept copy of the session', async () => {
    claims = ann;
    expect(await auth().session()).toEqual({ id: 'u1', name: 'Ánn', email: 'ann@example.com' });
    expect(paths()).toEqual(['/token?disableCookieCache=true']);
    claims = { ...ann, name: '' };
    expect(await auth().session()).toMatchObject({ name: 'ann@example.com' });
  });

  it('is nobody when the email is not proven: signed out, and says whose it was', async () => {
    claims = { ...ann, emailVerified: false };
    const a = auth();
    expect(a.unprovenEmail()).toBeNull();
    expect(await a.session()).toBeNull();
    expect(a.unprovenEmail()).toBe('ann@example.com');
    expect(paths()).toContain('/sign-out');
    expect(await a.getToken()).toBeNull();
  });
});

describe('a code', () => {
  it('is asked of our server, never of the provider', async () => {
    expect(await auth().sendCode(' Ann@Example.com ', 'op1')).toEqual({ error: null });
    expect(await auth().sendPasswordCode('ann@example.com')).toEqual({ error: null });
    expect(calls).toEqual([
      { path: '/trpc/signIn.sendCode?batch=1', body: { 0: { email: 'ann@example.com', type: 'sign-in', operationId: 'op1' } } },
      { path: '/trpc/signIn.sendCode?batch=1', body: { 0: { email: 'ann@example.com', type: 'password' } } },
    ]);
  });

  it('says so when our server refuses', async () => {
    refuse['/trpc/signIn.sendCode?batch=1'] = { status: 500, message: 'x' };
    expect((await auth().sendCode('ann@example.com')).error).not.toBeNull();
    expect(paths()).toEqual(['/trpc/signIn.sendCode?batch=1']);
  });

  it('signs in, or says in our words why not', async () => {
    claims = ann;
    expect(await auth().signInWithCode('ann@example.com', ' 123456 ')).toEqual({ error: null });
    expect(calls[0]).toEqual({ path: '/sign-in/email-otp', body: { email: 'ann@example.com', otp: '123456' } });
    for (const [status, message, said] of [
      [400, 'Invalid OTP', 'That code is not right, or has expired'],
      [400, 'OTP expired', 'That code is not right, or has expired'],
      [400, 'User not found', 'That code is not right, or has expired'],
      [403, 'Too many attempts', 'Too many tries. Ask for a new code.'],
      [429, 'Too many requests', 'Too many tries. Wait a minute, then try again.'],
    ] as const) {
      refuse['/sign-in/email-otp'] = { status, message };
      expect(await auth().signInWithCode('ann@example.com', '1')).toEqual({ error: said });
    }
  });
});

describe('setting a password', () => {
  it('saves it with the code, then signs in with it', async () => {
    claims = ann;
    const a = auth();
    expect(await a.sendPasswordCode('ann@example.com')).toEqual({ error: null });
    expect(await a.setPassword('ann@example.com', '123456', 'correct horse')).toEqual({ error: null });
    expect(paths()).toEqual(['/trpc/signIn.sendCode?batch=1', '/email-otp/reset-password', '/sign-in/email', '/token?disableCookieCache=true']);
  });

  it('does not use up the code on a password that is too short', async () => {
    expect((await auth().setPassword('ann@example.com', '123456', 'short')).error).toMatch(/8 to 128/);
    expect(calls).toEqual([]);
  });
});

describe('a connection that drops', () => {
  /** The first call to the path fails as an unreachable server does. */
  const dropOnce = (path: string) => {
    const real = globalThis.fetch;
    let dropped = false;
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!dropped && url.includes(path)) { dropped = true; throw new TypeError('Failed to fetch'); }
      return real(input, init);
    });
  };

  it('after a right code: trying again finishes, without the used code', async () => {
    claims = ann;
    const a = auth();
    dropOnce('/token');
    expect((await a.signInWithCode('ann@example.com', '123456')).error).toMatch(/try again/);
    refuse['/sign-in/email-otp'] = { status: 400, message: 'Invalid OTP' }; // it works once
    expect(await a.signInWithCode('ann@example.com', '123456')).toEqual({ error: null });
    expect(await a.signInWithCode('ann@example.com', '123456')).toEqual({ error: 'That code is not right, or has expired' });
  });

  it('after a password was set: the same', async () => {
    claims = ann;
    const a = auth();
    dropOnce('/sign-in/email');
    expect((await a.setPassword('ann@example.com', '123456', 'correct horse')).error).toMatch(/try again/);
    refuse['/email-otp/reset-password'] = { status: 400, message: 'Invalid OTP' };
    expect(await a.setPassword('ann@example.com', '123456', 'correct horse')).toEqual({ error: null });
  });

  it('to our server, or something else answering for it, is said in our words', async () => {
    dropOnce('/trpc/');
    expect((await auth().sendCode('ann@example.com')).error).toBe('Could not reach the sign-in service — try again');
    vi.stubGlobal('fetch', async () => new Response('<html>Bad gateway</html>', { status: 502 }));
    expect((await auth().sendCode('ann@example.com')).error).toBe('Could not reach the sign-in service — try again');
  });

  it('on signing out says they are still in', async () => {
    claims = ann;
    const a = auth();
    dropOnce('/sign-out');
    expect((await a.signOut()).error).toMatch(/Could not sign you out/);
    expect(await a.session()).not.toBeNull();
    expect(await a.signOut()).toEqual({ error: null });
    expect(await a.session()).toBeNull();
  });
});
