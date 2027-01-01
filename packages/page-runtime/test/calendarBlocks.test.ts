import { describe, expect, it } from 'vitest';
import {
  addDays, blockTimes, directionsUrl, findBlocks, hiddenAtFirst, hoursShown, monday, peopleOf, rangeTitle, readBlocks, readPlace, readStates, readView,
  shownBlocks, step, timesOf, writePlace,
} from '../src/components/calendarBlocks';

const STATES = readStates([
  { name: 'Booked', colour: 'blue', clickable: true },
  { name: 'Free', colour: 'green', look: 'dashed', hideForEveryone: true },
  { name: 'Travel', colour: 'yellow', look: 'strip', hideForEveryone: true },
]);
const at = (h: number, m = 0, d = 11) => new Date(2027, 0, d, h, m);
const iso = (h: number, m = 0, d = 11) => at(h, m, d).toISOString();
const read = (v: unknown) => readBlocks(v, STATES);

describe('states', () => {
  it('takes lists within lists: two reads, one of which answers in several', () => {
    const at = (id: string) => ({ id, state: 'A', start: '2027-01-04T09:00:00', hours: 1 });
    expect(readBlocks([[[at('1')], [], [at('2')]], [at('3')]], []).blocks.map((b) => b.id).sort()).toEqual(['1', '2', '3']);
  });

  it('fall back to plain grey, never clickable, for anything unknown or blank', () => {
    expect(readStates([{ name: 'X', colour: 'pink', look: 'wavy', clickable: 'yes' }, { colour: 'red' }, 'x'])).toEqual([
      { name: 'X', colour: 'grey', look: 'solid', clickable: false, hideForEveryone: false },
    ]);
    expect(readStates(undefined)).toEqual([]);
    expect([readView('month'), readView('year'), readView(undefined)]).toEqual(['month', 'week', 'week']);
  });
});

describe('blocks', () => {
  it('take any two of start, end and hours', () => {
    const { blocks, skipped } = read([
      { id: 'a', state: 'Booked', start: iso(7, 30), end: iso(9, 30) },
      { id: 'b', state: 'Booked', start: iso(10), hours: 4.5 },
      { id: 'c', state: 'Travel', end: iso(10), hours: 20 / 60 },
    ]);
    expect(skipped).toBe(0);
    expect(blocks.map((b) => [b.id, b.start, b.end])).toEqual([
      ['a', at(7, 30), at(9, 30)], ['c', at(9, 40), at(10)], ['b', at(10), at(14, 30)],
    ]);
  });

  it('that do not say when they are, or end before they start, are left out and counted', () => {
    const { blocks, skipped } = read([{ id: 'a', start: iso(9) }, { id: 'b', start: 'soon', hours: 2 }, { id: 'c', start: iso(9), end: iso(8) }, { id: 'd', start: iso(9), hours: 0 }, { id: 'e' }]);
    expect([blocks.length, skipped]).toEqual([0, 5]);
  });

  it('come as a list or as lists of lists, and anything else is none', () => {
    const a = { id: 'a', start: iso(9), hours: 1 };
    const b = { id: 'b', start: iso(11), hours: 1 };
    expect(read([[a], [b], []]).blocks.map((x) => x.id)).toEqual(['a', 'b']);
    expect(read([a, b]).blocks.map((x) => x.id)).toEqual(['a', 'b']);
    for (const none of [null, undefined, 'x', {}, [null]]) expect(read(none).blocks).toEqual([]);
  });

  it('keep what they were given, take their own colour, and a new state joins the key', () => {
    const given = { id: 'a', state: 'Travel', colour: 'red', start: iso(9), hours: 1, text: 'one\n\ntwo', person: 'Sam', record: 'r1' };
    const { blocks, states } = read([given, { id: 'b', state: 'Lunch', start: iso(12), hours: 1, text: ['x', null, 'y'], time_label: 'PM1' }]);
    expect(blocks[0].given).toBe(given);
    expect([blocks[0].colour, blocks[0].state.look, blocks[0].lines]).toEqual(['red', 'strip', ['one', 'two']]);
    expect(blocks[1].lines).toEqual(['x', 'y']);
    expect(blocks.map((b) => b.timeLabel)).toEqual(['', 'PM1']);
    expect(states.map((s) => s.name)).toEqual(['Booked', 'Free', 'Travel', 'Lunch']);
  });
});

