// Changes to a solution's model as whole items (docs/AI_ASSISTANT.md §7): what
// differs between two copies, for telling the AI assistant what was saved since
// it was given the model, and what it proposes against the one there is.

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

/** One item as it is and as it would be; null where there is none. */
export interface ItemChange {
  collection: keyof ModelItems;
  before: object | null;
  after: object | null;
}

/** What `changes` would do to the model. Leaves out what is the same already,
 *  and deleting what is not there. */
export function itemChanges(model: SolutionModel, changes: ModelChanges): ItemChange[] {
  const items = itemsOf(model);
  return (Object.keys(items) as (keyof ModelItems)[]).flatMap((collection) => {
    const now = new Map((items[collection] as object[]).map((item) => [idOf(item), item]));
    return [
      ...((changes.put[collection] ?? []) as object[]).map((after) => ({ collection, before: now.get(idOf(after)) ?? null, after })),
      ...(changes.delete[collection] ?? []).flatMap((id) => (now.has(id) ? [{ collection, before: now.get(id)!, after: null }] : [])),
    ].filter(({ before, after }) => !sameContent(before, after));
  });
}

/** The database keeps an item's parts in its own order, so order says nothing. */
const sorted = (item: unknown): string => JSON.stringify(item, (_key, value: unknown) => (value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value));

/** Whether two items, or two parts of one, say the same. */
export const sameContent = (a: unknown, b: unknown): boolean => sorted(a) === sorted(b);

/** The model with the changes made: a copy, the rest shared. */
export function withItemChanges(model: SolutionModel, changes: ItemChange[]): SolutionModel {
  const items = itemsOf(model) as Record<keyof ModelItems, object[]>;
  for (const { collection, before, after } of changes) {
    const id = idOf((after ?? before)!);
    const at = items[collection].findIndex((item) => idOf(item) === id);
    const list = [...items[collection]];
    if (at < 0) { if (after) list.push(after); }
    else list.splice(at, 1, ...(after ? [after] : []));
    items[collection] = list;
  }
  const { roles, functions, ...rest } = items as unknown as ModelItems;
  return {
    ...model,
    ...rest,
    // Absent stays absent: no roles at all is what switches access rules off.
    ...(functions.length > 0 || model.functions ? { functions } : {}),
    ...(roles.length > 0 || model.access ? { access: { ...model.access, roles } } : {}),
  };
}
