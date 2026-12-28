// The visitor's own calls (docs/PUBLIC_ACCESS.md §7.2). Part 2:
// `publicAccess.open` — a public app opened by its id alone, with no sign-in.
// `sendCode` and `openPage` arrive with Part 3.

import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import { APPS_RECORD_TYPE, type ClientSolutionModel } from '@fluxus/engine';
import { records } from '../db/schema';
import { getOperation, getOrgName, getSolutionModel, getSolutionName, listPublishedPages } from '../host';
import { appFromRow, appListOf, listWorkflowOf, withoutAuthoring } from '../apps';
import { isPublicApp } from '../publicAccess';
import { projectPublicAppModel } from '../projection';
import { rethrow, t } from '../trpc';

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
        const rows = await ctx.db.select().from(records)
          .where(and(eq(records.id, input.appId), eq(records.typeRef, APPS_RECORD_TYPE)))
          .limit(2);
        if (rows.length !== 1) throw new TRPCError({ code: 'NOT_FOUND', message: NOT_AVAILABLE });
        const app = appFromRow(rows[0]);
        if (app.status !== 'active' || !isPublicApp(app.roleIds)) throw new TRPCError({ code: 'NOT_FOUND', message: NOT_AVAILABLE });
        const op = await getOperation(ctx.db, rows[0].operationId);
        const page = (await listPublishedPages(ctx.db, op.solutionId)).find((p) => p.path === app.pageId);
        if (!page) throw new TRPCError({ code: 'NOT_FOUND', message: NOT_AVAILABLE });

        const config = await getSolutionModel(ctx.db, op.solutionId);
        const [list, formGets, orgName, solutionName] = await Promise.all([
          listWorkflowOf(ctx.db, op.solutionId, app.pageId, config),
          appListOf(ctx.db, op.solutionId, app.pageId, config).then((l) => l.formGets),
          getOrgName(ctx.db, op.orgId),
          getSolutionName(ctx.db, op.solutionId),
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
      } catch (err) {
        rethrow(err);
      }
    }),
});
