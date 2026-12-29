// A list on a phone (docs/PHONE_VIEW.md §4): which lists become cards, and what
// a row's card shows.

import { describe, it, expect } from 'vitest';
import { openingColumn, rowCard, staysTable } from '../src/components/cards';
import type { RecordListColumn } from '../src/components/RecordList';

const OPEN: RecordListColumn = { label: 'Open', component: 'OpenApp', target: 'jobLinkId' };
const RUN: RecordListColumn = { label: 'Cancel', component: 'RunActivity', target: 'act_x' };
const JOBS: RecordListColumn[] = [{ key: 'job_no', label: 'Job' }, { key: 'address', label: 'Address' }, { key: 'status' }, OPEN];

describe('which lists stay a table', () => {
  it('one or two columns with nothing to press', () => {
    expect(staysTable([{ key: 'property' }, { key: 'value' }], false, false)).toBe(true);
    expect(staysTable([{ key: 'a' }, { key: 'b' }, { key: 'c' }], false, false)).toBe(false);
  });
  it('but not two columns when one is a button', () => {
    expect(staysTable([{ key: 'a' }, OPEN], false, false)).toBe(false);
  });
  it('nested rows and tick boxes, whatever the columns', () => {
    expect(staysTable(JOBS, true, false)).toBe(true);
    expect(staysTable(JOBS, false, true)).toBe(true);
  });
});

describe('what a tap opens', () => {
  it('the one Open column', () => expect(openingColumn(JOBS)).toBe(3));
  it('nothing with none, or with several', () => {
    expect(openingColumn([{ key: 'a' }, RUN])).toBeNull();
    expect(openingColumn([{ key: 'a' }, OPEN, OPEN])).toBeNull();
  });
});

describe("a row's card", () => {
  it('is headed by the first column, the rest are lines, and the opening button is not drawn', () => {
    expect(rowCard({ id: '1', job_no: 'J-0007', address: '9 Elm Court', status: 'Scheduled' }, JOBS))
      .toEqual({ heading: 0, lines: [1, 2], buttons: [] });
  });
  it('leaves out what has no value, and is headed by the first that has one', () => {
    expect(rowCard({ id: '1', job_no: null, address: '9 Elm Court', status: '' }, JOBS))
      .toEqual({ heading: 1, lines: [], buttons: [] });
  });
  it('keeps false and 0, which are values', () => {
    const columns: RecordListColumn[] = [{ key: 'n', type: 'int' }, { key: 'b', type: 'boolean' }, { key: 'c' }];
    expect(rowCard({ id: '1', n: 0, b: false }, columns)).toEqual({ heading: 0, lines: [1], buttons: [] });
  });
  it('has no heading when nothing has a value', () => {
    expect(rowCard({ id: '1' }, JOBS)).toEqual({ heading: null, lines: [], buttons: [] });
  });
  it('is never headed by a photo, and an empty list of photos is no value', () => {
    const photo = { storage_key: 'k', name: 'a.jpg' };
    const columns: RecordListColumn[] = [{ key: 'photos', type: 'photo' }, { key: 'area' }, OPEN];
    expect(rowCard({ id: '1', photos: [photo], area: 'Roof' }, columns)).toEqual({ heading: 1, lines: [0], buttons: [] });
    expect(rowCard({ id: '1', photos: [], area: 'Roof' }, columns)).toEqual({ heading: 1, lines: [], buttons: [] });
    expect(rowCard({ id: '1', photos: [photo] }, columns)).toEqual({ heading: null, lines: [0], buttons: [] });
  });
  it('has buttons for other actions, a name the list does not know, and several Opens', () => {
    const columns: RecordListColumn[] = [{ key: 'a' }, RUN, { component: 'Nope' }, OPEN];
    expect(rowCard({ id: '1', a: 'x' }, columns).buttons).toEqual([1, 2]);
    expect(rowCard({ id: '1', a: 'x' }, [{ key: 'a' }, OPEN, OPEN]).buttons).toEqual([1, 2]);
  });
});
