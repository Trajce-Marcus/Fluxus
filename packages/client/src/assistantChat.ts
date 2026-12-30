// One chat with the AI assistant (docs/AI_ASSISTANT.md §7). The browser holds
// it and sends it whole each time. It is only ever added to: the assistant
// refuses a chat whose earlier part changed, so what was saved since is said in
// the next message, and an answer that failed leaves no trace.

import { modelChanges } from '@fluxus/engine';
import type { SolutionModel } from '@fluxus/engine';
import type { AssistantAnswer, AssistantEvent, AssistantProposal } from '@fluxus/server';

/** What it is told about the solution. */
export interface AssistantAbout {
  model: SolutionModel;
  /** Every page, and the workflow that is its list, if it has one. */
  pages: { pageId: string; workflowId: string | null }[];
  /** The document templates by name; null when they could not be read. */
  templates: { id: string; name: string }[] | null;
  /** The chosen operation's apps; null when none is chosen or they could not be read. */
  operation: { name: string; apps: { name: string; pageId: string; roleIds: string[] }[] } | null;
}

/** An answer still being written: what it is thinking about, or how far it has got. */
export type AssistantProgress = Exclude<AssistantEvent, { type: 'answer' }>;

export interface AssistantTurn { text: string; review: AssistantAnswer['review']; proposal: AssistantAnswer['proposal'] }

export interface AssistantSendOptions {
  signal?: AbortSignal;
  onProgress?: (progress: AssistantProgress) => void;
  /** Look at a proposal before it is shown: what is wrong with it, for the
   *  assistant to correct, or null. It throws to give up. One that is
   *  `goodEnough` is shown after all if nothing better comes of asking again,
   *  unless a CONFLICT says the design has moved on from it. */
  check?: (proposal: AssistantProposal) => Promise<string | null | { problem: string; goodEnough: true }>;
}

type Block = { type: string; [key: string]: unknown };
type Message = { role: 'user' | 'assistant'; content: Block[] };
type Ask = (input: { version?: string; messages: Message[] }, signal?: AbortSignal) => Promise<AsyncIterable<AssistantEvent>>;

/** How often it may correct what came in the wrong shape. */
const CORRECTIONS = 3;

const text = (value: string): Block => ({ type: 'text', text: value });
const designOf = (about: AssistantAbout) => JSON.stringify({ pages: about.pages, documentTemplates: about.templates, operation: about.operation });

export class AssistantChat {
  private messages: Message[] = [];
  private version: string | undefined;
  /** Owed to the assistant's last turn: the next message opens with it. */
  private toolResults: Block[] = [];
  private readonly notes: string[] = [];
  private told: { model: SolutionModel; design: string } | null = null;

  constructor(private readonly ask: Ask) {}

  /** Something to say with the next message: what became of a proposal. */
  note(words: string): void {
    this.notes.push(words);
  }

  /** Say something. `open` is what is on the person's screen, in words. */
  async send(words: string, about: AssistantAbout, open: string, { signal, onProgress, check }: AssistantSendOptions = {}): Promise<AssistantTurn> {
    let { version, toolResults } = this;
    const messages: Message[] = [...this.messages, {
      role: 'user',
      content: [...toolResults, ...this.notes.map(text), ...this.news(about), text(`Open on their screen: ${open}`), text(words)],
    }];
    const noted = this.notes.length;
    let left = CORRECTIONS;
    // The turn becomes part of the chat only once there is something to show.
    const keep = (turn: AssistantTurn, said = messages, owed = toolResults): AssistantTurn => {
      this.notes.splice(0, noted);
      Object.assign(this, { messages: said, version, toolResults: owed, told: { model: about.model, design: designOf(about) } });
      return turn;
    };
    /** One given beside a proposal that went back is still shown. */
    let review: AssistantTurn['review'] = null;
    /** A proposal that would do, held while a better one is asked for. */
    let held: { turn: AssistantTurn; said: Message[]; owed: Block[] } | null = null;
    try {
      for (;;) {
        let answer: AssistantAnswer | undefined;
        for await (const event of await this.ask({ version, messages }, signal)) {
          if (event.type === 'answer') answer = event.answer;
          else onProgress?.(event);
        }
        signal?.throwIfAborted();
        if (!answer) throw new Error('The connection was lost before the answer came. Try again.');
        version = answer.version;
        messages.push({ role: 'assistant', content: answer.content as Block[] });
        toolResults = answer.toolResults as Block[];
        if (answer.problem !== null) {
          if (left-- === 0) throw new Error(`The assistant could not give an answer that can be shown. ${answer.problem}`);
          messages.push({ role: 'user', content: toolResults });
          continue;
        }
        const { proposal } = answer;
        review = answer.review ?? review;
        const turn = { text: answer.text, review, proposal };
        const wrong = proposal && check ? await check(proposal) : null;
        signal?.throwIfAborted();
        if (wrong !== null) {
          if (typeof wrong !== 'string') held = { turn, said: [...messages], owed: toolResults };
          const problem = typeof wrong === 'string' ? wrong : wrong.problem;
          toolResults = toolResults.map((r) => (r.tool_use_id === proposal?.call ? { ...r, is_error: true, content: problem } : r));
          messages.push({ role: 'user', content: toolResults });
          continue;
        }
        keep(turn);
        if (proposal || !held) return turn;
        // It answered in words instead, so what it had is shown with them.
        this.note('Your last proposal was shown to the person after all, with the problems it adds.');
        return { ...turn, proposal: held.turn.proposal };
      }
    } catch (err) {
      const outOfDate = (err as { data?: { code?: string } | null }).data?.code === 'CONFLICT';
      if (!held || signal?.aborted || outOfDate) throw err;
      return keep(held.turn, held.said, held.owed);
    }
  }

  /** The whole design at first, then only what differs from what it was told. */
  private news(about: AssistantAbout): Block[] {
    const design = designOf(about);
    if (!this.told) return [text(`The solution's design:\n${JSON.stringify(about.model)}`), text(`Its pages and their lists, its document templates, and the chosen operation's apps:\n${design}`)];
    const changes = modelChanges(this.told.model, about.model);
    return [
      ...(changes ? [text(`Saved since you were given the design. These items replace the ones you have, and those under "delete" are gone:\n${JSON.stringify(changes)}`)] : []),
      ...(design !== this.told.design ? [text(`The pages and their lists, the document templates and the chosen operation's apps are now:\n${design}`)] : []),
    ];
  }
}
