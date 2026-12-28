// Public access (docs/PUBLIC_ACCESS.md). Part 1: the built-in role Public
// user, and what an app carrying it must satisfy — checked when the app is
// saved (`putApp`) and when its page is published (`publishPage`,
// `rollbackPage`), and again when a visitor runs one (Part 3).

import { and, eq, sql } from 'drizzle-orm';
import { ACCESS_EMAIL, APPS_RECORD_TYPE, PUBLIC_ROLE, type SolutionModel } from '@fluxus/engine';
import type { DbOrTx } from './db/client';
import { operations, records } from './db/schema';

/** A public app (§2): Public user is among its roles — and, once saved, its
 *  only one. */
export const isPublicApp = (roleIds: readonly string[]): boolean => roleIds.includes(PUBLIC_ROLE.id);

/**
 * What a public app's list must hold (§2, §6.2): every create activity on it
 * captures `access_email`, where the visitor's code goes. Activities about a
 * record, GETs and pages that only read need none.
 */
export function publicListFindings(config: SolutionModel, workflow: SolutionModel['workflows'][number] | null | undefined): string[] {
  if (!workflow) return [];
  const pool = new Map(config.activities.map((a) => [a.id, a]));
  return workflow.activities.flatMap(({ activity_ref }) => {
    const act = pool.get(activity_ref);
    if (act?.record_map !== 'CREATE') return [];
    const captures = act.attributes.some((u) => 'attribute_ref' in u && u.attribute_ref === ACCESS_EMAIL);
    return captures ? [] : [`'${act.id}' creates a record on a public app, so it needs the attribute '${ACCESS_EMAIL}'`];
  });
}

/** The active public apps made from a page, in every operation of its
 *  solution — what publishing the page has to keep working. */
export async function publicAppsOfPage(db: DbOrTx, solutionId: string, pageId: string): Promise<{ operationId: string; label: string }[]> {
  const rows = await db
    .select({ operationId: records.operationId, fields: records.customFields })
    .from(records)
    .innerJoin(operations, eq(records.operationId, operations.id))
    .where(and(
      eq(operations.solutionId, solutionId),
      eq(records.typeRef, APPS_RECORD_TYPE),
      sql`${records.customFields}->>'page_id' = ${pageId}`,
    ));
  return rows
    .filter((r) => r.fields.status !== 'expired' && isPublicApp(parseRoleIds(r.fields.role_ids)))
    .map((r) => ({ operationId: r.operationId, label: String(r.fields.label) }));
}

function parseRoleIds(text: unknown): string[] {
  try {
    const parsed: unknown = JSON.parse(String(text));
    return Array.isArray(parsed) ? parsed.filter((r): r is string => typeof r === 'string') : [];
  } catch {
    return [];
  }
}
