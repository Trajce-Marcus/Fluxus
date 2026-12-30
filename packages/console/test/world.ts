// The Console's own code against the real server, both in this process, with an
// in-memory database, the server's made-up library and a stand-in for Claude.

import fs from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { vi } from 'vitest';
import { createApp } from '../../server/src/app';
import { createDb } from '../../server/src/db/client';
import { ensureOperation, ensureOrg, ensureSolution, getSolutionModel, putModel } from '../../server/src/host';
import { appRouter } from '../../server/src/router';
import type { ChatEntry, Proposed } from '../src/platform-components/assistant/store';

if (process.env.DATABASE_URL || process.env.FLUXUS_ANTHROPIC_API_KEY) throw new Error('These tests must not reach a real database or Claude');

const SOLUTION = 'city/library';
const OPERATION = 'city/desk';
const library = JSON.parse(fs.readFileSync(new URL('../../server/test/assistant-library/model-with-apps.json', import.meta.url), 'utf8'));

type Reply = () => object | Promise<object>;
const usage = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
let calls = 0;
const uses = (name: string, input: object): Reply => () => ({ stop_reason: 'tool_use', usage, content: [{ type: 'tool_use', id: `call_${++calls}`, name, input }] });
export const says = (text: string): Reply => () => ({ stop_reason: 'end_turn', usage, content: [{ type: 'text', text }] });
export const reviews = (over: object): Reply => uses('give_review', { workflow_id: 'wf_loans', how_it_works: 'Members borrow.', issues: [], questions: [], ...over });
export const proposes = (items: { put?: object; delete?: object }, understood = 'A change'): Reply =>
  uses('propose_change', { understood, assumed: [], what_changes: ['something'], worth_knowing: [], put: {}, ...items });

/** A solution open in the Console, on the Workflow viewer, with the Loans workflow. */
export async function openLibrary() {
  vi.stubGlobal('window', undefined); // the database takes one for a browser
  const db = await createDb();
  await ensureOrg(db, 'default', 'City');
  await ensureSolution(db, SOLUTION, 'Library');
  await putModel(db, SOLUTION, structuredClone(library.model));
  await ensureOperation(db, OPERATION, SOLUTION, 'Desk');
  const server = appRouter.createCaller({ db });
  for (const { page, activity_list } of library.apps) await server.pages.put({ solutionId: SOLUTION, path: page, def: { workflowId: activity_list } });

  const asked: { content: Record<string, unknown>[] }[][] = [];
  const replies: Reply[] = [];
  const app = createApp({ db, assistant: { ask: async (messages: unknown) => {
    asked.push(structuredClone(messages) as (typeof asked)[number]);
    const reply = replies.shift();
    if (!reply) throw new Error('No reply was given for this call');
    return reply();
  } } } as never);

  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k), key: () => null, length: 0 });
  vi.stubGlobal('window', { location: { pathname: '/', hash: '' }, addEventListener() {} });
  vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
    const { body, status, headers } = await app.fetch(new Request(url, init));
    // Giving up ends the reply part-way, as a real connection's would.
    return new Response(body?.pipeThrough(new TransformStream(), { signal: init?.signal ?? undefined }), { status, headers });
  });
  vi.stubEnv('VITE_FLUXUS_API_URL', 'http://console.test/trpc');

  const engine = await import('../src/sdm-runtime/engine');
  await engine.initSdmRuntime();
  await engine.openSolution(SOLUTION, OPERATION);
  const { assistant, shownModel, useAssistant } = await import('../src/platform-components/assistant/store');
  const { AssistantPanel } = await import('../src/platform-components/assistant/AssistantPanel');
  const shell = await import('../src/platform-components/shell/store');
  const { viewer, viewerStore } = await import('../src/platform-components/workflow-viewer/store');
  shell.enterSolutionScope(SOLUTION, 'Library', { operationId: OPERATION, operations: engine.administeredOperations }, 'workflow-viewer');
  viewerStore.set((s) => ({ ...s, solutionId: SOLUTION, operationId: OPERATION }));
  viewer.openWorkflow('wf_loans');
  assistant.newChat();

  const state = () => {
    let read!: ReturnType<typeof useAssistant>;
    renderToStaticMarkup(createElement(() => { read = useAssistant(); return null; }));
    return read;
  };
  const last = () => state().entries.at(-1) as Extract<ChatEntry, { from: 'assistant' }>;
  const saved = () => getSolutionModel(db, SOLUTION);
  const activity = async (id: string) => (await saved()).activities.find((a) => a.id === id)!;
  return {
    assistant, engine, viewer, viewerStore, shownModel, server, solutionId: SOLUTION, asked, replies, state, last, saved, activity,
    shell: shell.shellStore,
    proposal: () => last().proposed as Proposed,
    workflow: async (id: string) => (await saved()).workflows.find((w) => w.id === id)!,
    /** What was sent in one call's last message. */
    sent: (call: number) => JSON.stringify(asked.at(call)!.at(-1)!.content),
    panel: () => renderToStaticMarkup(createElement(AssistantPanel)),
    /** Another person saves an activity. */
    othersSave: async (id: string, over: object) => { await server.model.putActivity({ solutionId: SOLUTION, def: { ...(await activity(id)), ...over } as never }); },
  };
}
