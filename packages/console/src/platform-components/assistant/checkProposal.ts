// What a proposed change would do, worked out here before anyone sees it
// (docs/AI_ASSISTANT.md §3): the server's save check, then the two checks only
// the Console runs, over the workflows and over the draft pages.

import type { AssistantProposal } from '@fluxus/client';
import { createWorkflowReading, itemChanges, MemoryAdapter, withItemChanges } from '@fluxus/engine';
import type { ItemChange, ModelChanges, ReadingApp, SolutionModel } from '@fluxus/engine';
import { createPageRuntime, type PageDef } from '@fluxus/page-runtime';
import { sdmClient } from '../../sdm-runtime/engine';
import { pageName } from '../workflow-viewer/groups';
import { pageLists } from '../workflow-viewer/useReading';

/** How often it may correct a change the save check refuses. */
const CORRECTIONS = 3;

const codeOf = (err: unknown) => (err as { data?: { code?: string } | null }).data?.code;
export const isConflict = (err: unknown): boolean => codeOf(err) === 'CONFLICT';

function problemsIn(model: SolutionModel, apps: ReadingApp[] | null): string[] {
  const reading = createWorkflowReading({ model, pageLists: pageLists(), apps });
  const nameOf = new Map(model.activities.map((a) => [a.id, a.name || a.id]));
  const inWorkflows = model.workflows.flatMap((w) => reading.summary(w.id).checks.map((c) => `${nameOf.get(c.activityId) ?? c.activityId}: ${c.message}`));
  // The page check reads the model through the client it is given.
  const client = Object.create(sdmClient, { model: { value: model }, adapter: { value: new MemoryAdapter(model) } }) as typeof sdmClient;
  const pages = createPageRuntime({ client });
  const inPages = [...sdmClient.pages].flatMap(([pageId, def]) => (def ? pages.validatePage(def as PageDef) : [])
    .filter((f) => f.diagnostic.severity === 'error')
    .map((f) => `Page ${pageName(pageId)}, ${f.where}: ${f.diagnostic.message}`));
  return [...new Set([...inWorkflows, ...inPages])];
}

export interface CheckedProposal {
  changes: ItemChange[];
  /** Problems it would add that the assistant did not get rid of. */
  problems: string[];
}

/** The check for one message to the assistant. `found` is what passed. */
export function proposalCheck(apps: ReadingApp[] | null): { check: (proposal: AssistantProposal) => Promise<string | null>; found: () => CheckedProposal | null } {
  let refusals = 0;
  let toldProblems = false;
  let found: CheckedProposal | null = null;
  const refuse = (why: string) => {
    if (++refusals > CORRECTIONS) throw new Error(`The assistant could not make a change that can be saved. ${why}`);
    return `Not shown to the person. Correct this, and propose the change again in full.\n${why}`;
  };
  return {
    found: () => found,
    check: async (proposal) => {
      const { model } = sdmClient;
      const changes = itemChanges(model, proposal as unknown as ModelChanges); // its items are the save check's to judge
      if (changes.length === 0) return refuse('It changes nothing: every item is already like that.');
      try {
        await sdmClient.changeModel(changes, null);
      } catch (err) {
        if (codeOf(err) !== 'BAD_REQUEST') throw err;
        return refuse(err instanceof Error ? err.message : String(err));
      }
      const before = new Set(problemsIn(model, apps));
      const problems = problemsIn(withItemChanges(model, changes), apps).filter((p) => !before.has(p));
      if (problems.length > 0 && !toldProblems) {
        toldProblems = true;
        return `It can be saved, but it adds these problems:\n${problems.join('\n')}\nCorrect them and propose the change again in full. Where a page is what has to change, propose the same again and say so in worth_knowing.`;
      }
      found = { changes, problems };
      return null;
    },
  };
}
