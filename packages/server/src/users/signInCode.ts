// The code that signs a person in, or lets them set a password
// (docs/SIGN_IN_EMAILS.md). The sign-in provider (Neon Auth) checks it, as it
// checks its own; we make it and email it, so the email is in our words and is
// kept in `messages`.
//
// The provider keeps a code as a row in `neon_auth.verification`, in this same
// database, in a form it does not document. So it is asked whether it accepts
// each code before the code is emailed; when it does not, or our email cannot
// be sent, the provider sends its own.

import { createHash, randomInt } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { operations } from '../db/schema';
import { safeFailure } from '../db/errors';
import { authBaseUrl } from '../auth';
import { sendPlatformEmailNow, type SendDeps } from '../services/messages';
import { isOpUser } from './op-users';
import { normaliseEmail } from './types';

/** What the code is for: signing in, or setting a password. */
export type SignInCodeType = 'sign-in' | 'password';

/** The provider's name for each, and the call that has it send its own. */
const PROVIDER = {
  'sign-in': { type: 'sign-in', send: '/email-otp/send-verification-otp' },
  password: { type: 'forget-password', send: '/email-otp/request-password-reset' },
} as const;

/** Asked again sooner than this, the code already sent stands. */
const AGAIN_AFTER_SECONDS = 30;
/** As long as the provider's own; the screens say so. */
const WORKS_FOR_MINUTES = 5;

const codeEmail = (type: SignInCodeType, operationName: string | null) => {
  const what = type === 'password' ? 'to set your password' : 'to sign in';
  return {
    subject: `Your code ${what}`,
    body: (shown: string) => `Your code ${what}${operationName && type === 'sign-in' ? ` to ${operationName}` : ''} is ${shown}.\n\nEnter it on the page where you asked for it. It works once, within ${WORKS_FOR_MINUTES} minutes.\n\nIf you did not ask for it, ignore this email.`,
  };
};

/** Ask the provider: the status it answers, or null when it was not reached. */
async function askProvider(path: string, body: Record<string, string>): Promise<number | null> {
  const base = authBaseUrl();
  if (!base) return null;
  try {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      // It refuses a call with no origin; its own is one it always knows.
      headers: { 'content-type': 'application/json', origin: new URL(base).origin },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    return res.status;
  } catch {
    return null;
  }
}

/** The operation the email may name: only one the person is a user of, since
 *  anyone can type an address. */
async function theirOperation(db: Db, operationId: string | null, email: string): Promise<{ id: string; name: string } | null> {
  if (operationId === null) return null;
  const [op] = await db.select({ id: operations.id, name: operations.name, orgId: operations.orgId })
    .from(operations).where(eq(operations.id, operationId));
  return op && await isOpUser(db, { operationId: op.id, email, orgId: op.orgId }) ? op : null;
}

/**
 * Email a code to someone who has an account; to anyone else, nothing. Run
 * after the answer, which never says which it was. Never throws.
 */
export async function sendSignInCode(
  deps: SendDeps,
  asked: { email: string; type: SignInCodeType; operationId: string | null },
): Promise<void> {
  const { db } = deps;
  const email = normaliseEmail(asked.email);
  const provider = PROVIDER[asked.type];
  const identifier = `${provider.type}-otp-${email}`;
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const kept = createHash('sha256').update(code).digest('base64url');
  try {
    const account = await db.execute(sql`select 1 from neon_auth."user" where email = ${email}`);
    if (account.rows.length === 0) return;

    let problem: string;
    try {
      // `:0` — no wrong tries yet; one that was tried may be used up.
      const standing = await db.execute(sql`
        select 1 from neon_auth.verification
        where identifier = ${identifier} and value like '%:0' and "expiresAt" > now()
          and "createdAt" > now() - make_interval(secs => ${AGAIN_AFTER_SECONDS})`);
      if (standing.rows.length > 0) return;

      await db.transaction(async (tx) => {
        await tx.execute(sql`delete from neon_auth.verification where identifier = ${identifier}`);
        await tx.execute(sql`
          insert into neon_auth.verification (identifier, value, "expiresAt")
          values (${identifier}, ${`${kept}:0`}, now() + make_interval(mins => ${WORKS_FOR_MINUTES}))`);
      });

      // Asking does not use the code up. Busy, or not reached: not a no.
      const status = await askProvider('/email-otp/check-verification-otp', { email, type: provider.type, otp: code });
      if (status !== null && status >= 400 && status < 500 && status !== 429) {
        problem = `the provider did not accept our code (${status})`;
      } else {
        const operation = await theirOperation(db, asked.operationId, email);
        const words = codeEmail(asked.type, operation?.name ?? null);
        const sent = await sendPlatformEmailNow(deps, {
          operationId: operation?.id ?? null, recordId: null, to: email,
          subject: words.subject, body: words.body(code), storedBody: words.body('••••••'),
        });
        if (sent) return;
        problem = 'our email was not sent; its row in messages says why';
      }
    } catch (err) {
      problem = errorText(err);
    }

    console.warn(`[sign-in code] ${problem} — the provider sends its own`);
    // Ours first, or the provider would find two.
    await db.execute(sql`delete from neon_auth.verification where identifier = ${identifier} and split_part(value, ':', 1) = ${kept}`)
      .catch((err: unknown) => console.warn(`[sign-in code] our code was not removed: ${errorText(err)}`));
    const status = await askProvider(provider.send, asked.type === 'sign-in' ? { email, type: provider.type } : { email });
    if (status === null || status >= 400) console.error(`[sign-in code] no code was sent: the provider answered ${status ?? 'nothing'}`);
  } catch (err) {
    console.error(`[sign-in code] no code was sent: ${errorText(err)}`);
  }
}

const errorText = (err: unknown): string => {
  const safe = safeFailure(err);
  return safe instanceof Error ? safe.message : String(safe);
};
