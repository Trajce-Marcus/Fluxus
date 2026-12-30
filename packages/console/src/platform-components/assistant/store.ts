// The assistant's chat (docs/AI_ASSISTANT.md §2). In a store, because a model
// save remounts every solution screen and the chat goes on. Gone on reload, on
// New chat, or when another solution is opened.

import { useEffect, useState } from 'react';
import type { AssistantAbout, AssistantChat, AssistantReview } from '@fluxus/client';
import { createContextStore } from '../../store/contextStore';
import { administeredOperations, consoleClient, currentSolutionId, sdmClient } from '../../sdm-runtime/engine';
import { shellStore } from '../shell/store';
import { groupWorkflows } from '../workflow-viewer/groups';
import { viewerStore } from '../workflow-viewer/store';
import { pageLists } from '../workflow-viewer/useReading';

export type ChatEntry =
  | { from: 'person'; text: string }
  | { from: 'assistant'; text: string; review: AssistantReview | null }
  | { from: 'trouble'; text: string };

export interface AssistantState {
  solutionId: string | null;
  /** Opened by the person. It shows only on the Workflow viewer. */
  open: boolean;
  menuShown: boolean;
  listShown: boolean;
  /** Whether the server has it set up; null until known. */
  ready: boolean | null;
  entries: ChatEntry[];
  /** What is being typed. */
  draft: string;
  /** When it began on the answer it is working on. */
  since: number | null;
}

const start = (open = false): AssistantState => ({
  solutionId: currentSolutionId, open, menuShown: false, listShown: false, ready: null, entries: [], draft: '', since: null,
});
const store = createContextStore<AssistantState>(start());
const patch = (next: Partial<AssistantState>) => store.set((prev) => ({ ...prev, ...next }));

let chat: AssistantChat | null = null;
let working: AbortController | null = null;

function reset(open: boolean): void {
  working?.abort();
  working = null;
  chat = null;
  store.set(start(open));
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

function checkReady(): void {
  const solutionId = currentSolutionId;
  sdmClient.assistantReady().then(
    (ready) => { if (store.get().solutionId === solutionId) patch({ ready }); },
    (err: unknown) => { if (store.get().solutionId === solutionId) patch({ entries: [...store.get().entries, { from: 'trouble', text: messageOf(err) }] }); },
  );
}

/** The workflow on screen: what the viewer shows when none was picked is its first. */
export function openWorkflow(): { id: string; name: string } | null {
  const entries = groupWorkflows(sdmClient.model).flatMap((g) => g.entries);
  const entry = entries.find((e) => e.workflow.id === viewerStore.get().workflowId) ?? entries[0];
  return entry ? { id: entry.workflow.id, name: entry.name } : null;
}

/** What is open, in words. */
function onScreen(operationName: string | null): string {
  const { activityId, statuses, noRecord, roleIds } = viewerStore.get();
  const { model } = sdmClient;
  const workflow = openWorkflow();
  const activity = model.activities.find((a) => a.id === activityId);
  const on = Object.values(statuses).flat();
  return [
    workflow ? `the workflow "${workflow.name}" (${workflow.id})` : 'no workflow',
    activity && `the activity "${activity.name}" (${activity.id})`,
    noRecord && 'the "No record yet" button on',
    on.length > 0 && `status buttons on: ${on.join(', ')}`,
    roleIds.length > 0 && `role buttons on: ${roleIds.join(', ')}`,
    operationName ? `operation "${operationName}"` : 'no operation chosen',
  ].filter(Boolean).join('; ');
}

/** The design as it is now, and the chosen operation's apps. */
async function about(): Promise<AssistantAbout> {
  const operation = administeredOperations.find((o) => o.id === viewerStore.get().operationId);
  const apps = operation && await consoleClient.listApps(operation.id).then((r) => r.apps, () => null);
  return {
    model: sdmClient.model,
    pages: pageLists(),
    operation: operation && apps
      ? { name: operation.name || operation.id, apps: apps.filter((a) => a.status === 'active').map((a) => ({ name: a.label, pageId: a.pageId, roleIds: a.roleIds })) }
      : null,
  };
}

export const assistant = {
  toggle: () => {
    const open = !store.get().open;
    patch({ open, menuShown: false, listShown: false });
    if (open && store.get().ready === null) checkReady();
  },
  toggleMenu: () => patch({ menuShown: !store.get().menuShown }),
  toggleList: () => patch({ listShown: !store.get().listShown }),
  type: (draft: string) => patch({ draft }),
  newChat: () => { reset(true); checkReady(); },
  /** Stops waiting. The call may still finish, and be charged. */
  stop: () => working?.abort(),
  send: async (words: string): Promise<void> => {
    const text = words.trim();
    if (!text || working) return;
    const mine = new AbortController();
    working = mine;
    patch({ entries: [...store.get().entries, { from: 'person', text }], since: Date.now() });
    chat ??= sdmClient.assistantChat();
    const say = (entry: ChatEntry) => patch({ entries: [...store.get().entries, entry], since: null });
    try {
      const known = await about();
      const turn = await chat.send(text, known, onScreen(known.operation?.name ?? null), mine.signal);
      if (working === mine) say({ from: 'assistant', ...turn });
    } catch (err) {
      // What was asked goes back in the box, to send again.
      if (working === mine) {
        say({ from: 'trouble', text: mine.signal.aborted ? 'Stopped.' : messageOf(err) });
        if (!store.get().draft) patch({ draft: text });
      }
    } finally {
      if (working === mine) working = null;
    }
  },
};

/** The chat, and whether it shows: open, and on the Workflow viewer. */
export function useAssistant(): AssistantState & { showing: boolean } {
  const read = () => {
    const state = { ...store.get() };
    const { activeSection, solutionId } = shellStore.get();
    return { ...state, showing: state.open && solutionId !== null && activeSection === 'workflow-viewer' };
  };
  const [state, setState] = useState(read);
  useEffect(() => {
    const update = () => {
      if (store.get().solutionId !== currentSolutionId) reset(false);
      setState(read());
    };
    update();
    const stops = [store.subscribe(() => setState(read())), shellStore.subscribe(update)];
    return () => stops.forEach((stop) => stop());
  }, []);
  return state;
}
