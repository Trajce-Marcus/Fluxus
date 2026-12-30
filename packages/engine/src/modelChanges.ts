// What differs between two copies of a solution's model, as whole items: the
// AI assistant's chat is told what was saved since it was given the model
// (docs/AI_ASSISTANT.md §7).

import type { ActivityRawDef, AttributeDef, FunctionDef, RecordTypeDef, RoleDef, SolutionModel, WorkflowRawDef } from './types';

export interface ModelItems {
  recordTypes: RecordTypeDef[];
  attributes: AttributeDef[];
  activities: ActivityRawDef[];
  workflows: WorkflowRawDef[];
  functions: FunctionDef[];
  roles: RoleDef[];
}

export interface ModelChanges {
  /** Items that are new or differ. */
  put: Partial<ModelItems>;
  /** Ids (an attribute's key) of items that are gone. */
  delete: Partial<Record<keyof ModelItems, string[]>>;
}

const itemsOf = (model: SolutionModel): ModelItems => ({
  recordTypes: model.recordTypes,
  attributes: model.attributes,
  activities: model.activities,
  workflows: model.workflows,
  functions: model.functions ?? [],
  roles: model.access?.roles ?? [],
});

const idOf = (item: object): string => ('id' in item ? String(item.id) : String((item as AttributeDef).key));

/** What changed from one model to the other, or null when nothing did. */
export function modelChanges(before: SolutionModel, after: SolutionModel): ModelChanges | null {
  const [was, is] = [itemsOf(before), itemsOf(after)];
  const put: Record<string, object[]> = {};
  const gone: ModelChanges['delete'] = {};
  for (const kind of Object.keys(is) as (keyof ModelItems)[]) {
    const old = new Map((was[kind] as object[]).map((item) => [idOf(item), JSON.stringify(item)]));
    const changed = (is[kind] as object[]).filter((item) => old.get(idOf(item)) !== JSON.stringify(item));
    const kept = new Set((is[kind] as object[]).map(idOf));
    const removed = [...old.keys()].filter((id) => !kept.has(id));
    if (changed.length > 0) put[kind] = changed;
    if (removed.length > 0) gone[kind] = removed;
  }
  return Object.keys(put).length + Object.keys(gone).length === 0 ? null : { put: put as ModelChanges['put'], delete: gone };
}
