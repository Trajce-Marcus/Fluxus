// How a page reaches the record it is about (CLIENT_TRUST_BOUNDARY §7,
// PAGE_RECORD_DATA §3). The record's id comes from the URL; its data comes
// from the page's record GET — never the whole record, so nothing the page
// does not show reaches the browser.
//
// An **app record** is an ordinary record. Nothing in the record type marks it
// as an app; the only special thing is how you arrive at the record, which is
// what this module is.

import type { RecordInstance } from '@fluxus/engine';
import type { PageDef } from './pageDef';
import type { PageRuntime } from './runtime';

/**
 * Resolve the page's record:
 *
 * - no declaration ⇒ null: a pure view, whose reads stay untraced;
 * - on a public app, no id ⇒ null too: a visitor's page shows what needs no
 *   record, e.g. the enquiry form (PUBLIC_ACCESS §2, One page);
 * - a record type ⇒ the id supplied by the host (the URL's `record` param).
 *   With a record GET, the GET runs on that record and its answer is the
 *   record's data; without one, the record is its id alone. Nothing is
 *   created.
 *
 * The answer is held as a record whose `customFields` are the GET's answer as
 * it came — a plain object, read through directly (`context.record.job.job_no`
 * reads a nested object, never follows a reference) — and whose `typeRef` is
 * the declared type, which activities on the page's record run against.
 * `pageRecordValue` is how expressions see it.
 */
export async function resolvePageAnchor(
  runtime: PageRuntime,
  def: PageDef,
  recordId?: string,
): Promise<RecordInstance | null> {
  const declared = def.record;
  if (!declared) return null;

  const known = new Set(runtime.store.listRecordTypes().map((rt) => rt.id));
  if (!known.has(declared.type)) {
    throw new Error(`This page is about '${declared.type}', which is not a record type in this model`);
  }
  if (!recordId) {
    if (runtime.client.visitor) return null;
    throw new Error('This page is about a record — open it with a record id');
  }
  let data: Record<string, unknown> = {};
  if (declared.recordGetActivityId) {
    // Checked on the server like every GET: the app, its list, the item's
    // condition, read access to the record ("Record access denied").
    const answer = (await runtime.client.query({ activityId: declared.recordGetActivityId, recordId })).data;
    if (answer === null || answer === undefined) throw new Error('This record is not available');
    if (typeof answer !== 'object' || Array.isArray(answer)) {
      throw new Error(`The page's record GET '${declared.recordGetActivityId}' must answer one object`);
    }
    data = answer as Record<string, unknown>;
  }
  return { id: recordId, typeRef: declared.type, customFields: data, activityHistory: [] };
}

/**
 * Start what the page names as `openingActivityId` (BOOKING §8.6), and answer
 * what went wrong, or null, and what its after hook said (`warn`), both for the
 * page to show: a failure never keeps the page from opening. Only
 * with an app open, so never in the Console's preview, where opening a page
 * must not change anything.
 */
export async function startOpening(runtime: PageRuntime, activityId: string | undefined): Promise<{ failure: string | null; warnings: string[] }> {
  if (!activityId || !runtime.client.appId) return { failure: null, warnings: [] };
  try {
    return { failure: null, warnings: await runtime.client.startOpening(activityId) };
  } catch (err) {
    return { failure: err instanceof Error ? err.message : String(err), warnings: [] };
  }
}

/** The page's record as expressions see it: its data as a plain object, plus
 *  `id`. Null on a pure view. */
export function pageRecordValue(record: RecordInstance | null | undefined): Record<string, unknown> | null {
  return record ? { ...record.customFields, id: record.id } : null;
}
