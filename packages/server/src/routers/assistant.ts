// The AI assistant (docs/AI_ASSISTANT.md). The Console runs the chat and sends
// it whole each time; here it gets the key and the instructions, and what comes
// back is passed on as it is written. Nothing is saved: not the chat, and not
// the model.

import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { ASSISTANT_MODEL, AssistantUnavailableError, claudeAssistant, type AssistantModel, type AssistantProgress, type AssistantReply, type ChatMessage } from '../assistant/claude';
import { INSTRUCTIONS_VERSION, PROPOSE_TOOL, proposalSoFar, readProposal, readReview, reviewSoFar, REVIEW_TOOL, type AssistantProposal, type AssistantReview } from '../assistant/instructions';
import { requireSpendingLeft, tokensOf } from '../assistant/spending';
import { solutions } from '../db/schema';
import { requireSolAdmin } from '../gates';
import { SolutionNotFoundError } from '../host';
import { runApart, setScope, withSpan } from '../perf';
import { rethrow, solutionInput, t, type AppContext } from '../trpc';

/** What came back, for the Console to show and to send again next time. */
export interface AssistantAnswer {
  version: string;
  /** The assistant's turn as it was given, unread: the next call sends it back unchanged. */
  content: unknown[];
  text: string;
  review: AssistantReview | null;
  /** In the right shape, and not checked yet: the Console does that. */
  proposal: AssistantProposal | null;
  /** What the next message must open with: an answer to each tool call. */
  toolResults: unknown[];
  /** What was wrong with the shape of a review or a proposal: send `toolResults`
   *  straight back. Nothing in the answer is shown then. */
  problem: string | null;
}

/** What the Console hears, in order; `answer` comes last, once. */
export type AssistantEvent =
  | { type: 'doing'; doing: string }
  | { type: 'so_far'; text: string; review: AssistantReview | null; proposal: Omit<AssistantProposal, 'call' | 'put' | 'delete'> | null }
  | { type: 'answer'; answer: AssistantAnswer };

/** How often what is written so far is sent. */
const SO_FAR_EVERY_MS = 500;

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
  let proposal: AssistantProposal | null = null;
  let problem: string | null = null;
  const results = reply.content.flatMap((block) => {
    if (block.type !== 'tool_use') return [];
    const read = block.name === REVIEW_TOOL ? readReview(block.input)
      : block.name === PROPOSE_TOOL ? (proposal ? { problem: 'Propose one change at a time' } : readProposal(block.input))
      : { problem: `There is no tool '${block.name}'` };
    if ('review' in read) review = read.review;
    else if ('proposal' in read) proposal = { call: block.id, ...read.proposal };
    else problem ??= read.problem;
    return [{
      type: 'tool_result',
      tool_use_id: block.id,
      ...(!('problem' in read) ? { content: 'review' in read ? 'Shown to the person.' : 'Checked, and shown to the person. Nothing is saved unless a later message says so.' } : { is_error: true, content: `Not shown. ${read.problem}. Give it again in full.` }),
    }];
  });
  // One bad call spoils the answer, so the others in it are not shown either.
  const toolResults = problem === null ? results : results.map((r) => ('is_error' in r ? r : { ...r, is_error: true, content: 'Not shown, because of what is wrong with the other one. Give it again in full.' }));
  const text = reply.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n').trim();
  if (!text && !review && !proposal && problem === null) throw new AssistantUnavailableError('The assistant gave no answer. Try again.');
  return { version: INSTRUCTIONS_VERSION, content: reply.content, text, review: problem === null ? review : null, proposal: problem === null ? proposal : null, toolResults, problem };
}

function eventOf(progress: AssistantProgress): AssistantEvent | null {
  if ('doing' in progress) return { type: 'doing', doing: progress.doing };
  const nothing = { type: 'so_far' as const, text: '', review: null, proposal: null };
  if ('text' in progress) return { ...nothing, text: progress.text };
  if (progress.tool === REVIEW_TOOL) return { ...nothing, review: reviewSoFar(progress.input) };
  return progress.tool === PROPOSE_TOOL ? { ...nothing, proposal: proposalSoFar(progress.input) } : null;
}

/** The call itself. It goes on to its end even if nobody is listening any more,
 *  so that what it cost is counted. */
async function* answering(ctx: AppContext, assistant: AssistantModel, messages: ChatMessage[], orgId: string): AsyncGenerator<AssistantEvent> {
  const events: AssistantEvent[] = [];
  let wake = () => {};
  let ended = false;
  let sentAt = 0;
  const tell = (progress: AssistantProgress) => {
    const event = eventOf(progress);
    if (!event) return;
    if (event.type === 'so_far') {
      if (Date.now() - sentAt < SO_FAR_EVERY_MS) return;
      sentAt = Date.now();
    }
    events.push(event);
    wake();
  };
  const work = runApart(ctx.db, async () => {
    setScope(undefined, ctx.user?.email ?? null, orgId);
    return withSpan('assistant', ASSISTANT_MODEL, () => assistant.ask(messages, tell), tokensOf);
  }).finally(() => { ended = true; wake(); });
  ctx.waitUntil?.(work.catch(() => undefined));
  work.catch(() => undefined); // reported below, if anyone is still there

  while (!ended || events.length > 0) {
    if (events.length === 0) await new Promise<void>((resolve) => { wake = resolve; });
    else yield events.shift()!;
  }
  try {
    yield { type: 'answer', answer: answerOf(await work) };
  } catch (err) {
    said(err);
  }
}

/** Every refusal of the assistant's own reaches the person in its own words. */
function said(err: unknown): never {
  if (err instanceof AssistantUnavailableError) throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: err.message });
  rethrow(err);
}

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

  /** The next answer in a chat, as it comes. `version` is what the chat's first answer said. */
  ask: t.procedure
    .input(z.object({
      solutionId: solutionInput,
      version: z.string().optional(),
      messages: z.array(z.object({
        role: z.enum(['user', 'assistant']),
        content: z.array(z.object({ type: z.string() }).passthrough()).min(1),
      })).min(1),
    }))
    .mutation(async ({ ctx, input }): Promise<AsyncGenerator<AssistantEvent>> => {
      try {
        await requireSolAdmin(ctx, input.solutionId);
        const [solution] = await ctx.db.select({ orgId: solutions.orgId }).from(solutions).where(eq(solutions.id, input.solutionId));
        if (!solution) throw new SolutionNotFoundError(input.solutionId);
        const assistant = assistantOf(ctx);
        if (!assistant) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'The assistant is not set up on this server.' });
        if (input.version !== undefined && input.version !== INSTRUCTIONS_VERSION) {
          throw new TRPCError({ code: 'CONFLICT', message: 'The assistant was updated since this chat began. Start a new chat.' });
        }
        await requireSpendingLeft(ctx.db);
        return answering(ctx, assistant, input.messages as unknown as ChatMessage[], solution.orgId);
      } catch (err) {
        said(err);
      }
    }),
});
