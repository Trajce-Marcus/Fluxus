// Visitors (docs/PUBLIC_ACCESS.md §7): who is calling on a public app, and
// what their session lets them reach. Everyone on a public app is a visitor —
// signed in or not — holding Public user only; their own roles are never
// used, and a visitor never falls back to the demo user.
//
// Each visitor-callable procedure (`VISITOR_CALLS`, trpc.ts) asks
// `resolveVisitor` first. A call that is not a visitor's goes the ordinary
// way (`resolveUser`, `callAccess`).

import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { PUBLIC_ROLE, type ActivityDef, type ContextUser } from '@fluxus/engine';
import { attachments, publicAccess } from './db/schema';
import { FileNotFoundError, loadFiles, reduceFiles, submittedFiles } from './files';
import { PLATFORM_MAX_BYTES } from './services/blob';
import { getOperation, isPagePublished } from './host';
import { getApp, type App } from './apps';
import { isPublicApp } from './publicAccess';
import { isOpUser } from './users';
import type { AppContext } from './trpc';

/** A `public_access` row as a visitor call reads it. */
export type PublicAccessRow = typeof publicAccess.$inferSelect;

export interface Visitor {
  /** The public app the call names — the only app a visitor reaches. */
  app: App;
  /** The operation it belongs to. */
  operation: { id: string; orgId: string; solutionId: string };
  /** The tab's live session, if its token matched one: the row it is on. */
  row: PublicAccessRow | null;
  /** The tab's session is over and its email is now a user of the operation —
   *  what a call needing the session then says. */
  nowUserOf: string | null;
  /** `context.user` (§2): before the code `visitor`, no email; after it the
   *  confirmed email as id and email, name empty. Roles: Public user only. */
  user: ContextUser;
}

/** SHA-256, hex — codes, keys and session tokens are stored only so (§5). */
export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

const unauthorized = (message = 'Authentication required — send Authorization: Bearer <token>') =>
  new TRPCError({ code: 'UNAUTHORIZED', message });

/** What someone who confirmed their email, and has since become a user of the
 *  operation, is told (PUBLIC_ACCESS §8.3, §11). */
export const nowUser = (operationName: string) =>
  new TRPCError({ code: 'FORBIDDEN', message: `You are now a user of ${operationName} — please sign in and use your apps instead` });

/** What a visitor call says when the tab's session is gone (expired, ended
 *  in another tab, or never started): confirm the email again. */
export const SESSION_ENDED = 'Your session has ended — confirm your email again';

/**
 * Whether this call is a visitor's, and if so who they are (§7.1). It is when
 * the app it names is public — whether or not it carries a sign-in token, so a
 * signed-in user there is a visitor too. A call with no token naming no app,
 * or an app that is not public (or not there), is refused: it has no one to
 * be. Otherwise null — the call goes the ordinary way.
 */
export async function resolveVisitor(ctx: AppContext, operationId: string, appId: string | undefined): Promise<Visitor | null> {
  if (appId === undefined) {
    if (ctx.anonymous) throw unauthorized();
    return null;
  }
  let op: Awaited<ReturnType<typeof getOperation>>;
  try {
    op = await getOperation(ctx.db, operationId);
  } catch (err) {
    if (ctx.anonymous) throw unauthorized();
    throw err;
  }
  const app = await getApp(ctx.db, operationId, appId);
  const usable = app !== null && app.status === 'active' && isPublicApp(app.roleIds)
    && (await isPagePublished(ctx.db, op.solutionId, app.pageId));
  if (!usable) {
    if (ctx.anonymous) throw unauthorized();
    return null;
  }
  const held = await sessionRow(ctx, operationId, app.id);
  const row = held?.sessionExpiresAt && held.sessionExpiresAt > new Date() ? held : null;
  const nowUserOf = held && !row && (await isOpUser(ctx.db, { operationId: op.id, email: held.email, orgId: op.orgId })) ? op.name : null;
  const user: ContextUser = row
    ? { id: row.email, name: '', email: row.email, roles: [PUBLIC_ROLE.id] }
    : { id: 'visitor', name: '', email: null, roles: [PUBLIC_ROLE.id] };
  return { app, operation: { id: op.id, orgId: op.orgId, solutionId: op.solutionId }, row, nowUserOf, user };
}

