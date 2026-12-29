// How the viewer words the engine's answers.

import type { ActivityEffects, ActivityRawDef, ConditionSummary, ShortList, Status, StatusOutcomes, UnknownStatus } from '@fluxus/engine';

export const statusName = (status: Status): string => status ?? 'Blank';

const DOES = { CREATE: 'Creates', UPDATE: 'Updates', DELETE: 'Deletes', GET: 'Reads' } as const;
export const does = (activity: ActivityRawDef): string => (activity.record_map ? DOES[activity.record_map] : 'Logs');

const UNKNOWN: Record<UnknownStatus, string> = {
  script: 'worked out in the script', form: 'chosen in the form', unreadable: 'cannot be read',
};

export const orList = (items: string[]): string =>
  (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`);

/** The statuses it may leave, in words. */
export const outcomeNames = (o: StatusOutcomes): string[] =>
  [...[...o.values.values()].map(statusName), ...[...o.unknown].map((u) => UNKNOWN[u])];

const shortList = (list: ShortList): string =>
  (list.names.length === 0 ? 'none' : `${list.not ? 'not ' : ''}${orList(list.names.map(statusName))}`);

/** The Condition column. */
export function conditionText(c: ConditionSummary): string {
  if (c.never) return 'never passes';
  const parts = [
    ...c.statuses.map((s) => (s.own ? shortList(s.list) : `${s.typeName}: ${shortList(s.list)}`)),
    ...(c.roles ? [shortList(c.roles)] : []),
  ];
  return [...parts, ...(c.more ? [parts.length > 0 ? '+ more' : 'other conditions'] : [])].join(' · ');
}

const may = (certain: boolean, does_: string, mayDo: string) => (certain ? does_ : `May ${mayDo}`);

/** What an activity does, a line each. Those it starts are listed apart. */
export function effectLines(activity: ActivityRawDef, effects: ActivityEffects, sets: StatusOutcomes | null, typeName: (id: string) => string): string[] {
  const lines: string[] = [];
  if (sets) {
    const names = outcomeNames(sets);
    const create = activity.record_map === 'CREATE';
    lines.push(`${names.length > 1 || sets.unchanged ? 'May leave' : 'Leaves'} its record at ${orList(names)}${sets.unchanged && !create ? ', or as it was' : ''}`);
  }
  if (effects.ownDeleted !== 'no') lines.push(may(effects.ownDeleted === 'yes', 'Deletes its record', 'delete its record'));
  for (const r of effects.created) {
    const names = outcomeNames(r.outcomes).filter((n) => n !== 'Blank');
    lines.push(`${may(r.certain, 'Creates', 'create')} a record in ${typeName(r.typeId)}${names.length > 0 ? `, at ${orList(names)}` : ''}`);
  }
  for (const r of effects.changed) lines.push(`${may(r.certain && !r.outcomes.unchanged, 'Sets', 'set')} a record in ${typeName(r.typeId)} to ${orList(outcomeNames(r.outcomes))}`);
  for (const r of effects.deleted) lines.push(`${may(r.certain, 'Deletes', 'delete')} a record in ${typeName(r.typeId)}`);
  if (effects.unidentified !== 'no') lines.push('Changes a record that cannot be worked out');
  if (lines.length === 0 && effects.started.length === 0) lines.push('Sets no status');
  return lines;
}
