// The visitor's own calls (docs/PUBLIC_ACCESS.md §7.2): `open` (Part 2) — a
// public app opened by its id alone, with no sign-in; `sendCode` and
// `openPage` (Part 3) — the one-time code, and the 2-hour session a right
// code starts.

import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { and, eq, gt, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { ACCESS_EMAIL, APPS_RECORD_TYPE, PUBLIC_ROLE, compositeSubs, flattenCaptured, isUploadType, validateSubmission, type ActivityDef, type ClientSolutionModel, type ContextUser } from '@fluxus/engine';
import type { Db } from '../db/client';
import { publicAccess, records } from '../db/schema';
import { findActivity, getOperation, getOrgName, getSolutionModel, getSolutionName, listPublishedPages, loadOperationHost } from '../host';
import { appFromRow, appListOf, isAppRecord, listWorkflowOf, withoutAuthoring, type App } from '../apps';
import { isPublicApp, publicListFindings } from '../publicAccess';
import { projectPublicAppModel } from '../projection';
import { isOpUser } from '../users';
import { normaliseEmail } from '../users/types';
import { sesSender } from '../services/email';
import { sendPlatformEmail } from '../services/messages';
import { consoleNotifySink } from '../services/notify';
import { turnstileVerifier } from '../services/captcha';
import { sha256 } from '../visitors';
import { rethrow, t, type AppContext } from '../trpc';

/** One answer for every app that cannot be opened this way — not public,
 *  missing, expired, its page unpublished — so the address tells nobody which. */
const NOT_AVAILABLE = 'This app is not available';

export interface PublicAppOpened {
  operationId: string;
  orgId: string;
  solutionId: string;
  orgName: string;
  solutionName: string;
  operationName: string;
  app: { id: string; label: string; pageId: string; definition: string };
  /** Its page's published definition, without what only authoring reads. */
  page: { path: string; def: unknown };
  /** Only what the app needs (§4 B). */
  model: ClientSolutionModel;
}


/** A public app found by its id alone (index `records_apps_id`, §6.4), in
 *  whichever operation holds it — or "not available". */
async function findPublicApp(db: Db, appId: string): Promise<{ app: App; operation: { id: string; orgId: string; solutionId: string; name: string } }> {
  const rows = await db.select().from(records)
    .where(and(eq(records.id, appId), eq(records.typeRef, APPS_RECORD_TYPE)))
    .limit(2);
  if (rows.length !== 1) throw new TRPCError({ code: 'NOT_FOUND', message: NOT_AVAILABLE });
  const app = appFromRow(rows[0]);
  if (app.status !== 'active' || !isPublicApp(app.roleIds)) throw new TRPCError({ code: 'NOT_FOUND', message: NOT_AVAILABLE });
  const op = await getOperation(db, rows[0].operationId);
  return { app, operation: { id: op.id, orgId: op.orgId, solutionId: op.solutionId, name: op.name } };
}

/** What the Runtime needs to show a public app's page (§7.4). */
async function openPublicApp(db: Db, appId: string): Promise<PublicAppOpened> {
  const { app, operation: op } = await findPublicApp(db, appId);
  const page = (await listPublishedPages(db, op.solutionId)).find((p) => p.path === app.pageId);
  if (!page) throw new TRPCError({ code: 'NOT_FOUND', message: NOT_AVAILABLE });
  const config = await getSolutionModel(db, op.solutionId);
  const [list, formGets, orgName, solutionName] = await Promise.all([
    listWorkflowOf(db, op.solutionId, app.pageId, config),
    appListOf(db, op.solutionId, app.pageId, config).then((l) => l.formGets),
    getOrgName(db, op.orgId),
    getSolutionName(db, op.solutionId),
  ]);
  const recordType = (page.def as { record?: { type?: unknown } } | null)?.record?.type;
  const model = projectPublicAppModel(config, {
    listWorkflowId: list?.id ?? null,
    formGets,
    pageRecordType: typeof recordType === 'string' ? recordType : null,
  });
  return {
    operationId: op.id,
    orgId: op.orgId,
    solutionId: op.solutionId,
    orgName,
    solutionName,
    operationName: op.name,
    app: { id: app.id, label: app.label, pageId: app.pageId, definition: app.definition },
    page: { path: page.path, def: withoutAuthoring(page.def) },
    model,
  };
}

// ── The code (§2, §5, §8) ─────────────────────────────────────────────────────

const CODE_MS = 10 * 60 * 1000;
const SESSION_MS = 2 * 60 * 60 * 1000;
const KEY_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_TRIES = 5;
/** Rows with no record whose code — or, once it is used, session — expired
 *  this long ago are deleted (§5). */
const CLEAN_AFTER_MS = 24 * 60 * 60 * 1000;

/** One answer for a wrong code, an expired one and a made-up id (§8.1). */
const WRONG_CODE = 'That code is not right, or it has expired — ask for a new one';

/** The code's hash includes its row's id (§5). */
const codeHash = (rowId: string, code: string) => sha256(`${rowId}:${code}`);
/** 32 random bytes, base64url — a session token or a magic link key (§5). */
export const newSecret = () => randomBytes(32).toString('base64url');
const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The platform's standard wording (§8.2). Only the code is blanked when stored. */
const codeEmail = (code: string) => ({
  subject: 'Your code',
  body: (shown: string) => `Your code is ${shown}.\n\nEnter it on the page to confirm your email address. It works once, within 10 minutes.\n\nIf you did not ask for it, ignore this email.`,
  code,
});
/** `what` is the activity's name — or, from a link, the app's name. */
const notAvailableEmail = (operationName: string, what: string) => ({
  subject: 'Please sign in instead',
  body: `Your email address was just entered in ${what} of ${operationName}. As a user of ${operationName}, please sign in and use your apps instead.\n\nIf this was not you, ignore this email.`,
});

function emailDeps(ctx: AppContext) {
  return { db: ctx.db, blob: ctx.blob, emailSender: ctx.emailSender !== undefined ? ctx.emailSender : sesSender(), smsSender: null, waitUntil: ctx.waitUntil };
}

async function sendCodeEmail(ctx: AppContext, operationId: string, to: string, code: string): Promise<void> {
  const email = codeEmail(code);
  await sendPlatformEmail(emailDeps(ctx), { operationId, recordId: null, to, subject: email.subject, body: email.body(code), storedBody: email.body('••••••') });
}

async function sendNotAvailableEmail(ctx: AppContext, operationId: string, operationName: string, what: string, to: string): Promise<void> {
  const email = notAvailableEmail(operationName, what);
  await sendPlatformEmail(emailDeps(ctx), { operationId, recordId: null, to, subject: email.subject, body: email.body, storedBody: email.body });
}

/** The CAPTCHA, before anything else (§8.5). */
async function checkCaptcha(ctx: AppContext, token: string): Promise<void> {
  const verifier = ctx.captcha !== undefined ? ctx.captcha : turnstileVerifier();
  if (!verifier) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'The CAPTCHA is not configured (FLUXUS_TURNSTILE_SECRET_KEY)' });
  if (!(await verifier.verify(token))) throw new TRPCError({ code: 'BAD_REQUEST', message: 'The check that you are not a robot failed — try again' });
}

