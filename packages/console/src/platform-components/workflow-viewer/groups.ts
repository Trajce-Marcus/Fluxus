// The workflows as the viewer lists them, and the names it gives them.

import type { SolutionModel, WorkflowRawDef } from '@fluxus/engine';
import { pageLists } from './useReading';

export interface Entry { workflow: WorkflowRawDef; name: string }
interface Group { title: string; entries: Entry[] }

export const pageName = (pageId: string): string => pageId.replace(/^pages\//, '');

/** The workflows by what uses them. A record type's is never also a page's. */
export function groupWorkflows(model: SolutionModel): Group[] {
  const lists = pageLists();
  const types: Entry[] = [], pages: Entry[] = [], unused: Entry[] = [];
  for (const workflow of model.workflows) {
    const using = model.recordTypes.filter((t) => t.workflow_ref === workflow.id);
    const pagesUsing = lists.filter((l) => l.workflowId === workflow.id);
    if (using.length > 0) types.push({ workflow, name: using.map((t) => t.name || t.id).join(', ') });
    else if (pagesUsing.length > 0) pages.push({ workflow, name: pagesUsing.map((l) => pageName(l.pageId)).join(', ') });
    else unused.push({ workflow, name: workflow.name || workflow.id });
  }
  const sorted = (entries: Entry[]) => entries.sort((a, b) => a.name.localeCompare(b.name));
  return [
    { title: 'Record types', entries: sorted(types) },
    { title: 'Pages', entries: sorted(pages) },
    { title: 'Not used', entries: sorted(unused) },
  ].filter((g) => g.entries.length > 0);
}
