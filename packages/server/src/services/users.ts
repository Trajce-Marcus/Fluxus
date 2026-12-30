// services.users — a hook adds a person to this operation (PUBLIC_ACCESS §11):
// what turns a visitor into a user. Server hosts only.
//
// `services.users.add({ email, name, roleIds })`: the person is put in the
// organisation's pool if they are not there, given entry to this operation,
// and is given the roles named, beside any they hold already — any the solution
// declares, but never Public user. No guard on which: a deliberate exception to the admin tiers
// (gates.ts); hook authors are trusted. Everything is written in the
// activity's transaction, so a failed activity adds nobody.
//
// `services.users.signInLink()` (CODE_SIGN_IN §6): where that person then
// signs in with an emailed code — the operation the script runs in, so the
// script names none. An effect, though it changes nothing: as a read, a model
// save would accept it in a form's conditions, which the browser runs, where
// there is no such service.
//
// `services.users.withRole(roleId)` (BOOKING §8.7): the email addresses of the
// people who hold a role in the operation, for a hook to write to. An effect
// for the same reason.

import { and, eq, gt } from 'drizzle-orm';
import type { ServiceModuleDef } from '@fluxus/dsl';
import { PUBLIC_ROLE, type RunHandle, type SolutionModel } from '@fluxus/engine';
import type { DbOrTx } from '../db/client';
import { publicAccess } from '../db/schema';
import { codeSignInAddress, readRuntimeUrl } from '../runtimeUrl';
import { addOpUser, emailAddress, emailsWithRole, getUser, getUserRoles, inviteUser, normaliseEmail, putUserRoles } from '../users';

export interface UsersServiceDeps {
  operationId: string;
  orgId: string;
  /** The solution's model, for the roles it declares. */
  model: SolutionModel;
  /** The activity's connection — its transaction. */
  connection: () => DbOrTx;
  /** The Runtime's address, as the context has it (`readRuntimeUrl`). */
  runtimeUrl?: string | null;
}

const LABEL = 'services.users.add';
const LINK_LABEL = 'services.users.signInLink';
const ROLE_LABEL = 'services.users.withRole';

export function buildUsersModule(deps: UsersServiceDeps): ServiceModuleDef {
  return {
    name: 'users',
    description: 'Users: add a person to this operation, where they sign in, and who holds a role.',
    functions: {
      add: {
        params: ['user'],
        description:
          'Add a person to this operation as a user: { email, name?, roleIds } — they gain the roles named, any but Public user, and keep those they hold. Call it in the after hook, without queue.',
        kind: 'effect',
        neverQueued: `${LABEL} is part of the activity — call it without queue`,
        mapKeys: { required: ['email', 'roleIds'], optional: ['name'] },
        takesRun: true,
        fn: (user, activity) => add(deps, user, activity as RunHandle | undefined),
      },
      signInLink: {
        params: [],
        description: 'The address where a user of this operation signs in with a code emailed to them, for an email. Call it in the after hook, without queue.',
        kind: 'effect',
        neverQueued: `${LINK_LABEL} answers an address — call it without queue`,
        fn: () => codeSignInAddress(readRuntimeUrl(deps.runtimeUrl), deps.operationId),
      },
      withRole: {
        params: ['roleId'],
        description: 'The email addresses of the people who hold a role in this operation, for an email; an empty list when nobody does. Call it in the after hook, without queue.',
        kind: 'effect',
        neverQueued: `${ROLE_LABEL} answers a list — call it without queue`,
        fn: (roleId) => withRole(deps, roleId),
      },
    },
  };
}

/** What the script asked for, its shape checked — a mistake fails the hook. */
function check(model: SolutionModel, arg: unknown): { email: string; name: string | null; roleIds: string[] } {
  if (arg === null || typeof arg !== 'object' || Array.isArray(arg)) throw new Error(`${LABEL} takes a map — { email: …, name: …, roleIds: […] }`);
  // Without case, as identifiers are (GRAMMAR §1): `roleIds:` arrives as `roleids`.
  const given = new Map(Object.entries(arg).map(([k, v]) => [k.toLowerCase(), v as unknown]));

  const email = given.get('email');
  if (typeof email !== 'string' || !emailAddress.safeParse(normaliseEmail(email)).success) throw new Error(`${LABEL}: 'email' must be an email address`);
  const name = given.get('name') ?? null;
  if (name !== null && typeof name !== 'string') throw new Error(`${LABEL}: 'name' must be text`);
  const roleIds = given.get('roleids');
  if (!Array.isArray(roleIds) || !roleIds.every((r): r is string => typeof r === 'string')) throw new Error(`${LABEL}: 'roleIds' must be a list of role ids`);
  checkRoles(LABEL, model, roleIds);

  return { email: normaliseEmail(email), name: name?.trim() || null, roleIds: [...new Set(roleIds)] };
}

/** Roles a person can hold: any the solution declares, never Public user. */
function checkRoles(label: string, model: SolutionModel, roleIds: string[]): void {
  if (roleIds.includes(PUBLIC_ROLE.id)) throw new Error(`${label}: ${PUBLIC_ROLE.name} is never granted to a person`);
  const declared = new Set((model.access?.roles ?? []).map((r) => r.id));
  const unknown = roleIds.find((r) => !declared.has(r));
  if (unknown !== undefined) throw new Error(`${label}: the solution declares no role '${unknown}'`);
}

async function withRole(deps: UsersServiceDeps, roleId: unknown): Promise<string[]> {
  if (typeof roleId !== 'string') throw new Error(`${ROLE_LABEL} takes a role id, as text`);
  checkRoles(ROLE_LABEL, deps.model, [roleId]);
  return emailsWithRole(deps.connection(), { operationId: deps.operationId, orgId: deps.orgId, roleId });
}

async function add(deps: UsersServiceDeps, arg: unknown, activity: RunHandle | undefined): Promise<null> {
  if (!activity) throw new Error(`${LABEL} is part of an activity — call it in its after hook`);
  const { email, name, roleIds } = check(deps.model, arg);
  const { operationId, orgId } = deps;
  const db = deps.connection();

  const known = await getUser(db, { email, orgId });
  // An administrator ended or paused this person's access. Adding them would
  // look done and let them into nothing.
  if (known && (known.status === 'suspended' || known.status === 'expired')) {
    throw new Error(`${LABEL}: '${email}' is ${known.status} in this organisation — an administrator must reinstate them first`);
  }
  // A name the organisation already holds for someone is not replaced by what
  // a form said.
  await inviteUser(db, { email, orgId, name: known?.name ? null : name });
  await addOpUser(db, { operationId, email, orgId });
  // Without the org, exactly as the Console's own save writes it
  // (routers/users.ts): the row's key includes it, and the lookup does not
  // read it, so a second spelling would leave the person with two rows.
  // Roles are added, never taken (2026-12-30): a member of staff who becomes a
  // customer too stays staff, and a script cannot ask what they hold.
  const held = await getUserRoles(db, { operationId, email });
  await putUserRoles(db, { operationId, email, roleIds: [...new Set([...held, ...roleIds])] });
  // They are a visitor here no longer. The session is ended rather than
  // wiped, so its next call can say why (`requireSession`).
  const now = new Date();
  await db.update(publicAccess).set({ sessionExpiresAt: now })
    .where(and(eq(publicAccess.operationId, operationId), eq(publicAccess.email, email), gt(publicAccess.sessionExpiresAt, now)));
  activity.addUser(email, roleIds);
  return null;
}
