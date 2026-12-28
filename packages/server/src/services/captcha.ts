// The CAPTCHA on sending a code (PUBLIC_ACCESS §8.5): Cloudflare Turnstile.
// The browser's widget gives a token; the server checks it with Turnstile
// before anything else. Behind a verifier, so tests pass their own.

export interface CaptchaVerifier {
  /** Whether Turnstile accepts the token. Never throws for a refusal. */
  verify(token: string): Promise<boolean>;
}

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/** Turnstile from the environment (`FLUXUS_TURNSTILE_SECRET_KEY`); null when
 *  unset — sending a code is then refused, never let through unchecked. */
export function turnstileVerifier(env: NodeJS.ProcessEnv = process.env): CaptchaVerifier | null {
  const secret = env.FLUXUS_TURNSTILE_SECRET_KEY;
  if (!secret) return null;
  return {
    async verify(token) {
      if (!token) return false;
      try {
        const res = await fetch(SITEVERIFY, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ secret, response: token }),
        });
        const out = (await res.json()) as { success?: unknown };
        return out.success === true;
      } catch {
        return false;
      }
    },
  };
}
