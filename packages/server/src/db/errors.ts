// A failure of the database, or of the server itself, as the rest of the
// platform may see it. Drizzle's error text is the whole statement with its
// parameters, and an error's text travels: a hook's failure is quoted in the
// activity's, a GET's lands on a history entry, any of them is answered to the
// caller — who, on a public app, is anybody. So the text is replaced **where
// the failure enters** — the store (`DatabaseStore.run`), the services
// (`withSafeFailures`) — and, for a router's own queries, in `rethrow`. What
// really happened goes to the server's log, without the parameters.

import { DrizzleQueryError } from 'drizzle-orm';
import type { ServiceModuleDef } from '@fluxus/dsl';

/** What anyone is told of a failure that is not theirs to fix. */
export const SERVER_FAILURE = 'The server could not complete this — try again';
const ALREADY_EXISTS = 'That already exists';
/** Two activities each waited for the other, and the database stopped this one. */
export const CHANGED_AT_ONCE = 'Someone else was changing this at the same moment. Please try again.';

export class ServerFailureError extends Error {
  /** Whether the caller can act on it: a duplicate, or another's change at the same moment. */
  readonly conflict: boolean;
  constructor(message: string) {
    super(message);
    this.conflict = message !== SERVER_FAILURE;
  }
}

const codeOf = (err: unknown): string | null => {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : null;
};

/** A failed statement, a driver's or Node's own error (both carry a `code`),
 *  or a bug — never a message somebody wrote for the caller to read. */
function isServerFailure(err: unknown): boolean {
  return err instanceof DrizzleQueryError
    || (err instanceof Error && codeOf(err) !== null)
    || err instanceof TypeError || err instanceof RangeError || err instanceof ReferenceError;
}

// One failure can be asked about more than once on its way out (the answer,
// the performance log): it is logged the first time.
const replaced = new WeakMap<object, ServerFailureError>();

/** The error to pass on: a server failure is logged and replaced, anything
 *  else is itself. */
export function safeFailure(err: unknown): unknown {
  if (!isServerFailure(err)) return err;
  const before = replaced.get(err as object);
  if (before) return before;
  const cause = err instanceof DrizzleQueryError ? err.cause : err;
  const code = codeOf(cause);
  const text = cause instanceof Error ? cause.message : String(cause ?? 'unknown');
  console.error(`[server failure]${code ? ` ${code}` : ''} ${text}${err instanceof DrizzleQueryError ? ` — in: ${err.query}` : ''}`);
  const failure = new ServerFailureError(code === '23505' ? ALREADY_EXISTS : code === '40P01' ? CHANGED_AT_ONCE : SERVER_FAILURE);
  replaced.set(err as object, failure);
  return failure;
}

/** Service modules whose functions fail safely: they query on the activity's
 *  connection, beside the store. */
export function withSafeFailures(modules: ServiceModuleDef[]): ServiceModuleDef[] {
  return modules.map((module) => ({
    ...module,
    functions: Object.fromEntries(Object.entries(module.functions).map(([name, def]) => [name, {
      ...def,
      fn: (...args: unknown[]) => {
        try {
          const out = (def.fn as (...a: unknown[]) => unknown)(...args);
          // By its `then`: a Drizzle query is awaited like a promise but is not one.
          return typeof (out as PromiseLike<unknown> | null)?.then === 'function'
            ? Promise.resolve(out).catch((err: unknown) => { throw safeFailure(err); })
            : out;
        } catch (err) {
          throw safeFailure(err);
        }
      },
    }])),
  }));
}
