// The AI assistant (docs/AI_ASSISTANT.md). The Console runs the chat and sends
// it whole each time; here it gets the key and the instructions. Nothing is
// saved: not the chat, and not the model.

import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { ASSISTANT_MODEL, AssistantUnavailableError, claudeAssistant, type AssistantReply, type ChatMessage } from '../assistant/claude';
import { INSTRUCTIONS_VERSION, readReview, REVIEW_TOOL, type AssistantReview } from '../assistant/instructions';
import { solutions } from '../db/schema';
import { requireSolAdmin } from '../gates';
import { SolutionNotFoundError } from '../host';
import { setScope, withSpan } from '../perf';
import { rethrow, solutionInput, t, type AppContext } from '../trpc';

/** What came back, for the Console to show and to send again next time. */
export interface AssistantAnswer {
  version: string;
  /** The assistant's turn as it was given, unread: the next call sends it back unchanged. */
  content: unknown[];
  text: string;
  review: AssistantReview | null;
  /** What the next message must open with: an answer to each tool call. */
  toolResults: unknown[];
  /** The review was not in the right shape: send `toolResults` straight back. */
  again: boolean;
}

const assistantOf = (ctx: AppContext) => (ctx.assistant !== undefined ? ctx.assistant : claudeAssistant());

const STOPPED: Partial<Record<NonNullable<AssistantReply['stop_reason']>, string>> = {
  refusal: 'The assistant would not answer that. Try asking in another way.',
  max_tokens: 'The answer was too long and was cut off, so it is not shown. Try asking about something smaller.',
  model_context_window_exceeded: 'This chat has grown too long. Start a new one.',
};

function answerOf(reply: AssistantReply): AssistantAnswer {
  // Anything but a finished answer is said to be that, never shown as one (§7).
  if (reply.stop_reason !== 'end_turn' && reply.stop_reason !== 'tool_use') {
    throw new AssistantUnavailableError((reply.stop_reason && STOPPED[reply.stop_reason]) || 'The answer did not finish, so it is not shown. Try again.');
  }
  let review: AssistantReview | null = null;
  let again = false;
  const toolResults = reply.content.flatMap((block) => {
    if (block.type !== 'tool_use') return [];
    const read = block.name === REVIEW_TOOL ? readReview(block.input) : { problem: `There is no tool '${block.name}'` };
    if ('review' in read) review = read.review;
    else again = true;
    return [{
      type: 'tool_result',
      tool_use_id: block.id,
      ...('review' in read ? { content: 'Shown to the person.' } : { is_error: true, content: `Not shown. ${read.problem}. Give it again in full.` }),
    }];
  });
  const text = reply.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n').trim();
  if (!text && !review && !again) throw new AssistantUnavailableError('The assistant gave no answer. Try again.');
  return { version: INSTRUCTIONS_VERSION, content: reply.content, text, review, toolResults, again };
}

const usageCounts = ({ usage }: AssistantReply): Record<string, number> => ({
  input_tokens: usage.input_tokens,
  output_tokens: usage.output_tokens,
  cache_write_tokens: usage.cache_creation_input_tokens ?? 0,
  cache_read_tokens: usage.cache_read_input_tokens ?? 0,
});

export const assistantRouter = t.router({
  /** Whether it is set up on this server. */
  ready: t.procedure
    .input(z.object({ solutionId: solutionInput }))
    .query(async ({ ctx, input }): Promise<{ ready: boolean }> => {
      try {
        await requireSolAdmin(ctx, input.solutionId);
        return { ready: assistantOf(ctx) !== null };
      } catch (err) {
        rethrow(err);
      }
    }),

  /** The next answer in a chat. `version` is what the chat's first answer said. */
  ask: t.procedure
    .input(z.object({
      solutionId: solutionInput,
      version: z.string().optional(),
      messages: z.array(z.object({
        role: z.enum(['user', 'assistant']),
        content: z.array(z.object({ type: z.string() }).passthrough()).min(1),
      })).min(1),
    }))
    .mutation(async ({ ctx, input }): Promise<AssistantAnswer> => {
      try {
        await requireSolAdmin(ctx, input.solutionId);
        const [solution] = await ctx.db.select({ orgId: solutions.orgId }).from(solutions).where(eq(solutions.id, input.solutionId));
        if (!solution) throw new SolutionNotFoundError(input.solutionId);
        const assistant = assistantOf(ctx);
        if (!assistant) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'The assistant is not set up on this server.' });
        if (input.version !== undefined && input.version !== INSTRUCTIONS_VERSION) {
          throw new TRPCError({ code: 'CONFLICT', message: 'The assistant was updated since this chat began. Start a new chat.' });
        }
        setScope(undefined, ctx.user?.email ?? null, solution.orgId);
        const reply = await withSpan('assistant', ASSISTANT_MODEL, () => assistant.ask(input.messages as unknown as ChatMessage[]), usageCounts);
        return answerOf(reply);
      } catch (err) {
        if (err instanceof AssistantUnavailableError) throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: err.message });
        rethrow(err);
      }
    }),
});
