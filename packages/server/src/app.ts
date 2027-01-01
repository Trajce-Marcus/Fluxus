// The HTTP shell: one Hono app serving the tRPC router. Hono handlers speak
// fetch Request/Response natively, so tRPC's fetch adapter mounts directly —
// the same app object runs under Node locally (src/index.ts), AWS Lambda
// (src/lambda.ts) and the Vercel bridge (src/vercel.ts) unchanged.
//
// Auth lives at the tRPC seam (RBAC_DESIGN §0.2): createContext runs per
// request, verifying the bearer JWT into context.user before any procedure —
// one code path under every runtime, because they all pass headers through
// untouched. /health stays open; when auth is configured an invalid token
// rejects the whole call, and a missing one all but the calls a visitor may
// make on a public app (`VISITOR_CALLS`, PUBLIC_ACCESS §7).

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { fetchRequestHandler } from '@trpc/server/adapters/fetch';
import { appRouter, type AppContext } from './router';
import { createAuth, createDbRolesResolver, type Auth } from './auth';
import { bindAuthUser } from './host';
import { applySesEvent } from './services/email';
import { receiveSnsMessage, SnsRefused, type SnsDeps } from './services/sns';

/** What the entries construct once at boot; user is added per request. */
export type AppOptions = Omit<AppContext, 'user' | 'authConfigured' | 'waitUntil'> & {
  auth?: Auth;
  /** SES's reports (EMAIL_SERVICE Part 2): the SNS topic they come from —
   *  `FLUXUS_SES_TOPIC_ARN` when absent — and, for tests, the signature check
   *  and the subscription confirmation. */
  sesEvents?: { topicArn?: string } & SnsDeps;
};

export function createApp(options: AppOptions): Hono {
  const { auth = createAuth(), sesEvents = {}, ...base } = options;
  // The live roles resolver (RBAC stage 1): reads user_roles for
  // context.user.roles. Enforcement (record-type read filter) is active only
  // when auth is configured — the env stub keeps everything open.
  const roles = base.roles ?? createDbRolesResolver(base.db);
  const app = new Hono();

  app.use('*', cors());
  app.get('/health', (c) => c.json({ ok: true }));

  // SES's reports on sent emails (EMAIL_SERVICE Part 2), posted by SNS:
  // outside tRPC, since SNS speaks plain HTTP. The signature is checked
  // before the body is trusted; only the configured topic is accepted (403
  // otherwise). A report for an email not found answers 500, so SNS tries
  // again later — it can come before the send's `sent` is saved.
  app.post('/ses/events', async (c) => {
    const topicArn = sesEvents.topicArn ?? process.env.FLUXUS_SES_TOPIC_ARN;
    if (!topicArn) return c.text('SES reports are not configured (FLUXUS_SES_TOPIC_ARN)', 503);
    let event: unknown;
    try {
      event = await receiveSnsMessage(await c.req.text(), topicArn, sesEvents);
    } catch (err) {
      if (err instanceof SnsRefused) {
        console.warn('[ses/events] refused:', err.message);
        return c.text('Forbidden', 403);
      }
      throw err;
    }
    if (event === null) return c.text('ok');
    const outcome = await applySesEvent(base.db, event);
    if (outcome === 'not-found') return c.text('No email with that SES message id yet', 500);
    return c.text(outcome);
  });

  app.all('/trpc/*', (c) =>
    fetchRequestHandler({
      endpoint: '/trpc',
      req: c.req.raw,
      router: appRouter,
      // Throws UNAUTHORIZED (→ 401) when auth is configured and the token is
      // missing/invalid — tRPC turns a createContext failure into an error
      // response for every call in the batch.
      createContext: async (): Promise<AppContext> => {
        const traceHeader = c.req.header('x-fluxus-trace');
        // No token while sign-in is configured: a visitor's call, or nothing
        // (PUBLIC_ACCESS §7.1). It carries no user — only the visitor calls
        // accept it (`VISITOR_CALLS`); everything else answers UNAUTHORIZED
        // as before. A token that is sent is still verified, and a bad one
        // still fails the whole batch.
        const authorization = c.req.header('authorization');
        const anonymous = auth.configured && !authorization;
        const user = anonymous ? undefined : await auth.authenticate(authorization);
        const accessToken = c.req.header('x-fluxus-access') ?? null;
        // First sign-in binds the caller to their invited pool row (email is
        // the invite key; the auth id only exists once they authenticate) and
        // flips `invited` → `active`, in every organisation that has the email.
        // Idempotent and self-disarming: the statement matches only rows with a
        // null auth id, so after the first request it writes nothing. An email that was never invited
        // matches nothing — showing up authenticated does not make you a
        // an org user, which is what keeps this invite-only.
        if (auth.configured && user?.email) {
          await bindAuthUser(base.db, { email: user.email, authUserId: user.id }).catch(() => {});
        }
        // The runtime's waitUntil, when it passed an execution context (Vercel
        // does, through src/vercel.ts) — emails are sent after the answer
        // (EMAIL_SERVICE 1.4). Hono's getter throws when there is none.
        let waitUntil: AppContext['waitUntil'];
        try {
          const executionCtx = c.executionCtx;
          waitUntil = (promise) => executionCtx.waitUntil(promise);
        } catch {
          waitUntil = undefined;
        }
        return { ...base, roles, authConfigured: auth.configured, user, anonymous, accessToken, traceHeader, waitUntil };
      },
    }),
  );

  return app;
}
