// The parts of `ActivityHistory` that need no screen: writing a value for a
// person, and the place kept in the browser tab (docs/ACTIVITY_HISTORY.md §3).

import { formatValue, type ActivityHistoryLine } from '@fluxus/engine';
import { isDescriptorValue } from '../capture/attributeWidgets';
import { drawCell } from './columnFormat';

/** A line's files and photos, and the rest of it as text. */
export function readLine({ type, value }: ActivityHistoryLine): { files: unknown[]; text: string } {
  const all = Array.isArray(value) ? value : [value];
  const files = all.filter((v) => isDescriptorValue(v));
  // By the attribute's type, as a list writes it; with none in the model, by
  // what the value looks like. Each on its own, so several dates read as dates.
  // A file that is gone arrives as words, not a file.
  const write = (v: unknown) => ((type === 'file' || type === 'photo') && typeof v === 'string' ? v : type === null && (v === null || typeof v !== 'object') ? formatValue(v) : drawCell(v, type ?? undefined, undefined, undefined));
  return { files, text: all.filter((v) => !isDescriptorValue(v)).map(write).join(', ') };
}

/** What the person searched for and turned off. */
export interface HistoryPlace { search: string; off: string[] }

export function readHistoryPlace(text: string | null): HistoryPlace {
  try {
    const kept = JSON.parse(text ?? '') as Partial<HistoryPlace> | null;
    return {
      search: typeof kept?.search === 'string' ? kept.search : '',
      off: Array.isArray(kept?.off) ? kept.off.filter((id) => typeof id === 'string') : [],
    };
  } catch {
    return { search: '', off: [] };
  }
}

/** The longest search the server takes. */
export const SEARCH_MAX_CHARS = 200;
