// What the assistant costs, and the most it may in a day (docs/AI_ASSISTANT.md
// §5). Added up from the performance log, where each call's tokens already are.

import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { perfSpans } from '../db/schema';
import { getSettings } from '../perf';
import { AssistantUnavailableError, type AssistantReply } from './claude';

/** US$ a day, for everyone together. */
export const ASSISTANT_DAILY_LIMIT_USD = 5;
/** Whose midnight a day starts at. */
const DAY_OF = 'Australia/Melbourne';

/** US$ per million tokens for `ASSISTANT_MODEL`: change them together. Kept for
 *  an hour, as claude.ts asks, writing costs twice the input price. */
const PRICE = { input_tokens: 4, output_tokens: 20, cache_write_tokens: 8, cache_read_tokens: 0.2 };
type Tokens = Record<keyof typeof PRICE, number>;
const KINDS = Object.keys(PRICE) as (keyof Tokens)[];

export const tokensOf = ({ usage }: AssistantReply): Tokens => ({
  input_tokens: usage.input_tokens,
  output_tokens: usage.output_tokens,
  cache_write_tokens: usage.cache_creation_input_tokens ?? 0,
  cache_read_tokens: usage.cache_read_input_tokens ?? 0,
});

export const costOf = (tokens: Tokens): number => KINDS.reduce((sum, kind) => sum + tokens[kind] * PRICE[kind], 0) / 1e6;

/** Refuses once today's calls have cost the limit. The call that crosses it is
 *  let finish, and one that failed has no tokens to count, so this is close
 *  rather than exact: the credit with Anthropic is the hard stop. */
export async function requireSpendingLeft(db: Db): Promise<void> {
  // Not logged is not counted, and uncounted there is no limit.
  if (!(await getSettings(db)).server) {
    throw new AssistantUnavailableError('The assistant is unavailable while performance logging is switched off: its daily limit is counted there.');
  }
  const total = (kind: keyof Tokens) => sql<string>`coalesce(sum((${perfSpans.counts}->>${sql.raw(`'${kind}'`)})::numeric), 0)`;
  const [today] = await db
    .select({ input_tokens: total('input_tokens'), output_tokens: total('output_tokens'), cache_write_tokens: total('cache_write_tokens'), cache_read_tokens: total('cache_read_tokens') })
    .from(perfSpans)
    .where(and(eq(perfSpans.kind, 'assistant'), eq(perfSpans.side, 'server'), sql`${perfSpans.startedAt} >= date_trunc('day', now(), ${DAY_OF})`));
  const spent = costOf(Object.fromEntries(KINDS.map((kind) => [kind, Number(today[kind])])) as Tokens);
  if (spent >= ASSISTANT_DAILY_LIMIT_USD) {
    throw new AssistantUnavailableError('The assistant has reached today’s limit. It is available again tomorrow. Everything else works as usual.');
  }
}
