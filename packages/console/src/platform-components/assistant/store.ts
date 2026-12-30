// The assistant's chat (docs/AI_ASSISTANT.md §2). In a store, because a model
// save remounts every solution screen and the chat goes on. Gone on reload, on
// New chat, or when another solution is opened.

import { useEffect, useState } from 'react';
import type { AssistantAbout, AssistantChat, AssistantProgress, AssistantProposal, AssistantReview } from '@fluxus/client';
import { sameContent, withItemChanges } from '@fluxus/engine';
import type { ItemChange, ReadingApp, SolutionModel } from '@fluxus/engine';
import { createContextStore } from '../../store/contextStore';
import { administeredOperations, consoleClient, currentSolutionId, sdmClient } from '../../sdm-runtime/engine';
import { shellStore } from '../shell/store';
import { refreshSolutionViews } from '../sdm-builder/useSolutionModel';
import { groupWorkflows } from '../workflow-viewer/groups';
import { viewer, viewerStore } from '../workflow-viewer/store';
import { pageLists } from '../workflow-viewer/useReading';
import { isConflict, pagesBroken, proposalCheck } from './checkProposal';

/** A change put to the person, and what became of it. */
export interface Proposed {
  words: Omit<AssistantProposal, 'call' | 'put' | 'delete'>;
  changes: ItemChange[];
  problems: string[];
  /** What undoing it would break, once Undo was pressed: pressing it again goes ahead. */
  undoBreaks: string[];
  /** `replaced`: a newer proposal took its place. `refused`: someone changed one of its items first. */
  state: 'open' | 'saving' | 'approved' | 'undone' | 'discarded' | 'replaced' | 'refused';
  error: string | null;
}

export type ChatEntry = { id: number } & (
  | { from: 'person'; text: string }
  | { from: 'assistant'; text: string; review: AssistantReview | null; proposed: Proposed | null }
  | { from: 'trouble'; text: string }
);
type NewEntry = ChatEntry extends infer E ? (E extends { id: number } ? Omit<E, 'id'> : never) : never;

/** The model as a proposal would make it, for the viewer to draw. */
export interface Preview { entryId: number; base: SolutionModel; model: SolutionModel; changed: Set<string> }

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
  /** What it is thinking about, and what it has written so far. */
  doing: string | null;
  soFar: Omit<Extract<AssistantProgress, { type: 'so_far' }>, 'type'> | null;
  preview: Preview | null;
}

const start = (open = false): AssistantState => ({
  solutionId: currentSolutionId, open, menuShown: false, listShown: false, ready: null, entries: [], draft: '', since: null, doing: null, soFar: null, preview: null,
});
const store = createContextStore<AssistantState>(start());
const patch = (next: Partial<AssistantState>) => store.set((prev) => ({ ...prev, ...next }));

let chat: AssistantChat | null = null;
let working: AbortController | null = null;
let lastId = 0;
/** Someone else saved, and the design here is behind. Loading it rebuilds every
 *  screen, so it waits until the viewer is up: another may hold an unsaved edit. */
let behind = false;
/** The design being loaded again: what is sent next waits for it. */
let loading: Promise<void> = Promise.resolve();

const onViewer = () => shellStore.get().activeSection === 'workflow-viewer';
function reload(): Promise<void> {
  loading = refreshSolutionViews().catch((err) => console.error('The design could not be loaded again', err));
  return loading;
}
async function catchUp(): Promise<void> {
  behind = !onViewer();
  if (!behind) await reload();
}

const withEntry = (entry: NewEntry): ChatEntry[] => [...store.get().entries, { ...entry, id: ++lastId } as ChatEntry];
const proposedOf = (id: number): Proposed | null => {
  const entry = store.get().entries.find((e) => e.id === id);
  return entry?.from === 'assistant' ? entry.proposed : null;
};
const patchProposed = (id: number, next: Partial<Proposed>) => patch({
  entries: store.get().entries.map((e) => (e.id === id && e.from === 'assistant' && e.proposed ? { ...e, proposed: { ...e.proposed, ...next } } : e)),
});
/** A new proposal takes the place of any still open. */
function propose(entry: Extract<NewEntry, { from: 'assistant' }>): void {
  for (const e of store.get().entries) if (proposedOf(e.id)?.state === 'open') patchProposed(e.id, { state: 'replaced' });
  patch({ entries: withEntry(entry), preview: null });
}

