// A list on a phone (docs/PHONE_VIEW.md §4): which lists become cards, and what
// a row's card shows. Pure, so it can be tested without drawing anything.

import { BLANK_CELL, drawCell, resolveCurrency } from './columnFormat';
import type { RecordListColumn, RecordListRow } from './RecordList';

const isAction = (col: RecordListColumn): boolean => !!col.component;

/**
 * A list stays a table on a phone when it is nested or has tick boxes, or when
 * it is one or two columns with nothing to press — how pages show a record's
 * details, and narrow enough to fit.
 */
export function staysTable(columns: readonly RecordListColumn[], nested: boolean, boxes: boolean): boolean {
  return nested || boxes || (columns.length <= 2 && !columns.some(isAction));
}

/** What a row's card shows, as positions in the list's columns. */
export interface RowCard {
  /** The first column with a value, photos aside; null when there is none. */
  heading: number | null;
  /** The other columns with a value, each a line. */
  lines: number[];
  /** Columns drawn as buttons at the foot. */
  buttons: number[];
}

/**
 * The column a tap on a card follows: the only `OpenApp` one. With several there
 * is no telling which, so all of them are buttons and the card opens nothing.
 */
export function openingColumn(columns: readonly RecordListColumn[]): number | null {
  const opens = columns.flatMap((col, i) => (col.component === 'OpenApp' ? [i] : []));
  return opens.length === 1 ? opens[0] : null;
}

export function rowCard(row: RecordListRow, columns: readonly RecordListColumn[]): RowCard {
  const opens = openingColumn(columns);
  const buttons: number[] = [];
  const valued: number[] = [];
  columns.forEach((col, i) => {
    if (isAction(col)) {
      if (i !== opens) buttons.push(i);
      return;
    }
    const value = col.key ? row[col.key] : undefined;
    const drawn = Array.isArray(value) && value.length === 0
      ? BLANK_CELL
      : drawCell(value, col.type, col.format, resolveCurrency(col.currency, row));
    if (drawn !== BLANK_CELL) valued.push(i);
  });
  const heading = valued.find((i) => columns[i].type !== 'photo') ?? null;
  return { heading, lines: valued.filter((i) => i !== heading), buttons };
}
