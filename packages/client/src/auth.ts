// The browser hosts' Neon Auth seam (RBAC_DESIGN §0): sign-in state and the
// session JWT live here so hosts stay shallow — a host renders a form, calls
// this, then hands `getToken` to FluxusClient.connect. The young
// @neondatabase/neon-js SDK (Managed Better Auth client) is used ONLY in this
// module (prefer-established-deps: young dep behind a seam, shallow usage);
// swapping it for raw Better Auth REST calls touches nothing outside.
//
// Nobody makes an account here (docs/CODE_SIGN_IN.md §4): the server makes one
// for a person who has been added, and either a code emailed to them signs
// them in, or it lets them choose a password. The server sends the code
// (docs/SIGN_IN_EMAILS.md); the provider checks it.
//
// Env posture mirrors the server: no auth URL ⇒ `configured` false, hosts skip
// the sign-in gate and connect tokenless (the unconfigured server is open).

import { createAuthClient } from '@neondatabase/neon-js/auth';
import { createTRPCClient, httpBatchLink, TRPCClientError } from '@trpc/client';
import type { AppRouter } from '@fluxus/server';
import { DEFAULT_URL } from './url';

export interface AuthSession {
  id: string;
  name: string;
  email: string;
}

/** Null when it worked; otherwise what to tell the person. */
export interface AuthAnswer { error: string | null }

export interface HostAuth {
  /** False when no auth URL was provided — skip the sign-in gate entirely. */
  configured: boolean;
  /**
   * The signed-in user, or null (also null when unconfigured). An account
   * whose email is not proven is signed out and answers null — the server
   * refuses it — and `unprovenEmail` then says whose it was.
   */
  session(): Promise<AuthSession | null>;
  /** The email of an account just signed out because it is not proven: they set
   *  their password again, by a code. Null otherwise. */
  unprovenEmail(): string | null;
  signIn(email: string, password: string): Promise<AuthAnswer>;
  /** Email a code to sign in with. Answers alike whether or not one went out.
   *  `operationId`: the one they are signing in to, for the email to name. */
  sendCode(email: string, operationId?: string): Promise<AuthAnswer>;
  signInWithCode(email: string, code: string): Promise<AuthAnswer>;
  /** Email a code to set a password with. Answers alike, as `sendCode` does. */
  sendPasswordCode(email: string, operationId?: string): Promise<AuthAnswer>;
  /** Set the password, first or new, and sign in with it. */
  setPassword(email: string, code: string, password: string): Promise<AuthAnswer>;
  /** Answers an error when they are still signed in. */
  signOut(): Promise<AuthAnswer>;
  /**
   * A currently-valid session JWT for Authorization: Bearer, or null when
   * unconfigured/signed out. Tokens are short-lived (~15 min) — cached here
   * and re-minted just before expiry, so it is safe to call per request.
   */
  getToken(): Promise<string | null>;
}

