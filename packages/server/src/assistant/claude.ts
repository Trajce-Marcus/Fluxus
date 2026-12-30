// One call to Claude for the assistant (docs/AI_ASSISTANT.md §7). Behind a
// small seam, so tests answer for it without a key.

import Anthropic from '@anthropic-ai/sdk';
import { instructions, tools } from './instructions';

/** The model and how hard it thinks: the one place both are set. The model's
 *  prices are in spending.ts. */
export const ASSISTANT_MODEL = 'claude-opus-5-6';
export const ASSISTANT_EFFORT = 'high';
/** A call is stopped here. Vercel ends one at 300 seconds unless set otherwise. */
export const ASSISTANT_TIME_LIMIT_MS = 280_000;

export type ChatMessage = Anthropic.Beta.BetaMessageParam;
export type AssistantReply = Pick<Anthropic.Beta.BetaMessage, 'content' | 'stop_reason' | 'usage'>;

export interface AssistantModel {
  ask(messages: ChatMessage[]): Promise<AssistantReply>;
}

/** Why there is no answer, in words for the person. */
export class AssistantUnavailableError extends Error {}

/** Claude, with the key from the environment (`FLUXUS_ANTHROPIC_API_KEY`); null when unset. */
export function claudeAssistant(env: NodeJS.ProcessEnv = process.env): AssistantModel | null {
  const apiKey = env.FLUXUS_ANTHROPIC_API_KEY;
  if (!apiKey) return null;
  const client = new Anthropic({ apiKey });
  return {
    async ask(messages) {
      const signal = AbortSignal.timeout(ASSISTANT_TIME_LIMIT_MS);
      try {
        // Streamed so a long answer never waits on one silent response; the
        // Console still gets it whole (§9).
        return await client.beta.messages.stream({
          model: ASSISTANT_MODEL,
          max_tokens: 64_000,
          output_config: { effort: ASSISTANT_EFFORT },
          // The instructions are the same for everyone; the rest is the chat so
          // far. An hour each: a person takes longer than five minutes to read.
          system: [{ type: 'text', text: instructions, cache_control: { type: 'ephemeral', ttl: '1h' } }],
          cache_control: { type: 'ephemeral', ttl: '1h' },
          tools,
          messages,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
        }, { signal }).finalMessage();
      } catch (err) {
        if (signal.aborted) throw new AssistantUnavailableError('That took too long, so it was stopped. Try asking about something smaller.');
        throw unavailable(err);
      }
    },
  };
}

function unavailable(err: unknown): AssistantUnavailableError {
  if (!(err instanceof Anthropic.APIError)) {
    console.error('[assistant]', err);
    return new AssistantUnavailableError('The assistant could not answer. Try again.');
  }
  console.error('[assistant]', err.status, err.type, err.message);
  const outOfCredit = err.status === 402 || err.type === 'billing_error' || err.errorCode === 'enforced_spend_limit_reached'
    // Both the credit and a limit we set can come back as a plain bad request.
    || /credit balance|API usage limits/i.test(err.message);
  if (outOfCredit) return new AssistantUnavailableError('The assistant is unavailable: its credit or monthly limit has run out. Everything else works as usual.');
  if (err.status === 401 || err.status === 403) return new AssistantUnavailableError('The assistant is unavailable: its key was refused.');
  if (err.status === 429 || err.status === undefined || err.status >= 500) return new AssistantUnavailableError('The assistant is busy or cannot be reached. Try again in a minute.');
  return new AssistantUnavailableError('The assistant could not answer. Try again, or start a new chat.');
}