/** The tab's session (§5): the row whose session token the call carries, on
 *  this app, expired or not. A token matching nothing is no session. */
async function sessionRow(ctx: AppContext, operationId: string, appId: string): Promise<PublicAccessRow | null> {
  if (!ctx.accessToken) return null;
  const [row] = await ctx.db.select().from(publicAccess).where(and(
    eq(publicAccess.sessionHash, sha256(ctx.accessToken)),
    eq(publicAccess.operationId, operationId),
    eq(publicAccess.appId, appId),
  )).limit(1);
  return row ?? null;
}

/** A call that needs the session (§7.2): its row, or UNAUTHORIZED. */
export function requireSession(visitor: Visitor): PublicAccessRow {
  if (visitor.nowUserOf !== null) throw nowUser(visitor.nowUserOf);
  if (!visitor.row) throw unauthorized(SESSION_ENDED);
  return visitor.row;
}

/**
 * A call naming a record (§7.3): only the session's record — the one its
 * magic link points to. Any other, or none yet, is "Record access denied".
 */
export function requireSessionRecord(visitor: Visitor, recordId: string): void {
  const row = requireSession(visitor);
  if (row.recordId === null || row.recordId !== recordId) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'Record access denied' });
  }
}

/**
 * A visitor's files, before their run (§8.4). A file is accepted only if the
 * visitor uploaded it (`added_by` is their email) or it is already on the
 * session's record — so an update form's prefilled files go back; anything
 * else answers "File not found", as an unknown id does. Each of their own
 * uploads has its **real size** read from storage: missing, over the limit
 * (20 MB, or the field's own), or not the size it was declared at → refused,
 * and a pending one's object and row deleted.
 */
export async function checkVisitorFiles(
  ctx: AppContext,
  visitor: Visitor,
  activity: ActivityDef,
  attributes: Record<string, unknown>,
  sessionRecordFields: Record<string, unknown> | null,
): Promise<void> {
  const named = submittedFiles(activity, attributes);
  if (named.length === 0) return;
  const operationId = visitor.operation.id;
  const rows = await loadFiles(ctx.db, operationId, named.map((n) => n.id));
  // In either form: the store hands a record out with its files' details.
  const onRecord = reduceFiles(sessionRecordFields ?? {}).ids;
  for (const { id, def } of named) {
    const row = rows.get(id);
    if (!row) continue; // the run's own lookup says "File not found"
    if (onRecord.has(id)) continue;
    if (!visitor.user.email || row.addedBy !== visitor.user.email) throw new FileNotFoundError([id]);
    const blob = ctx.blob;
    if (!blob?.configured) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'Blob storage is not configured (FLUXUS_R2_*)' });
    const maxMb = def.type_config?.max_size_mb;
    const limit = Math.min(PLATFORM_MAX_BYTES, typeof maxMb === 'number' ? maxMb * 1024 * 1024 : Number.POSITIVE_INFINITY);
    const real = await blob.sizeOf(row.storageKey);
    if (real !== null && real === row.size && real <= limit) continue;
    if (row.status === 'pending') {
      await blob.remove(row.storageKey).catch(() => {});
      if (row.thumbKey) await blob.remove(row.thumbKey).catch(() => {});
      await ctx.db.delete(attachments).where(eq(attachments.id, id));
    }
    const why = real === null ? 'was not uploaded' : real > limit ? 'is too big' : 'is not the size it was said to be';
    throw new TRPCError({ code: 'BAD_REQUEST', message: `'${row.name}' ${why} — pick it again` });
  }
}