describe('a block about its whole day', () => {
  const { blocks, skipped } = read([
    { id: 'job', state: 'Booked', start: iso(0), hours: 2, title: 'J-1' },
    { id: 'sam', day: '2027-01-11', title: 'Total time 9.1 h', person: 'Sam', start: iso(9), hours: 1 },
    { id: 'alex', day: '2027-01-11', title: 'Total time 11 h', person: 'Alex', colour: 'red' },
    { id: 'bad', day: 'someday' },
  ]);
  it('needs only its day, and comes before the day\'s others, by person', () => {
    expect(skipped).toBe(1);
    expect(blocks.map((b) => [b.id, b.wholeDay])).toEqual([['alex', true], ['sam', true], ['job', false]]);
    expect([blocks[1].start, blocks[1].end]).toEqual([at(0), at(0, 0, 12)]);
  });
  it('has no times to say, and does not stretch the hours shown', () => {
    expect(blocks.map(blockTimes)).toEqual(['', '', '12:00 – 2:00 am']);
    expect(hoursShown(blocks.filter((b) => b.wholeDay), at(0), 7)).toEqual({ from: 7, to: 18 });
  });
});

describe('directions', () => {
  it('open Google Maps between two addresses, or from where the person is', () => {
    const url = (row: object) => read([{ id: 'a', start: iso(9), hours: 1, ...row }]).blocks[0].directions;
    const both = new URL(url({ directions_from: '1 Home St & Co', directions_to: ' 5 Gum Rd, Reservoir ' })!);
    expect(both.origin + both.pathname).toBe('https://www.google.com/maps/dir/');
    expect(Object.fromEntries(both.searchParams)).toEqual({ api: '1', origin: '1 Home St & Co', destination: '5 Gum Rd, Reservoir', travelmode: 'driving' });
    expect(Object.fromEntries(new URL(url({ directions_to: '5 Gum Rd' })!).searchParams)).toEqual({ api: '1', destination: '5 Gum Rd', travelmode: 'driving' });
    expect(url({ directions_from: '1 Home St' })).toBeNull();
    expect(directionsUrl(null, null)).toBeNull();
  });
});

describe('finding a block', () => {
  const now = at(12, 0, 13);
  const { blocks } = read([
    { id: 'old', state: 'Booked', start: iso(9, 0, 11), hours: 2, title: 'J-0001', text: ['Pre-purchase', '5 Gum Rd'], person: 'Sam' },
    { id: 'late', state: 'Booked', start: iso(9, 0, 12), hours: 2, title: 'J-0002', text: '9 Gum Rd', person: 'Alex' },
    { id: 'next', state: 'Booked', start: iso(9, 0, 15), hours: 2, title: 'J-0010', text: '7 Gum Rd', person: 'Sam' },
    { id: 'after', state: 'Booked', start: iso(9, 0, 16), hours: 2, title: 'J-0011', text: '8 Elm St', person: 'Sam' },
    { id: 'drive', state: 'Travel', start: iso(8, 0, 15), hours: 1, title: 'J-0010 Gum' },
  ]);
  const find = (term: string) => findBlocks(blocks, term, now).map((b) => b.id);
  it('looks for every word in what a block says, whatever the capitals', () => {
    expect(find('j-0010')).toEqual(['next']);
    expect(find('GUM sam')).toEqual(['next', 'old']);
    expect(find('zebra')).toEqual([]);
    expect(find('  ')).toEqual([]);
  });
  it('puts what is to come first, then the past, the latest first', () => {
    expect(find('j-')).toEqual(['next', 'after', 'late', 'old']);
  });
});

