// What is open in the Workflow viewer (docs/WORKFLOW_VIEWER.md §5). In a store,
// not in the component, because a model save remounts every solution screen; the
// assistant is to read and set the same one.

import { useEffect, useState } from 'react';
import { createContextStore } from '../../store/contextStore';
import { currentOperationId, currentSolutionId } from '../../sdm-runtime/engine';

export type DetailSection = 'before' | 'after';
/** The headings of the sections a click in the grid opens. */
export const HOOK_TITLES: Record<DetailSection, string> = { before: 'Before hook', after: 'After hook' };

export interface ViewerState {
  solutionId: string | null;
  workflowId: string | null;
  /** The activity selected in the grid. */
  activityId: string | null;
  /** One shown on the right without being selected: clicked beneath the grid. */
  shownActivityId: string | null;
  /** The part of the details a click asked for; a new object each time. */
  goTo: { section: DetailSection } | null;
  noRecord: boolean;
  /** Status keys that are on, by record type id. */
  statuses: Record<string, string[]>;
  roleIds: string[];
  /** Whose apps are looked at. Null when none is chosen. */
  operationId: string | null;
  readsOpen: boolean;
  /** The headings of the details sections that are closed. All start open, and
   *  one that is closed stays so from one activity to the next. */
  closed: string[];
  /** In pixels once dragged; until then null, and the middle and the details share the width equally. */
  detailsWidth: number | null;
}

const BUTTONS_OFF = { noRecord: false, statuses: {}, roleIds: [] };

const start = (): ViewerState => ({
  solutionId: currentSolutionId, workflowId: null, activityId: null, shownActivityId: null, goTo: null,
  ...BUTTONS_OFF, operationId: currentOperationId, readsOpen: false,
  closed: [], detailsWidth: null,
});

export const viewerStore = createContextStore<ViewerState>(start());

const patch = (next: Partial<ViewerState>) => viewerStore.set((prev) => ({ ...prev, ...next }));
const toggled = (list: string[], item: string) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

export const viewer = {
  openWorkflow: (workflowId: string) => patch({ workflowId, activityId: null, shownActivityId: null, goTo: null, ...BUTTONS_OFF }),
  /** Select in the grid; null shows the workflow itself. */
  select: (activityId: string | null, section?: DetailSection) => patch({
    activityId, shownActivityId: null, goTo: section ? { section } : null,
    ...(section ? { closed: viewerStore.get().closed.filter((t) => t !== HOOK_TITLES[section]) } : {}),
  }),
  /** Show on the right, leaving the grid and the panels beneath it alone. */
  show: (activityId: string) => patch({ shownActivityId: activityId, goTo: null }),
  /** Select an activity wherever it is. The buttons go off when the workflow
   *  changes, or when they would hide it. */
  goTo: (workflowId: string, activityId: string, hidden: boolean, isRead: boolean) => patch({
    workflowId, activityId, shownActivityId: null, goTo: null,
    ...(hidden || workflowId !== viewerStore.get().workflowId ? BUTTONS_OFF : {}),
    ...(isRead ? { readsOpen: true } : {}),
  }),
  toggleNoRecord: () => patch({ noRecord: !viewerStore.get().noRecord }),
  toggleStatus: (typeId: string, key: string) => {
    const { statuses } = viewerStore.get();
    patch({ statuses: { ...statuses, [typeId]: toggled(statuses[typeId] ?? [], key) } });
  },
  toggleRole: (roleId: string) => patch({ roleIds: toggled(viewerStore.get().roleIds, roleId) }),
  clear: () => patch(BUTTONS_OFF),
  chooseOperation: (operationId: string | null) => patch({ operationId }),
  toggleSection: (title: string) => patch({ closed: toggled(viewerStore.get().closed, title) }),
  setDetailsWidth: (detailsWidth: number) => patch({ detailsWidth }),
  toggleReads: () => patch({ readsOpen: !viewerStore.get().readsOpen }),
};

export function useViewer(): ViewerState {
  const [state, setState] = useState<ViewerState>(() => {
    const held = viewerStore.get();
    if (held.solutionId !== currentSolutionId) viewerStore.set({ ...start(), closed: held.closed, detailsWidth: held.detailsWidth });
    return { ...viewerStore.get() };
  });
  useEffect(() => {
    setState({ ...viewerStore.get() });
    return viewerStore.subscribe(setState);
  }, []);
  return state;
}