/** An activity without its file fields — composite cells included — and their
 *  keys, a cell's as `attr.sub`. */
function withoutFileFields(activity: ActivityDef): { form: ActivityDef; fileKeys: Set<string> } {
  const fileKeys = new Set<string>();
  const attributes = activity.attributes.flatMap((attr) => {
    if (isUploadType(attr.type)) {
      fileKeys.add(attr.key);
      return [];
    }
    const subs = compositeSubs(attr);
    if (!subs) return [attr];
    for (const sub of subs) if (isUploadType(sub.type)) fileKeys.add(`${attr.key}.${sub.key}`);
    return [{ ...attr, sub_attributes: subs.filter((sub) => !isUploadType(sub.type)) }];
  });
  return { form: { ...activity, attributes }, fileKeys };
}

const visitorBeforeCode: ContextUser = { id: 'visitor', name: '', email: null, roles: [PUBLIC_ROLE.id] };

export const publicAccessRouter = t.router({
  /**
   * Open a public app by its id (§7.2, §7.4): what the Runtime needs to show
   * its page with no sign-in — instead of connect's calls. The app is found
   * by its id alone (index `records_apps_id`, §6.4), in whichever operation
   * holds it.
   */
  open: t.procedure
    .input(z.object({ appId: z.string().min(1) }))
    .query(async ({ ctx, input }): Promise<PublicAppOpened> => {
      try {
        return await openPublicApp(ctx.db, input.appId);
      } catch (err) {
        rethrow(err);
      }
    }),

  /**
   * Send a one-time code (§8.1, §8.3) — for a form (the app, the create
   * activity, its attributes) or for a magic link (its key). The CAPTCHA is
   * checked first. A form's attributes are validated except its file fields
   * (their files upload after the code); its `access_email` is where the code
   * goes. An email that is a user of this operation gets "not available"
   * instead, and no row is made. Always answers a `publicAccessId` — made up
   * when no row was made, so the answer tells nobody which emails have
   * accounts. Nothing runs, nothing is saved but the row.
   */
  sendCode: t.procedure
    .input(z.union([
      z.object({ appId: z.string().min(1), activityId: z.string().min(1), attributes: z.record(z.string(), z.unknown()).default({}), waived: z.record(z.string(), z.string()).default({}), captchaToken: z.string() }),
      z.object({ key: z.string().min(1), captchaToken: z.string() }),
    ]))
    .mutation(async ({ ctx, input }): Promise<{ publicAccessId: string }> => {
      try {
        await checkCaptcha(ctx, input.captchaToken);
        if ('key' in input) {
          const [row] = await ctx.db.select().from(publicAccess)
            .where(and(eq(publicAccess.keyHash, sha256(input.key)), gt(publicAccess.keyExpiresAt, new Date())))
            .limit(1);
          if (!row) return { publicAccessId: randomUUID() };
          const op = await getOperation(ctx.db, row.operationId);
          if (await isOpUser(ctx.db, { operationId: op.id, email: row.email, orgId: op.orgId })) {
            const [appRow] = await ctx.db.select().from(records)
              .where(and(eq(records.id, row.appId), eq(records.typeRef, APPS_RECORD_TYPE))).limit(1);
            const appName = appRow ? appFromRow(appRow).label : 'an app';
            await sendNotAvailableEmail(ctx, op.id, op.name, appName, row.email);
            return { publicAccessId: row.id };
          }
          const code = newCode();
          await ctx.db.update(publicAccess)
            .set({ codeHash: codeHash(row.id, code), codeExpiresAt: new Date(Date.now() + CODE_MS), codeTries: 0 })
            .where(eq(publicAccess.id, row.id));
          await sendCodeEmail(ctx, op.id, row.email, code);
          return { publicAccessId: row.id };
        }

        const { app, operation: op } = await findPublicApp(ctx.db, input.appId);
        const host = await loadOperationHost(ctx.db, op.id, ctx.sink ?? consoleNotifySink, visitorBeforeCode, { blob: ctx.blob, pdfConverter: ctx.pdfConverter, emailSender: ctx.emailSender, smsSender: ctx.smsSender, waitUntil: ctx.waitUntil });
        host.useApp(app);
        const list = await appListOf(ctx.db, op.solutionId, app.pageId, host.model);
        const activity = findActivity(host, input.activityId);
        if (!activity || !list.ids.has(activity.id)) {
          throw new TRPCError({ code: 'FORBIDDEN', message: `'${input.activityId}' is not on the list of '${app.label}'` });
        }
        if (activity.record_map !== 'CREATE') {
          throw new TRPCError({ code: 'BAD_REQUEST', message: `'${activity.id}' is not a create activity — a code is sent for a form` });
        }
        const findings = publicListFindings(host.model, { id: '', name: '', description: '', activities: [{ activity_ref: activity.id }] });
        if (findings.length > 0) throw new TRPCError({ code: 'BAD_REQUEST', message: findings.join('; ') });

        // Everything but the file fields — their files are not uploaded yet.
        const { form, fileKeys } = withoutFileFields(activity);
        const notFiles = <T,>(bag: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(bag).filter(([k]) => !fileKeys.has(k)));
        const attributes = notFiles(flattenCaptured(activity.attributes, input.attributes));
        const issues = await validateSubmission(host.engine, form, attributes, null, notFiles(input.waived), (r) => !isAppRecord(r));
        if (issues.length > 0) throw new TRPCError({ code: 'BAD_REQUEST', message: issues.map((i) => i.message).join(' · ') });
        const email = normaliseEmail(String(attributes[ACCESS_EMAIL] ?? ''));
        if (!EMAIL_SHAPE.test(email)) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Enter your email address, so a code can be sent to it' });

        if (await isOpUser(ctx.db, { operationId: op.id, email, orgId: op.orgId })) {
          await sendNotAvailableEmail(ctx, op.id, op.name, activity.name, email);
          return { publicAccessId: randomUUID() };
        }
        // No job clears old rows: the next code row in the operation does.
        const longAgo = new Date(Date.now() - CLEAN_AFTER_MS);
        await ctx.db.delete(publicAccess).where(and(
          eq(publicAccess.operationId, op.id),
          isNull(publicAccess.recordId),
          or(
            lt(publicAccess.codeExpiresAt, longAgo),
            and(isNull(publicAccess.codeExpiresAt), lt(publicAccess.sessionExpiresAt, longAgo)),
          ),
        ));
        const id = randomUUID();
        const code = newCode();
        await ctx.db.insert(publicAccess).values({
          id, operationId: op.id, appId: app.id, email,
          codeHash: codeHash(id, code), codeExpiresAt: new Date(Date.now() + CODE_MS), codeTries: 0,
        });
        await sendCodeEmail(ctx, op.id, email, code);
        return { publicAccessId: id };
      } catch (err) {
        rethrow(err);
      }
    }),

  /**
   * Use a code (§8.1, §8.3): one conditional UPDATE — the code matches, has
   * not expired, fewer than 5 wrong tries — clears it and starts a 2-hour
   * session for the tab, so two sends of one code cannot both win. A wrong
   * code counts a try on a real row (5 clear it); wrong, expired and made-up
   * ids get one answer. With a magic link's key the row must be the key's,
   * the key is renewed for 30 days, and the answer carries what the page
   * needs about its record.
   */
  openPage: t.procedure
    .input(z.object({ publicAccessId: z.string().uuid(), code: z.string().trim().min(1), key: z.string().min(1).optional() }))
    .mutation(async ({ ctx, input }): Promise<{ accessToken: string; recordId: string | null; opened?: PublicAppOpened }> => {
      try {
        const token = newSecret();
        const now = new Date();
        const [used] = await ctx.db.update(publicAccess)
          .set({
            codeHash: null,
            codeExpiresAt: null,
            codeTries: 0,
            sessionHash: sha256(token),
            sessionExpiresAt: new Date(now.getTime() + SESSION_MS),
            ...(input.key ? { keyExpiresAt: new Date(now.getTime() + KEY_MS) } : {}),
          })
          .where(and(
            eq(publicAccess.id, input.publicAccessId),
            eq(publicAccess.codeHash, codeHash(input.publicAccessId, input.code)),
            gt(publicAccess.codeExpiresAt, now),
            lt(publicAccess.codeTries, MAX_TRIES),
            ...(input.key ? [eq(publicAccess.keyHash, sha256(input.key)), gt(publicAccess.keyExpiresAt, now)] : []),
          ))
          .returning();
        if (!used) {
          await ctx.db.update(publicAccess)
            .set({
              codeTries: sql`${publicAccess.codeTries} + 1`,
              codeHash: sql`CASE WHEN ${publicAccess.codeTries} + 1 >= ${MAX_TRIES} THEN NULL ELSE ${publicAccess.codeHash} END`,
            })
            .where(and(eq(publicAccess.id, input.publicAccessId), isNotNull(publicAccess.codeHash)));
          throw new TRPCError({ code: 'BAD_REQUEST', message: WRONG_CODE });
        }
        if (!input.key) return { accessToken: token, recordId: used.recordId };
        return { accessToken: token, recordId: used.recordId, opened: await openPublicApp(ctx.db, used.appId) };
      } catch (err) {
        rethrow(err);
      }
    }),
});