/** A token's claims, without verifying (the server verifies). */
function claimsOf(jwt: string): Record<string, unknown> {
  try {
    const bytes = Uint8Array.from(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  } catch {
    return {};
  }
}

const errText = (error: unknown): string =>
  (error as { message?: string })?.message ?? 'Authentication failed';

const UNREACHABLE = 'Could not reach the sign-in service — try again';
/** Its session could not be read back after a sign-in that was accepted. */
const NOT_FINISHED = 'Could not finish signing in — try again';
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

/** Our words for what the provider answers to a code (CODE_SIGN_IN §3). */
function codeError(status: number, message: string): string {
  if (status === 429) return 'Too many tries. Wait a minute, then try again.';
  if (/too many attempts/i.test(message)) return 'Too many tries. Ask for a new code.';
  // "User not found" too: nothing here says whether an email has an account.
  if (/otp|user not found/i.test(message)) return 'That code is not right, or has expired';
  return message || 'That did not work — try again';
}

const asEmail = (email: string) => email.trim().toLowerCase();

/** `apiUrl`: our own server, which sends the codes. */
export function createHostAuth(authUrl: string | undefined, apiUrl?: string): HostAuth {
  if (!authUrl) {
    const off = async () => ({ error: 'Auth is not configured' });
    return {
      configured: false,
      session: async () => null,
      unprovenEmail: () => null,
      signIn: off,
      sendCode: off,
      signInWithCode: off,
      sendPasswordCode: off,
      setPassword: off,
      signOut: async () => ({ error: null }),
      getToken: async () => null,
    };
  }

  const client = createAuthClient(authUrl);
  const base = authUrl.replace(/\/$/, '');
  let cached: { token: string; exp: number } | null = null;
  let unproven: string | null = null;
  /** What a code has already done, for someone whose connection dropped before
   *  the rest: a code works once, so trying again must not send it again.
   *  `password` is null for a code that signed them in. */
  let accepted: { email: string; password: string | null } | null = null;

  const getToken = async (): Promise<string | null> => {
    // 30s slack: never hand out a token that expires mid-flight.
    if (cached && cached.exp - 30 > Date.now() / 1000) return cached.token;
    try {
      // Direct fetch, not client.token(): the SDK method resolves empty in
      // the browser; GET /token with the session cookie is the verified
      // path (curl-proven against the live managed service). Read past the
      // provider's own copy of the session, which can say an email is not
      // proven for a while after the code that proved it.
      const res = await fetch(`${base}/token?disableCookieCache=true`, { credentials: 'include' });
      if (!res.ok) return null;
      const { token } = (await res.json()) as { token?: string };
      if (!token) return null;
      const { exp } = claimsOf(token);
      cached = { token, exp: typeof exp === 'number' ? exp : 0 };
      return token;
    } catch {
      return null;
    }
  };

  const signOut = async (): Promise<AuthAnswer> => {
    cached = null;
    accepted = null;
    try {
      const { error } = await client.signOut();
      if (!error) return { error: null };
    } catch {
      // told below
    }
    return { error: 'Could not sign you out — try again' };
  };

  // From the token, which is what the server judges by.
  const session = async (): Promise<AuthSession | null> => {
    const token = await getToken();
    if (!token) return null;
    const claims = claimsOf(token);
    if (typeof claims.sub !== 'string') return null;
    const email = typeof claims.email === 'string' ? claims.email : '';
    if (claims.emailVerified !== true) {
      await signOut();
      unproven = email;
      return null;
    }
    unproven = null;
    // As the server names them: by their email when the account has no name.
    return { id: claims.sub, name: typeof claims.name === 'string' && claims.name ? claims.name : email, email };
  };

  /** After the provider accepted a sign-in: is the person in? */
  const signedIn = async (): Promise<AuthAnswer> => {
    cached = null;
    if (await session()) {
      accepted = null;
      return { error: null };
    }
    return { error: unproven !== null ? 'Set your password first, to confirm your email address' : NOT_FINISHED };
  };

  const post = async (path: string, body: Record<string, string>): Promise<AuthAnswer> => {
    try {
      const res = await fetch(`${base}${path}`, {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
      if (res.ok) return { error: null };
      const { message } = (await res.json().catch(() => ({}))) as { message?: string };
      return { error: codeError(res.status, message ?? '') };
    } catch {
      return { error: UNREACHABLE };
    }
  };

  /** Our server makes the account, if they should have one and have none, and
   *  sends the code. */
  const sendTo = async (email: string, type: 'sign-in' | 'password', operationId?: string): Promise<AuthAnswer> => {
    accepted = null;
    try {
      // No token: there is nobody signed in yet.
      const server = createTRPCClient<AppRouter>({ links: [httpBatchLink({ url: apiUrl ?? DEFAULT_URL })] });
      await server.signIn.sendCode.mutate({ email: asEmail(email), type, operationId });
      return { error: null };
    } catch (err) {
      // With no `data` it is not our server's answer: it was not reached, or
      // something in front of it answered.
      if (!(err instanceof TRPCClientError) || !err.data) return { error: UNREACHABLE };
      return { error: err.data.code === 'BAD_REQUEST' ? 'Enter a full email address' : err.message };
    }
  };

  return {
    configured: true,
    session,
    unprovenEmail: () => unproven,
    // The SDK is inconsistent about failures: some surface as { error }, some
    // as rejected promises (a 401 sign-in rejects). It must settle either way —
    // a rejection escaping wedges the form's busy state.
    signIn: async (email, password) => {
      cached = null;
      unproven = null;
      try {
        const { error } = await client.signIn.email({ email: asEmail(email), password });
        if (error) return { error: errText(error) };
      } catch (err) {
        return { error: errText(err) };
      }
      return signedIn();
    },
    sendCode: (email, operationId) => sendTo(email, 'sign-in', operationId),
    signInWithCode: async (email, code) => {
      if (accepted?.email !== asEmail(email) || accepted.password !== null) {
        const answer = await post('/sign-in/email-otp', { email: asEmail(email), otp: code.trim() });
        if (answer.error) return answer;
        accepted = { email: asEmail(email), password: null };
      }
      return signedIn();
    },
    sendPasswordCode: (email, operationId) => sendTo(email, 'password', operationId),
    setPassword: async (email, code, password) => {
      // Ours to check: the provider looks at the length only after it has used
      // up the code.
      if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
        return { error: `A password has ${PASSWORD_MIN} to ${PASSWORD_MAX} characters` };
      }
      if (accepted?.email !== asEmail(email) || accepted.password !== password) {
        const set = await post('/email-otp/reset-password', { email: asEmail(email), otp: code.trim(), password });
        if (set.error) return set;
        accepted = { email: asEmail(email), password };
      }
      const answer = await post('/sign-in/email', { email: asEmail(email), password });
      return answer.error ? answer : signedIn();
    },
    signOut,
    getToken,
  };
}
