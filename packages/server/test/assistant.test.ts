// The AI assistant's server half (docs/AI_ASSISTANT.md), with a stand-in for
// Claude: who may ask, what is refused, what is shown, what is counted — and
// that the scripts in its guide are right.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { validateExpression, validateFunction, validateScript } from '@fluxus/dsl';
import { AssistantUnavailableError, type AssistantModel, type AssistantProgress, type AssistantReply, type ChatMessage } from '../src/assistant/claude';
import { guide } from '../src/assistant/guide';
import { INSTRUCTIONS_VERSION } from '../src/assistant/instructions';
import { ASSISTANT_DAILY_LIMIT_USD, costOf } from '../src/assistant/spending';
import { createDb, type Db } from '../src/db/client';
import { perfSpans } from '../src/db/schema';
import { ensureOrg, ensureSolution } from '../src/host';
import { deleteSettings, setSettings } from '../src/perf';
import { appRouter, type AppContext } from '../src/router';
import type { AssistantEvent } from '../src/routers/assistant';

const SOLUTION = 'city/library';
let db: Db;
let asked: ChatMessage[][] = [];
let reply: Partial<AssistantReply> | Error;
let progress: AssistantProgress[] = [];
const usage = { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 30, cache_read_input_tokens: 40 };
const assistant: AssistantModel = {
  async ask(messages, tell) {
    asked.push(messages);
    progress.forEach((p) => tell?.(p));
    if (reply instanceof Error) throw reply;
    return { stop_reason: 'end_turn', usage, content: [], ...reply } as AssistantReply;
  },
};
const caller = (over: Partial<AppContext> = {}) => appRouter.createCaller({ db, assistant, ...over });
const messages = [{ role: 'user' as const, content: [{ type: 'text', text: 'Can they renew?' }] }];
async function hear(over: Partial<AppContext> = {}, version?: string): Promise<AssistantEvent[]> {
  const heard: AssistantEvent[] = [];
  for await (const event of await caller(over).assistant.ask({ solutionId: SOLUTION, messages, version })) heard.push(event);
  return heard;
}
async function ask(over: Partial<AppContext> = {}, version?: string) {
  const last = (await hear(over, version)).at(-1);
  if (last?.type !== 'answer') throw new Error('no answer came last');
  return last.answer;
}
const review = {
  workflow_id: 'wf_loans',
  how_it_works: 'Members borrow items.',
  issues: [{ title: 'Nobody can renew', activity_ids: ['act_renew_loans'], status: null, what_happens: 'a', why: 'b', suggested_change: 'c' }],
  questions: [],
};
const gives = (input: unknown) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'give_review', input }] }) as unknown as AssistantReply;

beforeAll(async () => {
  db = await createDb();
  await ensureOrg(db, 'default', 'City');
  await ensureSolution(db, SOLUTION, 'Library');
});
beforeEach(() => { asked = []; progress = []; reply = { content: [{ type: 'text', text: 'Twice.' }] as AssistantReply['content'] }; });

describe('asking', () => {
  it('answers, with the turn to send back next time', async () => {
    expect(await ask()).toEqual({
      version: INSTRUCTIONS_VERSION, content: [{ type: 'text', text: 'Twice.' }], text: 'Twice.', review: null, proposal: null, toolResults: [], problem: null,
    });
    expect(asked).toEqual([messages]);
  });

  it('is for solution admins', async () => {
    const roles = { isSolAdmin: async (email: string) => email === 'ann@example.com' } as unknown as AppContext['roles'];
    const as = (email: string) => ({ authConfigured: true, roles, user: { id: email, name: email, email, roles: [] } }) as unknown as Partial<AppContext>;
    await expect(ask(as('bob@example.com'))).rejects.toThrow('admin of this solution');
    await expect(caller(as('bob@example.com')).assistant.ready({ solutionId: SOLUTION })).rejects.toThrow('admin of this solution');
    expect(asked).toEqual([]);
    expect((await ask(as('ann@example.com'))).text).toBe('Twice.');
  });

  it('says when it is not set up', async () => {
    expect(await caller({ assistant: null }).assistant.ready({ solutionId: SOLUTION })).toEqual({ ready: false });
    expect(await caller().assistant.ready({ solutionId: SOLUTION })).toEqual({ ready: true });
    await expect(ask({ assistant: null })).rejects.toThrow('not set up');
  });

  it('does not go on with a chat begun under other instructions', async () => {
    expect((await ask({}, INSTRUCTIONS_VERSION)).text).toBe('Twice.');
    await expect(ask({}, 'older')).rejects.toThrow('Start a new chat');
  });
});

