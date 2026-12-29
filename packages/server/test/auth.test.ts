// Auth posture (RBAC_COMPACT "Auth"): env-driven — unconfigured ⇒ the demo
// stub and everything open; configured ⇒ a valid bearer JWT is required, no
// anonymous mode. Signature verification itself is jose + the live JWKS; what
// is ours to test is the posture switch, header parsing, and the roles seam.

import { describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { TRPCError } from '@trpc/server';
import { DEMO_USER } from '@fluxus/engine';
import { createAuth, stubRolesResolver } from '../src/auth';

describe('createAuth — unconfigured (demo posture)', () => {
  const auth = createAuth({});

  it('reports unconfigured', () => {
    expect(auth.configured).toBe(false);
  });

  it('answers the demo stub for any header, including none', async () => {
    expect(await auth.authenticate(null)).toEqual(DEMO_USER);
    expect(await auth.authenticate('Bearer whatever')).toEqual(DEMO_USER);
  });
});

describe('createAuth — configured (session required)', () => {
  const auth = createAuth({ NEON_AUTH_URL: 'https://auth.example.com' });

  it('reports configured', () => {
    expect(auth.configured).toBe(true);
  });

  it('rejects a missing/non-bearer header with UNAUTHORIZED', async () => {
    for (const header of [null, undefined, '', 'Basic abc']) {
      const err = await auth.authenticate(header).catch((e) => e);
      expect(err).toBeInstanceOf(TRPCError);
      expect((err as TRPCError).code).toBe('UNAUTHORIZED');
    }
  });

  it('rejects a malformed token with UNAUTHORIZED (no anonymous fallback)', async () => {
    const err = await auth.authenticate('Bearer not-a-jwt').catch((e) => e);
    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe('UNAUTHORIZED');
  });

  it('accepts NEON_AUTH_BASE_URL as the alternate env name', () => {
    expect(createAuth({ NEON_AUTH_BASE_URL: 'https://auth.example.com' }).configured).toBe(true);
  });
});

describe('an account whose email is not proven (CODE_SIGN_IN §4)', async () => {
  const { publicKey, privateKey } = await generateKeyPair('EdDSA');
  const auth = createAuth({ NEON_AUTH_URL: 'https://auth.example.com' }, createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), alg: 'EdDSA' }] }));
  const bearer = async (claims: Record<string, unknown>) => `Bearer ${await new SignJWT({ email: 'ann@example.com', ...claims })
    .setProtectedHeader({ alg: 'EdDSA' }).setSubject('u1').setIssuer('https://auth.example.com').setExpirationTime('5m').sign(privateKey)}`;

  it('is let in once it is proven', async () => {
    expect(await auth.authenticate(await bearer({ emailVerified: true }))).toEqual({ id: 'u1', name: 'ann@example.com', email: 'ann@example.com', roles: [] });
  });

  it('is refused until then, saying what to do — and when the token does not say', async () => {
    for (const claims of [{ emailVerified: false }, {}, { emailVerified: 'true' }]) {
      const err = await auth.authenticate(await bearer(claims)).catch((e) => e);
      expect(err).toMatchObject({ code: 'UNAUTHORIZED', message: 'Set your password first, to confirm your email address' });
    }
  });
});

describe('roles resolver stubs (filled by RBAC stages 1–2)', () => {
  it('runtime plane: no roles', async () => {
    expect(await stubRolesResolver.runtimeRoles('u1', 'demo/sdm')).toEqual([]);
  });

  it('design plane: open (everyone builds)', async () => {
    expect(await stubRolesResolver.isSolAdmin('u1@example.com', 'demo/sdm')).toBe(true);
  });
});
