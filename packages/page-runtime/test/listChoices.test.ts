// A list attribute's choices (BOOKING §8.5): what is still offered, one tick at
// a time, and a GET asked again only when its question changes.

import { describe, expect, it, vi } from 'vitest';
import { evaluateWithGets, type GetQueryFn } from '@fluxus/engine';
import { TickBoxes } from '../src/capture/AttributesForm';
import { askOnce, choiceText, chosenValues, stillOffered, toOption, withTick } from '../src/capture/listChoices';

const days = ['Monday', 'Tuesday', 'Wednesday'].map((d) => toOption(d, 'id', 'name'));

describe('several values', () => {
  it('reads what the form or the record holds', () => {
    expect(chosenValues(['Monday', '', null, 'Tuesday'])).toEqual(['Monday', 'Tuesday']);
    expect(chosenValues('Monday')).toEqual(['Monday']);
    for (const none of ['', null, undefined, []]) expect(chosenValues(none)).toEqual([]);
  });

  it('a choice that goes takes only its own tick', () => {
    expect(stillOffered(['Monday', 'Sunday', 'Wednesday'], days)).toEqual(['Monday', 'Wednesday']);
  });

  it('a tick goes on and off, in the order of the choices', () => {
    expect(withTick(['Wednesday'], days, 'Monday', true)).toEqual(['Monday', 'Wednesday']);
    expect(withTick(['Monday', 'Wednesday'], days, 'Monday', false)).toEqual(['Wednesday']);
  });

  it('is drawn as a tick box a choice, with the chosen ones ticked', () => {
    const changed = vi.fn();
    const group = TickBoxes({ label: 'Days', options: days, chosen: ['Tuesday'], onChange: changed });
    const boxes = (group.props.children as { props: { children: [{ props: { type: string; checked: boolean; onChange: (e: unknown) => void } }, string] } }[]).map((l) => l.props.children);
    expect(boxes.map(([box, words]) => [box.props.type, box.props.checked, words])).toEqual([
      ['checkbox', false, 'Monday'], ['checkbox', true, 'Tuesday'], ['checkbox', false, 'Wednesday'],
    ]);
    boxes[0][0].props.onChange({ target: { checked: true } });
    expect(changed).toHaveBeenCalledWith(['Monday', 'Tuesday']);
  });
});

describe('a choice shown as not available', () => {
  const halves = [{ id: 'Morning', name: 'Morning', not_available: true }, { id: 'Afternoon', name: 'Afternoon', not_available: false }].map((row) => toOption(row, 'id', 'name'));

  it('says so, and only it does', () => {
    expect(halves.map(choiceText)).toEqual(['Morning, not available', 'Afternoon']);
    expect(halves.map((o) => o.notAvailable)).toEqual([true, undefined]);
    expect(toOption({ id: 'a', type: 'halves', fields: { name: 'A', not_available: true } }, 'id', 'name').notAvailable).toBe(true);
  });

  it('is not kept once chosen', () => {
    expect(stillOffered(['Morning', 'Afternoon'], halves)).toEqual(['Afternoon']);
  });

  it('is a tick box that cannot be ticked', () => {
    const group = TickBoxes({ label: 'Halves', options: halves, chosen: [], onChange: () => undefined });
    const boxes = (group.props.children as { props: { children: [{ props: { disabled?: boolean } }, string] } }[]).map((l) => l.props.children);
    expect(boxes.map(([box, words]) => [box.props.disabled ?? false, words])).toEqual([[true, 'Morning, not available'], [false, 'Afternoon']]);
  });
});

describe('asking a GET', () => {
  const list = (query: GetQueryFn, extra: unknown) =>
    evaluateWithGets((invoke) => invoke('act_list_times', { additional_days: extra }), { query, anchorId: 'j1' });

  it('asks again only when what it asks about changes', async () => {
    const server = vi.fn(async (_id: string, params: Record<string, unknown>) => [{ id: params.additional_days ? 'late' : 'early' }]);
    const asked = vi.fn();
    const query = askOnce(server, asked);
    expect(await list(query, null)).toEqual([{ id: 'early' }]);
    expect(await list(query, null)).toEqual([{ id: 'early' }]);
    expect(server).toHaveBeenCalledTimes(1);
    expect(await list(query, ['See additional days'])).toEqual([{ id: 'late' }]);
    expect(await list(query, null)).toEqual([{ id: 'early' }]);
    expect(server).toHaveBeenCalledTimes(2);
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it('keeps a refusal too, in its own words', async () => {
    const server = vi.fn(async () => { throw new Error('We have no times to offer online just now.'); });
    const query = askOnce(server, () => undefined);
    await expect(list(query, null)).rejects.toThrow(/^We have no times to offer online just now\.$/);
    await expect(list(query, null)).rejects.toThrow(/no times/);
    expect(server).toHaveBeenCalledTimes(1);
  });
});
