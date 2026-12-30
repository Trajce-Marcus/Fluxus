// What a proposed change would do, worked out here before anyone sees it
// (docs/AI_ASSISTANT.md §3): the server's save check, then the two checks only
// the Console runs, over the workflows and over the draft pages.

import type { AssistantProposal, AssistantSendOptions } from '@fluxus/client';
import { createWorkflowReading, itemChanges, MemoryAdapter, modelChanges, withItemChanges } from '@fluxus/engine';
import type { ItemChange, ModelChanges, ReadingApp, SolutionModel } from '@fluxus/engine';
import { createPageRuntime, type PageDef } from '@fluxus/page-runtime';
import { sdmClient } from '../../sdm-runtime/engine';
import { pageName } from '../workflow-viewer/groups';
import { pageLists } from '../workflow-viewer/useReading';

/** How often it may correct a change the save check refuses. */
const CORRECTIONS = 3;

const codeOf = (err: unknown) => (err as { data?: { code?: string } | null }).data?.code;
export const isConflict = (err: unknown): boolean => codeOf(err) === 'CONFLICT';

function workflowProblems(model: SolutionModel, apps: ReadingApp[] | null): string[] {
  const reading = createWorkflowReading({ model, pageLists: pageLists(), apps });
  const nameOf = new Map(model.activities.map((a) => [a.id, a.name || a.id]));
  return model.workflows.flatMap((w) => reading.summary(w.id).checks.map((c) => `${nameOf.get(c.activityId) ?? c.activityId}: ${c.message}`));
}

function pageProblems(model: SolutionModel): string[] {
  // The page check reads the model through the client it is given.
  const client = Object.create(sdmClient, { model: { value: model }, adapter: { value: new MemoryAdapter(model) } }) as typeof sdmClient;
  const pages = createPageRuntime({ client });
  return [...sdmClient.pages].flatMap(([pageId, def]) => (def ? pages.validatePage(def as PageDef) : [])
    .filter((f) => f.diagnostic.severity === 'error')
    .map((f) => `Page ${pageName(pageId)}, ${f.where}: ${f.diagnostic.message}`));
}

/** What `find` says of the model with the changes and not of it as it is. Names
 *  are taken from the changed one for both, so renaming something does not make
 *  its old faults look new. */
function added(find: (model: SolutionModel) => string[], model: SolutionModel, after: SolutionModel): string[] {
  const renamed = <T extends { id: string; name: string }>(items: T[], to: T[]) => items.map((it) => ({ ...it, name: to.find((t) => t.id === it.id)?.name ?? it.name }));
  const before = new Set(find({ ...model, recordTypes: renamed(model.recordTypes, after.recordTypes), activities: renamed(model.activities, after.activities) }));
  return [...new Set(find(after))].filter((problem) => !before.has(problem));
}

/** What the changes would break on the draft pages. */
export const pagesBroken = (changes: ItemChange[]): string[] => {
  const { model } = sdmClient;
  return added(pageProblems, model, withItemChanges(model, changes));
};

/** A record type whose workflow would not be there. The save cannot store that,
 *  and says only that it failed. */
function missingWorkflows(model: SolutionModel): string[] {
  const ids = new Set(model.workflows.map((w) => w.id));
  return model.recordTypes.filter((t) => !ids.has(t.workflow_ref)).map((t) => `record type '${t.id}': its workflow_ref '${t.workflow_ref ?? ''}' is not one of the solution's workflows`);
}

/** The items among `changes` that differ here from what the assistant was given,
 *  by name. The server would refuse them too, but as someone else's work, and it
 *  may have been the person's own approval. */
function changedSince(given: SolutionModel, model: SolutionModel, changes: ItemChange[]): string[] {
  const since = modelChanges(given, model);
  type Item = { id?: string; key?: string; name?: string; label?: string };
  const idOf = (item: object) => (item as Item).id ?? (item as Item).key!;
  return changes.flatMap(({ collection, before, after }) => {
    const item = (before ?? after) as Item;
    const moved = since?.put[collection]?.some((it) => idOf(it) === idOf(item)) || since?.delete[collection]?.includes(idOf(item));
    return moved ? [item.name || item.label || idOf(item)] : [];
  });
}

const outOfDate = (message: string) => Object.assign(new Error(`${message}. Ask again to have it made from the newer design.`), { data: { code: 'CONFLICT' } });

export interface CheckedProposal {
  changes: ItemChange[];
  /** Problems it would add that the assistant did not get rid of. */
  problems: string[];
}

/** The check for one message to the assistant, which was told the model `given`:
 *  what it proposes is a change to that one, so whatever was saved while it
 *  worked is seen as someone's change, not undone. `found` is what passed. */
export function proposalCheck(given: SolutionModel, apps: ReadingApp[] | null): { check: NonNullable<AssistantSendOptions['check']>; found: () => CheckedProposal | null } {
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
      const changes = itemChanges(given, proposal as unknown as ModelChanges); // its items are the save check's to judge
      if (changes.length === 0) return refuse('It changes nothing: every item is already like that.');
      const { model } = sdmClient;
      const moved = changedSince(given, model, changes);
      if (moved.length > 0) throw outOfDate(`Changed while this was being made, so it is not shown: ${moved.join(', ')}`);
      const after = withItemChanges(model, changes);
      const missing = missingWorkflows(after);
      if (missing.length > 0) return refuse(missing.join('\n'));
      try {
        await sdmClient.changeModel(changes, null);
      } catch (err) {
        if (isConflict(err)) throw outOfDate((err as Error).message);
        if (codeOf(err) !== 'BAD_REQUEST') throw err;
        return refuse(err instanceof Error ? err.message : String(err));
      }
      const problems = [
        ...added((m) => workflowProblems(m, apps), model, after),
        ...added(pageProblems, model, after),
      ];
      found = { changes, problems };
      if (problems.length > 0 && !toldProblems) {
        toldProblems = true;
        const problem = `It can be saved, but it adds these problems:\n${problems.join('\n')}\nCorrect them and propose the change again in full. Where a page is what has to change, propose the same again and say so in worth_knowing.`;
        return { problem, goodEnough: true };
      }
      return null;
    },
  };
}