function reset(open: boolean): void {
  working?.abort();
  working = null;
  chat = null;
  behind = false;
  store.set(start(open));
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

function checkReady(): void {
  const solutionId = currentSolutionId;
  sdmClient.assistantReady().then(
    (ready) => { if (store.get().solutionId === solutionId) patch({ ready }); },
    (err: unknown) => { if (store.get().solutionId === solutionId) patch({ entries: withEntry({ from: 'trouble', text: messageOf(err) }) }); },
  );
}

/** What the viewer draws: a proposal being shown, unless the model has been
 *  saved since, or the model itself. */
export const shownPreview = (): Preview | null => {
  const { preview } = store.get();
  return preview?.base === sdmClient.model ? preview : null;
};
export const shownModel = (): SolutionModel => shownPreview()?.model ?? sdmClient.model;

/** The workflow on screen: what the viewer shows when none was picked is its first. */
export function openWorkflow(): { id: string; name: string } | null {
  const entries = groupWorkflows(shownModel()).flatMap((g) => g.entries);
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

/** The design as it is now, its pages and templates by name, and the chosen operation's apps. */
async function about(): Promise<AssistantAbout & { apps: ReadingApp[] | null }> {
  await loading;
  const operation = administeredOperations.find((o) => o.id === viewerStore.get().operationId);
  const [apps, templates] = await Promise.all([
    operation ? consoleClient.listApps(operation.id).then((r) => r.apps.filter((a) => a.status === 'active'), () => null) : null,
    sdmClient.listTemplates().then((all) => all.map(({ id, name }) => ({ id, name })), () => null),
  ]);
  const listOf = new Map(pageLists().map((l) => [l.pageId, l.workflowId]));
  return {
    apps,
    model: sdmClient.model,
    pages: [...sdmClient.pages.keys()].map((pageId) => ({ pageId, workflowId: listOf.get(pageId) ?? null })),
    templates,
    operation: operation && apps
      ? { name: operation.name || operation.id, apps: apps.map((a) => ({ name: a.label, pageId: a.pageId, roleIds: a.roleIds })) }
      : null,
  };
}

export const isSaving = (entries: ChatEntry[]): boolean => entries.some((e) => e.from === 'assistant' && e.proposed?.state === 'saving');

export const assistant = {
  toggle: () => {
    const open = !store.get().open;
    patch({ open, menuShown: false, listShown: false });
    if (open && store.get().ready === null) checkReady();
  },
  toggleMenu: () => patch({ menuShown: !store.get().menuShown }),
  toggleList: () => patch({ listShown: !store.get().listShown }),
  type: (draft: string) => patch({ draft }),
  /** Not while something is being saved: how it went would be lost. */
  newChat: () => { if (!isSaving(store.get().entries)) { reset(true); checkReady(); } },
  /** Stops waiting. The call may still finish, and be charged. */
  stop: () => working?.abort(),
  send: async (words: string): Promise<void> => {
    const text = words.trim();
    if (!text || working) return;
    const mine = new AbortController();
    working = mine;
    patch({ entries: withEntry({ from: 'person', text }), since: Date.now(), doing: null, soFar: null });
    chat ??= sdmClient.assistantChat();
    const done = { since: null, doing: null, soFar: null };
    const onProgress = (p: AssistantProgress) => {
      if (working !== mine) return;
      patch(p.type === 'doing' ? { doing: p.doing } : { soFar: p });
    };
    try {
      const { apps, ...known } = await about();
      const { check, found } = proposalCheck(known.model, apps);
      const { proposal, ...turn } = await chat.send(text, known, onScreen(known.operation?.name ?? null), {
        signal: mine.signal,
        onProgress,
        check: (p) => {
          if (working === mine) patch({ doing: 'Checking the change', soFar: null });
          return check(p);
        },
      });
      if (working !== mine) return;
      const checked = proposal && found();
      const entry = { from: 'assistant' as const, ...turn, proposed: null };
      if (checked) propose({ ...entry, proposed: { words: proposal, ...checked, undoBreaks: [], state: 'open', error: null } });
      else patch({ entries: withEntry(entry) });
      patch(done);
    } catch (err) {
      // What was asked goes back in the box, to send again.
      if (working === mine) {
        patch({ entries: withEntry({ from: 'trouble', text: mine.signal.aborted ? 'Stopped.' : messageOf(err) }), ...done });
        if (!store.get().draft) patch({ draft: text });
        if (isConflict(err)) void catchUp();
      }
    } finally {
      if (working === mine) working = null;
    }
  },

  /** Offer a review's "How it works" as the workflow's description. */
  useAsDescription: (entryId: number) => {
    const entry = store.get().entries.find((e) => e.id === entryId);
    if (entry?.from !== 'assistant' || !entry.review) return;
    const workflow = sdmClient.model.workflows.find((w) => w.id === entry.review?.workflow_id);
    if (!workflow) return;
    propose({
      from: 'assistant', text: '', review: null,
      proposed: {
        words: {
          understood: `Use “How it works” as the description of the ${workflow.name || workflow.id} workflow.`, assumed: [],
          what_changes: ['The description shown at the top of the Workflow viewer, which every review reads first'],
          worth_knowing: ['It says what the workflow does now. Fix what is wrong first, or correct it here: the next review takes the description as what is meant.'],
        },
        changes: [{ collection: 'workflows', before: workflow, after: { ...workflow, description: entry.review.how_it_works } }],
        problems: [], undoBreaks: [], state: 'open', error: null,
      },
    });
  },
  /** Reword an item's description before approving. */
  describe: (entryId: number, index: number, description: string) => {
    const proposed = proposedOf(entryId);
    if (!proposed) return;
    const changes = proposed.changes.map((c, i) => (i === index && c.after ? { ...c, after: { ...c.after, description } } : c));
    patchProposed(entryId, { changes });
    const preview = shownPreview();
    if (preview?.entryId === entryId) patch({ preview: { ...preview, model: withItemChanges(preview.base, changes) } });
  },
  /** Draw the workflow as the proposal would make it, or stop. */
  preview: (entryId: number) => {
    const proposed = proposedOf(entryId);
    if (!proposed || shownPreview()?.entryId === entryId) { patch({ preview: null }); return; }
    const model = withItemChanges(sdmClient.model, proposed.changes);
    const changed = new Set(proposed.changes.flatMap(({ collection, after }) => (after && collection === 'activities' ? [(after as { id: string }).id] : [])));
    // Somewhere the change can be seen: the open workflow, if it is there.
    const touched = model.workflows.filter((w) => w.activities.some((a) => changed.has(a.activity_ref)) || proposed.changes.some((c) => c.collection === 'workflows' && (c.after as { id: string } | null)?.id === w.id));
    // Otherwise a record type's own workflow before a page's list.
    const best = touched.find((w) => model.recordTypes.some((t) => t.workflow_ref === w.id)) ?? touched[0];
    if (best && !touched.some((w) => w.id === openWorkflow()?.id)) viewer.openWorkflow(best.id);
    patch({ preview: { entryId, base: sdmClient.model, model, changed } });
  },
  discard: (entryId: number) => {
    const proposed = proposedOf(entryId);
    if (!proposed) return;
    chat?.note(`They discarded the proposal "${proposed.words.understood}".`);
    patchProposed(entryId, { state: 'discarded' });
    patch({ preview: null });
  },
  approve: (entryId: number) => save(entryId, 'approved'),
  /** The first press says what it would break on a page, if anything. */
  undo: async (entryId: number): Promise<void> => {
    const proposed = proposedOf(entryId);
    if (proposed?.state !== 'approved') return;
    const undoBreaks = proposed.undoBreaks.length > 0 ? [] : pagesBroken(undoing(proposed.changes));
    patchProposed(entryId, { undoBreaks });
    if (undoBreaks.length === 0) await save(entryId, 'undone');
  },
};

const undoing = (changes: ItemChange[]): ItemChange[] => changes.map((c) => ({ ...c, before: c.after, after: c.before }));

async function save(entryId: number, to: 'approved' | 'undone'): Promise<void> {
  const proposed = proposedOf(entryId);
  if (!proposed || proposed.state !== (to === 'approved' ? 'open' : 'approved')) return;
  const { understood } = proposed.words;
  const isUndo = to === 'undone';
  // A description may have been put back as it was.
  const kept = proposed.changes.filter((c) => !sameContent(c.before, c.after));
  if (kept.length === 0) { patchProposed(entryId, { error: 'There is nothing left to change.' }); return; }
  const changes = isUndo ? undoing(kept) : kept;
  const solutionId = currentSolutionId;
  patchProposed(entryId, { state: 'saving', error: null });
  try {
    await sdmClient.changeModel(changes, isUndo ? `Undone: ${understood}` : understood);
  } catch (err) {
    if (currentSolutionId !== solutionId) return;
    // Refused for good once someone else has changed an item: it can only be asked for again.
    const refused = !isUndo && isConflict(err);
    patchProposed(entryId, { state: refused ? 'refused' : proposed.state, error: `${messageOf(err)}${refused ? '. Ask for it again to have it made from the newer design.' : ''}` });
    if (refused) patch({ preview: null });
    if (isConflict(err)) await catchUp();
    return;
  }
  if (currentSolutionId !== solutionId) return; // saved, and another solution's chat is up
  chat?.note(isUndo ? `They undid the change "${understood}".` : `They approved the change "${understood}", and it is saved.`);
  patchProposed(entryId, { state: to });
  patch({ preview: null });
  await reload();
}

/** The proposal the viewer is to draw, if any. */
export function usePreview(): Preview | null {
  const [preview, setPreview] = useState(shownPreview);
  useEffect(() => {
    const update = () => setPreview(shownPreview());
    update();
    return store.subscribe(update);
  }, []);
  return preview;
}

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
      if (behind && onViewer()) void catchUp();
      setState(read());
    };
    update();
    const stops = [store.subscribe(() => setState(read())), shellStore.subscribe(update)];
    return () => stops.forEach((stop) => stop());
  }, []);
  return state;
}
