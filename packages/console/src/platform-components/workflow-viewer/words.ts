// How the viewer words the engine's answers.

import type { ActivityRawDef, Status, StatusOutcomes, UnknownStatus } from '@fluxus/engine';

export const statusName = (status: Status): string => status ?? 'Blank';

const DOES = { CREATE: 'Creates', UPDATE: 'Updates', DELETE: 'Deletes', GET: 'Reads' } as const;
export const does = (activity: ActivityRawDef): string => (activity.record_map ? DOES[activity.record_map] : 'Logs');

const UNKNOWN: Record<UnknownStatus, string> = {
  script: 'worked out in the script', form: 'chosen in an attribute', unreadable: 'cannot be read',
};

export const orList = (items: string[]): string =>
  (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`);

/** The statuses it may leave, in words. */
export const outcomeNames = (o: StatusOutcomes): string[] =>
  [...[...o.values.values()].map(statusName), ...[...o.unknown].map((u) => UNKNOWN[u])];
