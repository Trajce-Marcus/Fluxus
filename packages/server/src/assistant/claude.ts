// One call to Claude for the assistant (docs/AI_ASSISTANT.md §7). Behind a
// small seam, so tests answer for it without a key.

import Anthropic from '@anthropic-ai/sdk';
import type { BetaMessageStream } from '@anthropic-ai/sdk/lib/BetaMessageStream';
import { instructions, tools } from './instructions';

/** The model and how hard it thinks: the one place both are set. The model's
 *  prices are in spending.ts. */
export const ASSISTANT_MODEL = 'claude-opus-5-6';
export const ASSISTANT_EFFORT = 'high';
/** A call is stopped here. Vercel ends one at 300 seconds unless set otherwise. */
export const ASSISTANT_TIME_LIMIT_MS = 280_000;

export type ChatMessage = Anthropic.Beta.BetaMessageParam;
export type AssistantReply = Pick<Anthropic.Beta.BetaMessage, 'content' | 'stop_reason' | 'usage'>;

/** What can be shown of an answer before it is finished: a short title of what
 *  it is thinking about, or as much as is written. */
export type AssistantProgress = { doing: string } | { text: string } | { tool: string; input: unknown };

export interface AssistantModel {
  ask(messages: ChatMessage[], tell?: (progress: AssistantProgress) => void): Promise<AssistantReply>;
}

/** Why there is no answer, in words for the person. */
export class AssistantUnavailableError extends Error {}

/** Claude, with the key from the environment (`FLUXUS_ANTHROPIC_API_KEY`); null when unset. */
export function claudeAssistant(env: NodeJS.ProcessEnv = process.env): AssistantModel | null {
  const apiKey = env.FLUXUS_ANTHROPIC_API_KEY;
  if (!apiKey) return null;
  const client = new Anthropic({ apiKey });
  return {
    async ask(messages, tell) {
      const signal = AbortSignal.timeout(ASSISTANT_TIME_LIMIT_MS);
      try {
        const stream = client.beta.messages.stream({
          model: ASSISTANT_MODEL,
          max_tokens: 64_000,
          output_config: { effort: ASSISTANT_EFFORT },
          // Its thinking is not shown, only a short title of each part.
          thinking: { type: 'adaptive', display: 'titles' },
          // The instructions are the same for everyone; the rest is the chat so
          // far. An hour each: a person takes longer than five minutes to read.
          system: [{ type: 'text', text: instructions, cache_control: { type: 'ephemeral', ttl: '1h' } }],
          cache_control: { type: 'ephemeral', ttl: '1h' },
          tools,
          messages,
          betas: ['server-side-fallback-2026-07-01', 'thinking-display-titles-2026-12-01'],
          fallbacks: 'default',
        }, { signal });
        if (tell) follow(stream, tell);
        return await stream.finalMessage();
      } catch (err) {
        if (signal.aborted) throw new AssistantUnavailableError('That took too long, so it was stopped. Try asking about something smaller.');
        throw unavailable(err);
      }
    },
  };
}

function follow(stream: BetaMessageStream, tell: (progress: AssistantProgress) => void): void {
  let title = '';
  let tool = '';
  stream.on('streamEvent', (event) => {
    if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') tool = event.content_block.name;
    if (event.type !== 'content_block_delta' || event.delta.type !== 'thinking_delta') return;
    // Each title ends in a line break; the empty ones only say it is still there.
    title += event.delta.thinking;
    const lines = title.split('\n');
    title = lines.pop() ?? '';
    for (const line of lines) if (line.trim()) tell({ doing: line.trim() });
  });
  stream.on('text', (_delta, text) => tell({ text }));
  stream.on('inputJson', (_delta, input) => tell({ tool, input }));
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
