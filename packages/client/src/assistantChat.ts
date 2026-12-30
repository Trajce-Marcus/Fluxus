// One chat with the AI assistant (docs/AI_ASSISTANT.md §7). The browser holds
// it and sends it whole each time. It is only ever added to: the assistant
// refuses a chat whose earlier part changed, so what was saved since is said in
// the next message, and an answer that failed leaves no trace.

import { modelChanges } from '@fluxus/engine';
import type { SolutionModel } from '@fluxus/engine';
import type { AssistantAnswer } from '@fluxus/server';

/** What it is told about the solution. */
export interface AssistantAbout {
  model: SolutionModel;
  /** Each page and the workflow that is its list. */
  pages: { pageId: string; workflowId: string }[];
  /** The chosen operation's apps; null when none is chosen or they could not be read. */
  operation: { name: string; apps: { name: string; pageId: string; roleIds: string[] }[] } | null;
}

export interface AssistantTurn { text: string; review: AssistantAnswer['review'] }

type Block = { type: string; [key: string]: unknown };
type Message = { role: 'user' | 'assistant'; content: Block[] };
type Ask = (input: { version?: string; messages: Message[] }, signal?: AbortSignal) => Promise<AssistantAnswer>;

/** How often it may correct a review that came in the wrong shape. */
const CORRECTIONS = 2;

const text = (value: string): Block => ({ type: 'text', text: value });
const designOf = (about: AssistantAbout) => JSON.stringify({ pages: about.pages, operation: about.operation });

export class AssistantChat {
  private messages: Message[] = [];
  private version: string | undefined;
  /** Owed to the assistant's last turn: the next message opens with it. */
  private toolResults: Block[] = [];
  private told: { model: SolutionModel; design: string } | null = null;

  constructor(private readonly ask: Ask) {}

  /** Say something. `open` is what is on the person's screen, in words. */
  async send(words: string, about: AssistantAbout, open: string, signal?: AbortSignal): Promise<AssistantTurn> {
    let { version, toolResults } = this;
    const messages: Message[] = [...this.messages, {
      role: 'user',
      content: [...toolResults, ...this.news(about), text(`Open on their screen: ${open}`), text(words)],
    }];
    for (let left = CORRECTIONS; ; left--) {
      const answer = await this.ask({ version, messages }, signal);
      version = answer.version;
      messages.push({ role: 'assistant', content: answer.content as Block[] });
      toolResults = answer.toolResults as Block[];
      if (!answer.again) {
        Object.assign(this, { messages, version, toolResults, told: { model: about.model, design: designOf(about) } });
        return { text: answer.text, review: answer.review };
      }
      if (left === 0) throw new Error('The review came back unreadable. Try again.');
      messages.push({ role: 'user', content: toolResults });
    }
  }

  /** The whole design at first, then only what differs from what it was told. */
  private news(about: AssistantAbout): Block[] {
    const design = designOf(about);
    if (!this.told) return [text(`The solution's design:\n${JSON.stringify(about.model)}`), text(`Its pages' lists, and the chosen operation's apps:\n${design}`)];
    const changes = modelChanges(this.told.model, about.model);
    return [
      ...(changes ? [text(`Saved since you were given the design. These items replace the ones you have, and those under "delete" are gone:\n${JSON.stringify(changes)}`)] : []),
      ...(design !== this.told.design ? [text(`The pages' lists and the chosen operation's apps are now:\n${design}`)] : []),
    ];
  }
}