describe('the answer', () => {
  it('gives a review, and what the next message answers it with', async () => {
    reply = gives(review);
    expect(await ask()).toMatchObject({ review, problem: null, toolResults: [{ type: 'tool_result', tool_use_id: 't1', content: 'Shown to the person.' }] });
  });

  it('asks again for a review in the wrong shape, saying what is wrong', async () => {
    reply = gives({ ...review, issues: [{ title: 'x' }] });
    const answer = await ask();
    expect(answer).toMatchObject({ review: null, problem: expect.stringContaining('issues.0.why'), toolResults: [{ is_error: true, tool_use_id: 't1' }] });
    expect(JSON.stringify(answer.toolResults)).toContain('issues.0.why');
  });

  it('never shows one that was refused or cut off', async () => {
    reply = { ...gives(review), stop_reason: 'max_tokens' };
    await expect(ask()).rejects.toThrow('cut off');
    reply = { content: [{ type: 'text', text: 'Half' }] as AssistantReply['content'], stop_reason: 'refusal' };
    await expect(ask()).rejects.toThrow('would not answer');
    reply = { content: [] };
    await expect(ask()).rejects.toThrow('no answer');
  });

  it('proposes a change, in the right shape or not at all', async () => {
    const proposal = { understood: 'u', assumed: [], what_changes: ['w'], worth_knowing: [], put: { activities: [{ id: 'act_a', name: 'A', attributes: [] }], attributes: [{ key: 'k' }] } };
    const proposes = (over: object) => ({ ...gives({ ...proposal, ...over }), content: [{ type: 'tool_use', id: 't1', name: 'propose_change', input: { ...proposal, ...over } }] }) as unknown as AssistantReply;
    reply = proposes({});
    expect(await ask()).toMatchObject({ problem: null, proposal: { call: 't1', ...proposal, delete: {} }, toolResults: [{ tool_use_id: 't1', content: expect.stringContaining('Nothing is saved') }] });
    for (const [over, why] of [
      [{ delete: { roles: ['role_a'] } }, 'roles'], [{ delete: { recordTypes: ['rt_a'] } }, 'recordTypes'],
      [{ put: { activities: [{ name: 'A' }] } }, 'needs its id'], [{ delete: { activities: ['act_a'] } }, 'more than once: act_a'], [{ what_changes: undefined }, 'what_changes'],
      [{ put: { activities: [{ id: 'act_a' }] } }, 'needs its attributes'], [{ put: { workflows: [{ id: 'wf_a', activities: ['act_a'] }] } }, 'needs its activities'],
      [{ put: { recordTypes: [{ id: 'rt_a', workflow_ref: 'wf_a' }] } }, 'needs its custom_fields'], [{ put: { roles: [{ id: 'role_a', name: 'A\u0000' }] } }, 'NUL'],
    ] as const) {
      reply = proposes(over);
      const answer = await ask();
      expect(answer).toMatchObject({ problem: expect.stringContaining(why), proposal: null, toolResults: [{ is_error: true }] });
      expect(JSON.stringify(answer.toolResults)).toContain(why);
    }
  });

  it('shows neither of two proposals given at once, and says so of both', async () => {
    const input = { understood: 'u', assumed: [], what_changes: ['w'], worth_knowing: [], put: { attributes: [{ key: 'k' }] } };
    reply = { stop_reason: 'tool_use', content: ['t1', 't2'].map((id) => ({ type: 'tool_use', id, name: 'propose_change', input })) } as unknown as AssistantReply;
    expect(await ask()).toMatchObject({ proposal: null, problem: 'Propose one change at a time', toolResults: [
      { tool_use_id: 't1', is_error: true, content: expect.stringContaining('Not shown') }, { tool_use_id: 't2', is_error: true },
    ] });
  });

  it('is shown as it is written', async () => {
    progress = [{ doing: 'Following a loan' }, { tool: 'give_review', input: { workflow_id: 'wf_loans', how_it_works: 'Members bor', issues: [{ title: 'Nobody can renew', why: 'be' }, {}] } }];
    reply = gives(review);
    expect((await hear()).slice(0, 2)).toEqual([
      { type: 'doing', doing: 'Following a loan' },
      { type: 'so_far', text: '', proposal: null, review: { workflow_id: 'wf_loans', how_it_works: 'Members bor', questions: [], issues: [{ title: 'Nobody can renew', activity_ids: [], status: null, what_happens: '', why: 'be', suggested_change: '' }] } },
    ]);
  });

  it('passes on why there is none', async () => {
    reply = new AssistantUnavailableError('its credit has run out');
    await expect(ask()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', message: 'its credit has run out' });
  });
});

it('counts the tokens for the organisation', async () => {
  await db.delete(perfSpans);
  await ask();
  const [span] = await db.select().from(perfSpans).where(eq(perfSpans.kind, 'assistant'));
  expect(span).toMatchObject({ orgId: 'default', outcome: 'ok', counts: { input_tokens: 10, output_tokens: 20, cache_write_tokens: 30, cache_read_tokens: 40 } });
});

describe('the daily limit', () => {
  // Output is US$20 a million tokens.
  const spent = (usd: number, over: Partial<typeof perfSpans.$inferInsert> = {}) => db.insert(perfSpans).values({
    traceId: 't', spanId: 's', side: 'server', kind: 'assistant', name: 'm', startedAt: new Date(), durationMs: 1, outcome: 'ok',
    counts: { input_tokens: 0, output_tokens: usd * 50_000, cache_write_tokens: 0, cache_read_tokens: 0 }, ...over,
  });
  beforeEach(async () => { await db.delete(perfSpans); });

  it('prices each kind of token', () => {
    const million = 1_000_000;
    expect(costOf({ input_tokens: million, output_tokens: million, cache_write_tokens: million, cache_read_tokens: million })).toBeCloseTo(32.2);
  });

  it('stops everyone once today has cost it, before Claude is asked', async () => {
    await spent(ASSISTANT_DAILY_LIMIT_USD - 1);
    expect((await ask()).text).toBe('Twice.');
    await spent(1, { orgId: 'another' });
    asked = [];
    await expect(ask()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', message: expect.stringContaining('today’s limit') });
    expect(asked).toEqual([]);
  });

  it('counts its own calls', async () => {
    reply = { ...reply, usage: { ...usage, output_tokens: ASSISTANT_DAILY_LIMIT_USD * 50_000 } as AssistantReply['usage'] };
    await ask();
    await expect(ask()).rejects.toThrow('today’s limit');
  });

  it('starts a day at midnight in Melbourne', async () => {
    const clock = (at: Date) => at.toLocaleString('sv-SE', { timeZone: 'Australia/Melbourne' });
    const day = clock(new Date()).slice(0, 10);
    const midnight = ['+10:00', '+11:00'].map((offset) => new Date(`${day}T00:00:00${offset}`)).find((at) => clock(at) === `${day} 00:00:00`)!;
    await spent(100, { startedAt: new Date(midnight.getTime() - 1000) });
    expect((await ask()).text).toBe('Twice.');
    await spent(100, { startedAt: midnight });
    await expect(ask()).rejects.toThrow('today’s limit');
  });

  it('leaves out other days, calls that failed, and what a browser logged', async () => {
    await spent(100, { startedAt: new Date(Date.now() - 25 * 60 * 60 * 1000) });
    await spent(0, { outcome: 'error', counts: null });
    await spent(100, { side: 'browser' });
    expect((await ask()).text).toBe('Twice.');
  });

  it('does not run where its calls would not be counted', async () => {
    await setSettings(db, 'platform', { server: 'off' });
    await expect(ask()).rejects.toThrow('performance logging is switched off');
    await deleteSettings(db, 'platform');
    expect(asked).toEqual([]);
  });
});

it('counts a call nobody waited for', async () => {
  await db.delete(perfSpans);
  const answer = await caller().assistant.ask({ solutionId: SOLUTION, messages });
  progress = [{ doing: 'Reading' }];
  await answer.next();
  await answer.return(undefined);
  await expect.poll(async () => (await db.select().from(perfSpans).where(eq(perfSpans.kind, 'assistant'))).length).toBe(1);
});

describe('the scripts in the guide', () => {
  const schema = { types: {
    employees: { fields: { email: { type: 'text' }, allowance: { type: 'int' }, days_taken: { type: 'int' } } },
    requests: { fields: { status: { type: 'text' }, approved_by: { type: 'text' }, start_date: { type: 'date' }, employee: { type: 'fk_ref', fkTarget: 'employees' } } },
    absences: { fields: { status: { type: 'text' }, day: { type: 'date' }, employee: { type: 'fk_ref', fkTarget: 'employees' }, request: { type: 'fk_ref', fkTarget: 'requests' } } },
  } };
  const on = { anchorType: 'requests' };
  const blocks = [...guide.matchAll(/```\n([\s\S]*?)```/g)].map((m) => m[1].trim());
  const errors = (found: { severity: string; message: string }[]) => found.filter((d) => d.severity === 'error').map((d) => d.message);

  it('pass the save check', () => {
    expect(blocks).toHaveLength(4);
    const [query, before, fn, after] = blocks;
    expect(errors(validateExpression(query, schema, on))).toEqual([]);
    expect(errors(validateScript(before, schema, { ...on, mode: 'before' }))).toEqual([]);
    expect(errors(validateFunction(fn, schema))).toEqual([]);
    expect(errors(validateScript(after, schema, on))).toEqual([]);
  });

  it('and so do the ones in its sentences', () => {
    const inline = [...guide.matchAll(/`(context\.record\.[^`\n]+)`/g)].map((m) => m[1]).filter((s) => !s.includes('…') && !s.includes(" = 'Approved'"));
    expect(inline.length).toBeGreaterThan(4);
    // Each is about a request or, where it follows what points at a record, an employee.
    const right = (script: string) => ['requests', 'employees'].some((anchorType) => errors(validateExpression(script, schema, { anchorType })).length === 0);
    expect(inline.filter((script) => !right(script))).toEqual([]);
  });
});
