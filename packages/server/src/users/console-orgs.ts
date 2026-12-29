// Whose Console a person may open (USERS.md §3) — the organisations they own,
// administer, build a solution of, or administer an operation of. Derived from
// those grants, never a stored flag: a separate bit could contradict them.
//
// One answer for two questions: may they open this organisation's Console
// (`hasConsoleAccess`), and which organisations' details, solutions and
// operations may they list (`router.ts`). Until 2026-12-30 the lists asked
// nothing but sign-in, and the first counted a grant in any organisation.

import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { opAdmins, operations, orgAdmins, orgs, solAdmins, solutions } from '../db/schema';
import { normaliseEmail } from './types';
import { isActiveUser } from './pool';

/** The ids of the organisations whose Console this person may open. A suspended
 *  or expired person is no admin there, but an owner still owns (`isOrgOwner`). */
export async function consoleOrgsOf(db: Db, rawEmail: string): Promise<Set<string>> {
  const email = normaliseEmail(rawEmail);
  const [owned, asOrgAdmin, asSolAdmin, asOpAdmin] = await Promise.all([
    db.select({ orgId: orgs.id }).from(orgs).where(eq(orgs.ownerEmail, email)),
    db.select({ orgId: orgAdmins.orgId }).from(orgAdmins).where(eq(orgAdmins.email, email)),
    db.selectDistinct({ orgId: solutions.orgId }).from(solAdmins)
      .innerJoin(solutions, eq(solutions.id, solAdmins.solutionId)).where(eq(solAdmins.email, email)),
    db.selectDistinct({ orgId: operations.orgId }).from(opAdmins)
      .innerJoin(operations, eq(operations.id, opAdmins.operationId)).where(eq(opAdmins.email, email)),
  ]);
  const out = new Set(owned.map((r) => r.orgId));
  for (const orgId of new Set([...asOrgAdmin, ...asSolAdmin, ...asOpAdmin].map((r) => r.orgId))) {
    if (!out.has(orgId) && (await isActiveUser(db, { email, orgId }))) out.add(orgId);
  }
  return out;
}
