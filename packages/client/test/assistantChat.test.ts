// One chat with the AI assistant (docs/AI_ASSISTANT.md §7): only ever added to.

import { describe, expect, it } from 'vitest';
import type { SolutionModel } from '@fluxus/engine';
import type { AssistantAnswer } from '@fluxus/server';
import { AssistantChat, type AssistantAbout } from '../src/assistantChat';

const model = { attributes: [], recordTypes: [], workflows: [], activities: [{ id: 'act_lend_items', name: 'Lend' }] } as unknown as SolutionModel;
const about: AssistantAbout = { model, pages: [], templates: [], operation: null };
const answer = (over: Partial<AssistantAnswer> = {}): AssistantAnswer => ({
  version: 'v1', content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: 'Yes.' }], text: 'Yes.', review: null, proposal: null, toolResults: [], problem: null, ...over,
});
const result = { type: 'tool_result', tool_use_id: 't1', content: 'Shown to the person.' };

function chatWith(...answers: (AssistantAnswer | Error)[]) {
  const asked: { version?: string; messages: { role: string; content: Record<string, unknown>[] }[] }[] = [];
  const chat = new AssistantChat(async (input) => {
    asked.push(structuredClone(input) as (typeof asked)[number]);
    const next = answers.shift()!;
    if (next instanceof Error) throw next;
    return (async function* () { yield { type: 'doing' as const, doing: 'Reading' }; yield { type: 'answer' as const, answer: next }; })();
  });
  const words = (i: number) => asked[i].messages.at(-1)!.content.map((b) => b.text ?? b.type);
  return { chat, asked, words };
}

