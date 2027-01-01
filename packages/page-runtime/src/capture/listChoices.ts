// What a list attribute's choices are, and which of the chosen ones are still
// among them. Pure, apart from `askOnce`, so it is tested without a form.

import { isNotAvailable, type GetQueryFn } from '@fluxus/engine';

export interface ListOption {
  value: string;
  label: string;
  /** Shown grey, and cannot be picked: the row said `not_available: true`. */
  notAvailable?: boolean;
}

export function toOption(item: unknown, keyField: string, displayField: string): ListOption {
  if (item !== null && typeof item === 'object') {
    // DslRecord ({id, type, fields}) or a projected row (plain object)
    const record = item as { id?: unknown; fields?: Record<string, unknown> };
    const bag = record.fields ?? (item as Record<string, unknown>);
    const value = keyField === 'id' && record.id !== undefined ? record.id : bag[keyField];
    const label = bag[displayField] ?? value;
    return { value: String(value ?? ''), label: String(label ?? ''), ...(isNotAvailable(item) ? { notAvailable: true } : {}) };
  }
  return { value: String(item ?? ''), label: String(item ?? '') };
}

/** What a choice says: its name, and that it is not available when it is not. */
export const choiceText = (o: ListOption): string => (o.notAvailable ? `${o.label}, not available` : o.label);

/** The values chosen, whatever shape the form holds them in. */
export function chosenValues(value: unknown): string[] {
  const list = Array.isArray(value) ? value : [value];
  return list.map((v) => String(v ?? '')).filter((v) => v !== '');
}

/** The chosen values that are still offered: one that goes takes only itself. */
export function stillOffered(chosen: readonly string[], options: readonly ListOption[]): string[] {
  const offered = new Set(options.filter((o) => !o.notAvailable).map((o) => o.value));
  return chosen.filter((v) => offered.has(v));
}

/** One tick put on or taken off, the answer kept in the order of the choices. */
export function withTick(chosen: readonly string[], options: readonly ListOption[], value: string, on: boolean): string[] {
  const next = new Set(chosen);
  if (on) next.add(value);
  else next.delete(value);
  return options.map((o) => o.value).filter((v) => next.has(v));
}

/**
 * A GET asked once for each different question: a list works its choices out
 * again on every change to the form, and only a change in what it asks about
 * goes to the server. A refusal is kept like an answer. `onAsk` is told when
 * one really goes.
 */
export function askOnce(query: GetQueryFn, onAsk: () => void): GetQueryFn {
  const asked = new Map<string, Promise<unknown>>();
  return (activityId, params, recordId) => {
    const question = JSON.stringify([activityId, params, recordId ?? null]);
    let answer = asked.get(question);
    if (!answer) {
      onAsk();
      answer = query(activityId, params, recordId);
      asked.set(question, answer);
    }
    return answer;
  };
}
