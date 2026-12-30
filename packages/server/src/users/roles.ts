// Roles (USERS.md §4) — what a person may do inside one operation. Declared by
// the solution, assigned per operation by its op admin.
//
// Not a membership layer of its own: this is an attribute of being an op user,
// which is why it lives beside `op-users` and why removing someone from an
// operation clears it there.

import { and, eq, isNotNull, notInArray, or } from 'drizzle-orm';
import type { Db, DbOrTx } from '../db/client';
import { opAdmins, opUsers, userRoles, users } from '../db/schema';
import { PUBLIC_ROLE } from '@fluxus/engine';
import { DEFAULT_ORG_ID, normaliseEmail } from './types';

/** A grant of Public user — never given to a person (PUBLIC_ACCESS §2). */
export class PublicRoleGrantError extends Error {
  constructor() { super(`${PUBLIC_ROLE.name} is never granted to a person`); }
}

export interface RoleGrant {
  email: string;
  roleIds: string[];
}

export async function listUserRoles(db: Db, operationId: string): Promise<RoleGrant[]> {
  const rows = await db
    .select({ email: userRoles.email, roleIds: userRoles.roleIds })
    .from(userRoles)
    .where(eq(userRoles.operationId, operationId));
  return rows.map((r) => ({ email: r.email, roleIds: r.roleIds })).sort((a, b) => a.email.localeCompare(b.email));
}

/** The role ids a person holds in an operation. */
export async function getUserRoles(db: DbOrTx, input: { operationId: string; email: string }): Promise<string[]> {
  const rows = await db
    .select({ roleIds: userRoles.roleIds })
    .from(userRoles)
    .where(and(eq(userRoles.operationId, input.operationId), eq(userRoles.email, normaliseEmail(input.email))));
  return [...new Set(rows.flatMap((r) => r.roleIds))];
}

/**
 * The addresses of the people who hold a role in an operation, in order. Only
 * those it means something for: a role without entry grants nothing (an admin
 * row is entry, as in `isOpUser`), and a suspended person's rows are kept.
 */
export async function emailsWithRole(db: DbOrTx, input: { operationId: string; orgId: string; roleId: string }): Promise<string[]> {
  const { operationId, orgId } = input;
  const rows = await db
    .select({ email: userRoles.email, roleIds: userRoles.roleIds })
    .from(userRoles)
    .innerJoin(users, and(eq(users.orgId, orgId), eq(users.email, userRoles.email), notInArray(users.status, ['suspended', 'expired'])))
    .leftJoin(opUsers, and(eq(opUsers.orgId, orgId), eq(opUsers.operationId, operationId), eq(opUsers.email, userRoles.email)))
    .leftJoin(opAdmins, and(eq(opAdmins.orgId, orgId), eq(opAdmins.operationId, operationId), eq(opAdmins.email, userRoles.email)))
    .where(and(eq(userRoles.operationId, operationId), or(isNotNull(opUsers.email), isNotNull(opAdmins.email))));
  return [...new Set(rows.filter((r) => r.roleIds.includes(input.roleId)).map((r) => r.email))].sort();
}

/** Upsert a person's role ids in an operation; an empty list clears the row.
 *  Keyed on email, so roles can be granted to someone invited but never signed
 *  in — the invite-first flow, end to end. */
export async function putUserRoles(db: DbOrTx, input: { operationId: string; email: string; roleIds: string[]; orgId?: string }): Promise<void> {
  const orgId = input.orgId ?? DEFAULT_ORG_ID;
  const email = normaliseEmail(input.email);
  if (input.roleIds.includes(PUBLIC_ROLE.id)) throw new PublicRoleGrantError();
  if (input.roleIds.length === 0) {
    await db.delete(userRoles).where(and(eq(userRoles.operationId, input.operationId), eq(userRoles.email, email)));
    return;
  }
  await db
    .insert(userRoles)
    .values({ orgId, operationId: input.operationId, email, roleIds: input.roleIds })
    .onConflictDoUpdate({ target: [userRoles.orgId, userRoles.operationId, userRoles.email], set: { roleIds: input.roleIds } });
}
