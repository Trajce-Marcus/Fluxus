// `ok` / `refused` / `error` (docs/PERFORMANCE_LOGGING.md §2): a refusal is
// the pipeline working as designed (a bad submission, a gate closing a door);
// an error is something going wrong. Both are worth timing, but conflating
// them would make "how often does this activity fail" unanswerable.

import { TRPCError } from '@trpc/server';
import type { Outcome } from './context';
import { safeFailure } from '../db/errors';

const REFUSED_CODES = new Set([
  'BAD_REQUEST',
  'FORBIDDEN',
  'UNAUTHORIZED',
  'NOT_FOUND',
  'CONFLICT',
  'PRECONDITION_FAILED',
  'NOT_IMPLEMENTED',
  'UNPROCESSABLE_CONTENT',
  'PAYLOAD_TOO_LARGE',
]);

export function classifyOutcome(err: unknown): { outcome: Outcome; message: string } {
  if (err instanceof TRPCError) {
    // One no procedure translated: tRPC wrapped it, its own text and all.
    const passed = err.code === 'INTERNAL_SERVER_ERROR' && err.cause ? safeFailure(err.cause) : err;
    return { outcome: REFUSED_CODES.has(err.code) ? 'refused' : 'error', message: passed instanceof Error ? passed.message : err.message };
  }
  const passed = safeFailure(err);
  return { outcome: 'error', message: passed instanceof Error ? passed.message : String(passed) };
}