describe('who and what is shown', () => {
  const { blocks } = read([
    { id: 'a', state: 'Booked', start: iso(9), hours: 1, person: 'Sam' },
    { id: 'b', state: 'Free', start: iso(9), hours: 1, person: 'Alex' },
  ]);
  it('one person or all of them, less the hidden states', () => {
    expect(peopleOf(blocks)).toEqual(['Alex', 'Sam']);
    expect(shownBlocks(blocks, null, []).length).toBe(2);
    expect(shownBlocks(blocks, 'Sam', []).map((b) => b.id)).toEqual(['a']);
    expect(shownBlocks(blocks, null, ['Free']).map((b) => b.id)).toEqual(['a']);
  });
  it('a state starts hidden only with Everyone, and only where there is a picker', () => {
    expect(hiddenAtFirst(STATES, ['Sam'], null)).toEqual(['Free', 'Travel']);
    expect(hiddenAtFirst(STATES, ['Sam'], 'Sam')).toEqual([]);
    expect(hiddenAtFirst(STATES, [], null)).toEqual([]);
  });
});

describe('days', () => {
  it('weeks start on Monday, and a month steps by its first day', () => {
    expect(monday(new Date(2027, 0, 17))).toEqual(new Date(2027, 0, 11));
    expect(monday(new Date(2027, 0, 11))).toEqual(new Date(2027, 0, 11));
    expect(step('month', new Date(2027, 0, 31), 1)).toEqual(new Date(2027, 1, 1));
    expect(step('week', new Date(2027, 0, 11), -1)).toEqual(new Date(2027, 0, 4));
    expect(addDays(new Date(2027, 0, 31), 1)).toEqual(new Date(2027, 1, 1));
  });
  it('are named in full only where they have to be', () => {
    expect(rangeTitle('week', new Date(2027, 0, 13))).toBe('11 – 17 January 2027');
    expect(rangeTitle('week', new Date(2027, 0, 28))).toBe('25 – 31 January 2027');
    expect(rangeTitle('week', new Date(2027, 2, 31))).toBe('29 March – 4 April 2027');
    expect(rangeTitle('week', new Date(2026, 11, 31))).toBe('28 December 2026 – 3 January 2027');
    expect(rangeTitle('day', new Date(2027, 0, 12))).toBe('Tuesday 12 January 2027');
    expect(rangeTitle('month', new Date(2027, 0, 12))).toBe('January 2027');
  });
  it('times say am and pm once when they agree', () => {
    expect(timesOf(at(7, 30), at(9, 30))).toBe('7:30 – 9:30 am');
    expect(timesOf(at(10), at(12))).toBe('10:00 am – 12:00 pm');
  });
});

describe('the hours shown', () => {
  const hours = (rows: unknown[], days = 7) => hoursShown(read(rows).blocks, at(0), days);
  it('are 7 to 6, stretched by a block outside them', () => {
    expect(hours([{ start: iso(9), hours: 2 }])).toEqual({ from: 7, to: 18 });
    expect(hours([{ start: iso(6, 40), hours: 1 }, { start: iso(17), hours: 1.5 }])).toEqual({ from: 6, to: 19 });
    expect(hours([{ start: iso(17), hours: 1 }])).toEqual({ from: 7, to: 18 });
  });
  it('take no notice of other days, and a block over midnight shows them all', () => {
    expect(hours([{ start: iso(4, 0, 25), hours: 1 }])).toEqual({ from: 7, to: 18 });
    expect(hours([{ start: iso(4, 0, 12), hours: 1 }], 1)).toEqual({ from: 7, to: 18 });
    expect(hours([{ start: iso(22), hours: 2 }])).toEqual({ from: 7, to: 24 });
    expect(hours([{ start: iso(22), hours: 4 }])).toEqual({ from: 0, to: 24 });
  });
});

describe('the place', () => {
  it('comes back as it was kept', () => {
    const place = { day: new Date(2027, 0, 11), view: 'month' as const, person: 'Sam', hidden: ['Free'] };
    expect(readPlace(writePlace(place))).toEqual(place);
  });
  it('that cannot be read is none', () => {
    for (const bad of [null, '', 'x', '{}', '[]', '{"day":"soon"}']) expect(readPlace(bad)).toBeNull();
  });
});