describe('a chat', () => {
  it('gives the design once, and sends back every turn unchanged', async () => {
    const { chat, asked, words } = chatWith(answer(), answer());
    expect(await chat.send('Can they renew?', about, 'the Loans workflow')).toEqual({ text: 'Yes.', review: null, proposal: null });
    expect(words(0)).toEqual([expect.stringContaining('act_lend_items'), expect.stringContaining('"operation":null'), 'Open on their screen: the Loans workflow', 'Can they renew?']);
    await chat.send('Twice?', about, 'the Loans workflow');
    expect(asked[1].version).toBe('v1');
    expect(asked[1].messages.slice(0, 2)).toEqual([asked[0].messages[0], { role: 'assistant', content: answer().content }]);
    expect(words(1)).toEqual(['Open on their screen: the Loans workflow', 'Twice?']);
  });

  it('says what was saved since', async () => {
    const { chat, words } = chatWith(answer(), answer());
    await chat.send('Hello', about, 'x');
    const saved = { ...model, activities: [{ ...model.activities[0], name: 'Lend item' }] };
    await chat.send('And now?', { ...about, model: saved, operation: { name: 'City', apps: [] } }, 'x');
    expect(words(1).slice(0, 2)).toEqual([expect.stringContaining('Lend item'), expect.stringContaining('City')]);
  });

  it('opens the next message with the answer to a review', async () => {
    const { chat, asked } = chatWith(answer({ toolResults: [result] }), answer());
    await chat.send('Review', about, 'x');
    await chat.send('Why?', about, 'x');
    expect(asked[1].messages.at(-1)!.content[0]).toEqual(result);
  });

  it('has a review in the wrong shape given again, and gives up in the end', async () => {
    const bad = answer({ problem: 'issues.0.why: Required', toolResults: [{ ...result, is_error: true }] });
    const once = chatWith(bad, answer());
    expect((await once.chat.send('Review', about, 'x')).text).toBe('Yes.');
    expect(once.asked[1].messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    const never = chatWith(bad, bad, bad, bad);
    await expect(never.chat.send('Review', about, 'x')).rejects.toThrow('issues.0.why');
    expect(never.asked).toHaveLength(4);
  });

  it('passes on what comes before the answer', async () => {
    const heard: unknown[] = [];
    await chatWith(answer()).chat.send('Hello', about, 'x', { onProgress: (p) => heard.push(p) });
    expect(heard).toEqual([{ type: 'doing', doing: 'Reading' }]);
  });

  it('has a proposal corrected until the check passes, and gives up when the check does', async () => {
    const proposal = { call: 't1', understood: 'u' } as unknown as AssistantAnswer['proposal'];
    const proposes = answer({ proposal, toolResults: [result] });
    const { chat, asked } = chatWith(proposes, proposes, answer());
    const problems = ['no such field', null];
    expect((await chat.send('Fix it', about, 'x', { check: async () => problems.shift()! })).proposal).toEqual(proposal);
    expect(asked[1].messages.at(-1)!.content).toEqual([{ ...result, is_error: true, content: 'no such field' }]);
    chat.note('They approved it.');
    await chat.send('Thanks', about, 'x');
    expect(asked[2].messages.at(-1)!.content.slice(0, 2)).toEqual([result, { type: 'text', text: 'They approved it.' }]);
    await expect(chatWith(proposes).chat.send('Fix it', about, 'x', { check: async () => { throw new Error('enough'); } })).rejects.toThrow('enough');
  });

  describe('a proposal that would do, while a better one is asked for', () => {
    const proposal = { call: 't1', understood: 'u' } as unknown as AssistantAnswer['proposal'];
    const proposes = answer({ text: '', proposal, toolResults: [result] });
    const wouldDo = { problem: 'it breaks a page', goodEnough: true as const };

    it('is shown when nothing better comes, as if it had been the answer', async () => {
      const { chat, asked } = chatWith(proposes, new Error('busy'), answer());
      expect(await chat.send('Fix it', about, 'x', { check: async () => wouldDo })).toEqual({ text: '', review: null, proposal });
      expect(asked[1].messages.at(-1)!.content).toEqual([{ ...result, is_error: true, content: 'it breaks a page' }]);
      await chat.send('Thanks', about, 'x');
      expect(asked[2].messages.slice(0, 2)).toEqual(asked[1].messages.slice(0, 2));
      expect(asked[2].messages.at(-1)!.content[0]).toEqual(result);
    });

    it('is shown with the words, when it answers in words instead', async () => {
      const { chat, words } = chatWith(proposes, answer(), answer());
      expect(await chat.send('Fix it', about, 'x', { check: async () => wouldDo })).toEqual({ text: 'Yes.', review: null, proposal });
      await chat.send('Thanks', about, 'x');
      expect(words(2)[0]).toContain('shown to the person after all');
    });

    it('is not shown when the design has moved on from it', async () => {
      const checks = [async () => wouldDo, async () => { throw Object.assign(new Error('changed'), { data: { code: 'CONFLICT' } }); }];
      await expect(chatWith(proposes, proposes).chat.send('Fix it', about, 'x', { check: () => checks.shift()!() })).rejects.toThrow('changed');
    });

    it('does not lose a review given beside it', async () => {
      const review = { workflow_id: 'wf' } as unknown as AssistantAnswer['review'];
      expect((await chatWith(answer({ proposal, review, toolResults: [result] }), answer()).chat.send('Fix it', about, 'x', { check: async () => wouldDo })).review).toEqual(review);
    });

    it('gives way to a better one, and is dropped by Stop', async () => {
      const better = { ...proposal, call: 't2' } as AssistantAnswer['proposal'];
      const found = [wouldDo, null];
      expect((await chatWith(proposes, answer({ proposal: better })).chat.send('Fix it', about, 'x', { check: async () => found.shift()! })).proposal).toEqual(better);
      const stop = new AbortController();
      const stopped = chatWith(proposes).chat.send('Fix it', about, 'x', { signal: stop.signal, check: async () => { stop.abort(); return wouldDo; } });
      await expect(stopped).rejects.toThrow();
    });
  });

  it('says so when the connection drops before the answer', async () => {
    const chat = new AssistantChat(async () => (async function* () { yield { type: 'doing' as const, doing: 'Reading' }; })());
    await expect(chat.send('Hello', about, 'x')).rejects.toThrow('connection was lost');
  });

  it('forgets a message that got no answer', async () => {
    const { chat, asked, words } = chatWith(answer(), new Error('busy'), answer());
    await chat.send('One', about, 'x');
    const saved = { ...model, activities: [] };
    await expect(chat.send('Two', { ...about, model: saved }, 'x')).rejects.toThrow('busy');
    await chat.send('Three', { ...about, model: saved }, 'x');
    expect(asked[2].messages).toHaveLength(3);
    expect(words(2)).toEqual([expect.stringContaining('"delete":{"activities":["act_lend_items"]}'), 'Open on their screen: x', 'Three']);
  });
});
