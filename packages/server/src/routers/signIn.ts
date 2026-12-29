// Before signing in (docs/CODE_SIGN_IN.md §4). The provider sends the codes
// and checks them; what is ours is that a person who has been added has an
// account for it to send one to.

import { z } from 'zod';
import { ensureSignInAccount } from '../users/account';
import { emailInput, rethrow, t } from '../trpc';

export const signInRouter = t.router({
  /**
   * Called before the provider is asked for a code. Needs no sign-in
   * (`VISITOR_CALLS`), and answers the same for every email, so it tells
   * nobody who has been added. With sign-in off there is nothing to prepare.
   */
  prepare: t.procedure
    .input(z.object({ email: emailInput }))
    .mutation(async ({ ctx, input }): Promise<{ ok: true }> => {
      try {
        if (ctx.authConfigured) await ensureSignInAccount(ctx.db, input.email);
        return { ok: true };
      } catch (err) {
        rethrow(err);
      }
    }),
});
