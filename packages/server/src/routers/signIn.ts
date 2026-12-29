// Before signing in (docs/SIGN_IN_EMAILS.md; CODE_SIGN_IN.md §4). We make the
// account of a person who has been added, and the code emailed to them; the
// provider checks the code and signs them in.

import { z } from 'zod';
import { ensureSignInAccount } from '../users/account';
import { sendSignInCode } from '../users/signInCode';
import { inBackground } from '../services/messages';
import { emailDeps, emailInput, rethrow, t } from '../trpc';

export const signInRouter = t.router({
  /**
   * Email a code to sign in with, or to set a password with. Needs no sign-in
   * (`VISITOR_CALLS`), and answers the same for every email, before anything
   * is sent, so it tells nobody who has an account. `operationId` is the one
   * they are signing in to, when the address says. With sign-in off there is
   * nothing to do.
   */
  sendCode: t.procedure
    .input(z.object({ email: emailInput, type: z.enum(['sign-in', 'password']), operationId: z.string().min(1).optional() }))
    .mutation(async ({ ctx, input }): Promise<{ ok: true }> => {
      try {
        if (ctx.authConfigured) {
          await ensureSignInAccount(ctx.db, input.email);
          const deps = emailDeps(ctx);
          inBackground(deps, sendSignInCode(deps, { email: input.email, type: input.type, operationId: input.operationId ?? null }));
        }
        return { ok: true };
      } catch (err) {
        rethrow(err);
      }
    }),
});
