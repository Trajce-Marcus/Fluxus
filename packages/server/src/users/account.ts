// The sign-in provider's account for a person who has been added
// (docs/CODE_SIGN_IN.md §4). Nobody makes their own: open sign-up is off at
// the provider, so an account comes from here or not at all, and nobody can
// enter one but by a code emailed to its address.
//
// The provider (Neon Auth) keeps its accounts in this same database, schema
// `neon_auth`. The server writes there in two places: the account, here, and
// the code emailed to its owner (signInCode.ts).

import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import { users } from '../db/schema';
import { platformAdmins } from '../auth';
import { normaliseEmail } from './types';

/**
 * Give the person an account if they have none: no password, their email not
 * yet proven. Only for someone who has been added — invited or active in any
 * organisation — or a platform admin; for anyone else nothing happens. The
 * caller never learns which.
 */
export async function ensureSignInAccount(db: DbOrTx, given: string, admins: Set<string> = platformAdmins()): Promise<void> {
  const email = normaliseEmail(given);
  const rows = await db.select({ name: users.name }).from(users)
    .where(and(eq(users.email, email), inArray(users.status, ['invited', 'active'])));
  if (rows.length === 0 && !admins.has(email)) return;
  const name = rows.find((r) => r.name)?.name ?? '';
  await db.execute(sql`
    insert into neon_auth."user" (name, email, "emailVerified")
    values (${name}, ${email}, false)
    on conflict (email) do nothing`);
}
