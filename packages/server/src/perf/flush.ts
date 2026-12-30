// Writing a request's spans, once it is known whether they are wanted.

import type { Db } from '../db/client';
import { currentCtx, newTraceId, runRequest, type SpanRow } from './context';
import { getSettings } from './settings';
import { flushSpans } from './store';

/** Decide, now that the request's operation is known, whether this request is
 *  logged at all — and write it if so. Its own function (not inline in the
 *  middleware's `finally`) so no early `return` can replace the procedure's
 *  result. Never throws: a logging failure must not fail the request. */
export async function flushRequest(db: Db, operationId: string | null, collector: SpanRow[]): Promise<void> {
  const settings = await getSettings(db, operationId).catch(() => null);
  if (!settings || !settings.enabled || !settings.server) return; // dropped — nothing measured is written
  const rows = settings.dbCounts
    ? collector
    : collector.filter((s) => s.kind !== 'db_connect').map((s) => ({ ...s, counts: stripDbCounts(s.counts) }));
  await flushSpans(db, rows).catch((err) => {
    console.warn(`[perf] failed to write spans: ${err instanceof Error ? err.message : String(err)}`);
  });
}

function stripDbCounts(counts: Record<string, number> | null): Record<string, number> | null {
  if (!counts) return counts;
  const { db_queries: _q, db_ms: _m, ...rest } = counts;
  return Object.keys(rest).length > 0 ? rest : null;
}

/** Work that goes on after its procedure has answered — a streamed reply, or
 *  one nobody waited for: its spans hang under the same request and are written
 *  when it ends, since the request's own have been written by then. */
export function runApart<T>(db: Db, fn: () => Promise<T>): Promise<T> {
  const request = currentCtx();
  const collector: SpanRow[] = [];
  return runRequest({ traceId: request?.traceId ?? newTraceId(), spanId: request?.spanId ?? newTraceId(), collector }, async () => {
    try {
      return await fn();
    } finally {
      await flushRequest(db, currentCtx()?.operationId ?? null, collector);
    }
  });
}
