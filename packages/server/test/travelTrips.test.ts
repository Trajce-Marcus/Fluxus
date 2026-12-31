// services.travel.trips (docs/CALENDAR.md §5): the drives of a day, ready to
// draw. The rules over a stand-in for the provider, how Google is asked and read
// over a stand-in for the network, and a GET that turns them into blocks.

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SolutionModel } from '@fluxus/engine';
import { createDb, type Db } from '../src/db/client';
import { records } from '../src/db/schema';
import { ensureOperation, ensureSolution, putModel } from '../src/host';
import { appRouter } from '../src/router';
import { googleRouteDrives, type RouteDrives } from '../src/services/googleRoutes';
import { buildTravelModule, type Trip } from '../src/services/travel';

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => { logged = vi.spyOn(console, 'error').mockImplementation(() => undefined); });

/** Stops on a line, a minute and 900 metres apart: 'h0' to 'a20' is 20 minutes, 18 km. */
const spot = (s: string): number | null => (s === '' || s === 'nowhere' ? null : Number(/-?\d+/.exec(s)![0]));
const line = () => vi.fn<RouteDrives>(async (stops) => stops.slice(1).map((s, i) => {
  const [a, b] = [spot(stops[i]), spot(s)];
  return a === null || b === null ? null : { seconds: Math.abs(a - b) * 60, metres: Math.abs(a - b) * 900 };
}));
const trips = (routeDrives: RouteDrives | null) => buildTravelModule({ driveTimes: null, routeDrives }).functions.trips.fn as (v: unknown) => Promise<Trip[]>;
const at = (h: number, m = 0) => new Date(Date.UTC(2027, 0, 11, h, m));
const visit = (id: string, h: number, address: string, more = {}) => ({ id, route: 'sam 11', person: 'Sam', address, start: at(h).toISOString(), hours: 2, home: 'h0', ...more });

describe('services.travel.trips', () => {
  it('drives from home, between the visits and home again, ending as each starts', async () => {
    const ask = line();
    const out = await trips(ask)([visit('b', 10, 'a40'), visit('a', 7, 'a25')]);
    expect(ask.mock.calls.map((c) => c[0])).toEqual([['h0', 'a25', 'a40', 'h0']]);
    expect(out).toEqual([
      { id: 'a-drive', visit: 'a', person: 'Sam', start: at(6, 35), end: at(7), minutes: 25, km: 23, from: 'h0', to: 'a25', allowed: null, fits: true },
      { id: 'b-drive', visit: 'b', person: 'Sam', start: at(9, 45), end: at(10), minutes: 15, km: 14, from: 'a25', to: 'a40', allowed: 60, fits: true },
      { id: 'b-home', visit: 'b', person: 'Sam', start: at(12), end: at(12, 40), minutes: 40, km: 36, from: 'a40', to: 'h0', allowed: null, fits: true },
    ]);
  });

  it('one that does not fit fills the time there is, at least 15 minutes of it', async () => {
    const between = async (hours: number) => (await trips(line())([visit('a', 7, 'a0', { hours }), visit('b', 10, 'a50')])).find((t) => t.id === 'b-drive')!;
    expect(await between(2.5)).toMatchObject({ start: at(9, 30), minutes: 50, allowed: 30, fits: false });
    expect(await between(2.9)).toMatchObject({ start: at(9, 45), minutes: 50, allowed: 6, fits: false });
    expect(await between(4)).toMatchObject({ start: at(9, 45), minutes: 50, allowed: 0, fits: false });
  });

  it('goes home once the last to end is over', async () => {
    const out = await trips(line())([visit('a', 7, 'a10', { hours: 8 }), visit('b', 10, 'a20')]);
    expect(out.find((t) => t.id === 'b-home')).toMatchObject({ start: at(15), minutes: 20 });
  });

  it('a drive exactly as long as the time allowed fits', async () => {
    expect((await trips(line())([visit('a', 7, 'a0'), visit('b', 10, 'a60')]))[1]).toMatchObject({ allowed: 60, minutes: 60, fits: true });
  });

  it('asks once for each route, and keeps two people of one name apart', async () => {
    const ask = line();
    const out = await trips(ask)([visit('a', 7, 'a10'), visit('b', 7, 'a20', { route: 'other sam 11', home: null })]);
    expect(ask.mock.calls.map((c) => c[0])).toEqual([['h0', 'a10', 'h0'], ['', 'a20', '']]);
    expect(out.map((t) => t.id)).toEqual(['a-drive', 'a-home']);
  });

  it('leaves out a drive to or from an address that is blank or not found', async () => {
    const ids = async (...v: unknown[]) => (await trips(line())(v)).map((t) => t.id);
    expect(await ids(visit('a', 7, 'a10'), visit('b', 10, 'nowhere'), visit('c', 13, 'a30'))).toEqual(['a-drive', 'c-home']);
    expect(await ids(visit('a', 7, 'a10', { address: null }))).toEqual([]);
  });

  it('keeps a drive of no length, and gives a short one 15 minutes to be read in', async () => {
    expect(await trips(line())([visit('a', 7, 'a0'), visit('b', 10, 'a5')])).toEqual([
      { id: 'a-drive', visit: 'a', person: 'Sam', start: at(6, 45), end: at(7), minutes: 0, km: 0, from: 'h0', to: 'a0', allowed: null, fits: true },
      { id: 'b-drive', visit: 'b', person: 'Sam', start: at(9, 45), end: at(10), minutes: 5, km: 5, from: 'a0', to: 'a5', allowed: 60, fits: true },
      { id: 'b-home', visit: 'b', person: 'Sam', start: at(12), end: at(12, 15), minutes: 5, km: 5, from: 'a5', to: 'h0', allowed: null, fits: true },
    ]);
  });

  it('gives an empty list when no answer comes, and loses only the route that failed', async () => {
    expect(await trips(null)([visit('a', 7, 'a10')])).toEqual([]);
    const some: RouteDrives = async (stops, signal) => { if (stops[1] === 'a10') throw new Error('Google answered 429'); return line()(stops, signal); };
    expect((await trips(some)([visit('a', 7, 'a10'), visit('b', 7, 'a20', { route: 'x' })])).map((t) => t.id)).toEqual(['b-drive', 'b-home']);
    expect(logged.mock.calls.flat().join()).not.toContain('a10');
  });

  it('with no visits asks nothing', async () => {
    const ask = line();
    expect(await trips(ask)([])).toEqual([]);
    expect(ask).not.toHaveBeenCalled();
  });

  it("says what is wrong with a script's own mistake", async () => {
    await expect(trips(line())('x')).rejects.toThrow(/must be a list/);
    await expect(trips(line())([7])).rejects.toThrow(/must be an object/);
    await expect(trips(line())([visit('a', 7, 'a1', { route: null })])).rejects.toThrow(/the route it is on/);
    for (const hours of [null, 0, 'x']) await expect(trips(line())([visit('a', 7, 'a1', { hours })])).rejects.toThrow(/hours above 0/);
  });
});

describe("Google's Compute Routes", () => {
  const env = { FLUXUS_GOOGLE_ROUTES_API_KEY: 'k' };
  const never = new AbortController().signal;
  const leg = (n: number) => ({ seconds: n, metres: n * 1000 });
  type Body = { origin: { address: string }; destination: { address: string }; intermediates: { address: string }[] };
  /** Google as tried 2026-12-31: one address not found, and there are no routes at all. */
  const google = (kind: (address: string) => 'ok' | 'lost' | 'state' | 'island' = () => 'ok') => vi.fn<typeof fetch>(async (_url, init) => {
    const b = JSON.parse(init!.body as string) as Body;
    const stops = [b.origin, ...b.intermediates, b.destination].map((s) => s.address);
    const said = stops.map((s) => (kind(s) === 'lost' ? { geocoderStatus: { code: 5, message: 'Address not found.' } } : { geocoderStatus: {}, type: [kind(s) === 'state' ? 'administrative_area_level_1' : 'street_address'] }));
    const none = stops.some((s) => ['lost', 'island'].includes(kind(s)));
    return new Response(JSON.stringify({
      ...(none ? {} : { routes: [{ legs: stops.slice(1).map((s) => ({ duration: `${Number(s)}s`, ...(s === '1' ? {} : { distanceMeters: Number(s) * 1000 }) })) }] }),
      geocodingResults: { origin: said[0], destination: said[said.length - 1], intermediates: said.slice(1, -1).map((g, i) => ({ ...g, intermediateWaypointRequestIndex: i })).reverse() },
    }));
  });

  it('asks once for a day, addresses only, without traffic', async () => {
    const net = google();
    expect(await googleRouteDrives(env, net)!(['1', '2', '3', '1'], never)).toEqual([leg(2), leg(3), { seconds: 1, metres: 0 }]); // a distance of 0 is left out of its answer
    expect(net).toHaveBeenCalledTimes(1);
    const [url, init] = net.mock.calls[0];
    expect(url).toBe('https://routes.googleapis.com/directions/v2:computeRoutes');
    expect(JSON.parse(init!.body as string)).toEqual({
      origin: { address: '1' }, destination: { address: '1' }, intermediates: [{ address: '2' }, { address: '3' }],
      travelMode: 'DRIVE', routingPreference: 'TRAFFIC_UNAWARE', regionCode: 'au',
    });
    expect(googleRouteDrives({})).toBeNull();
  });

  it('one it cannot find: asks again without it, and keeps the other drives', async () => {
    const net = google((s) => (s === '3' ? 'lost' : 'ok'));
    expect(await googleRouteDrives(env, net)!(['1', '2', '3', '4', '5'], never)).toEqual([leg(2), null, null, leg(5)]);
    expect(net).toHaveBeenCalledTimes(3);
  });

  it('one of which it found only the state counts as not found', async () => {
    const net = google((s) => (s === '3' ? 'state' : 'ok'));
    expect(await googleRouteDrives(env, net)!(['1', '2', '3', '4'], never)).toEqual([leg(2), null, null]);
    expect(net).toHaveBeenCalledTimes(1);
  });

  it('no road, and it does not ask twice', async () => {
    const net = google((s) => (s === '2' ? 'island' : 'ok'));
    expect(await googleRouteDrives(env, net)!(['1', '2', '3'], never)).toEqual([null, null]);
    expect(net).toHaveBeenCalledTimes(1);
  });

  it('does not ask about a blank, and splits a long route where one request ends and the next begins', async () => {
    const net = google();
    expect(await googleRouteDrives(env, net)!(['', '2', ''], never)).toEqual([null, null]);
    expect(await googleRouteDrives(env, net)!(['', ' ', '3', '4', ''], never)).toEqual([null, null, leg(4), null]);
    expect(net).toHaveBeenCalledTimes(1);
    const long = Array.from({ length: 25 }, (_, i) => String(i));
    expect(await googleRouteDrives(env, net)!(long, never)).toEqual(long.slice(1).map((s) => (s === '1' ? { seconds: 1, metres: 0 } : leg(Number(s)))));
    expect(net).toHaveBeenCalledTimes(4);
  });

  it('fails on a refusal, or an answer with something left out', async () => {
    const ask = (body: unknown, status = 200) => googleRouteDrives(env, async () => new Response(JSON.stringify(body), { status }))!(['1', '2'], never);
    await expect(ask({ error: { status: 'PERMISSION_DENIED', message: 'about 1 Secret St' } }, 403)).rejects.toThrow('Google answered 403 PERMISSION_DENIED');
    await expect(ask({ routes: [{ legs: [] }] })).rejects.toThrow(/left a drive out/);
    await expect(ask({ routes: [{ legs: [{}] }] })).rejects.toThrow(/left a duration out/);
  });
});

describe('a solution using it', () => {
  const SOL = 'test/trips';
  const model: SolutionModel = {
    access: { roles: [] }, attributes: [],
    recordTypes: [{ id: 'rt_jobs', name: 'Jobs', description: '', workflow_ref: 'wf_jobs', custom_fields: [{ key: 'address', type: 'text' }, { key: 'at', type: 'datetime' }, { key: 'hours', type: 'decimal' }] }],
    activities: [{ id: 'act_list_trips', name: 'Trips', description: '', record_map: 'GET', attributes: [], before_hook: null, after_hook: null,
      returns: "services.travel.trips(records.jobs.where(at is not null).select(id, route: 'r', person: 'Sam', address, start: at, hours: iif(hours is null, 2, hours), home: 'h0'))\n  .select(id, state: 'Travel', start, end, person, colour: iif(fits, null, 'red'), title: minutes + ' min, ' + km + ' km', directions_from: from, directions_to: to)" }],
    workflows: [{ id: 'wf_jobs', name: 'Jobs', description: '', activities: [{ activity_ref: 'act_list_trips' }] }],
  };
  let db: Db;
  beforeAll(async () => {
    db = await createDb();
    await ensureSolution(db, SOL, 'Trips');
    await putModel(db, SOL, model);
    await ensureOperation(db, SOL, SOL, 'Trips');
    await db.insert(records).values([['J1', 'a10', at(7), 2.5], ['J2', 'a50', at(10), null]].map(([id, address, start, hours]) => ({
      operationId: SOL, id: id as string, typeRef: 'rt_jobs', customFields: { address, at: (start as Date).toISOString(), hours }, activityHistory: [],
    })));
  });

  it('turns them into blocks for a calendar', async () => {
    const { data } = await appRouter.createCaller({ db, routeDrives: line() }).activities.query({ operationId: SOL, activityId: 'act_list_trips', recordId: 'J1' });
    const said = (data as { start: string; end: string }[]).map(({ start, end, ...b }) => ({ ...b, start: new Date(start), end: new Date(end) }));
    const known = { state: 'Travel', person: 'Sam' };
    expect(said).toEqual([
      { ...known, id: 'J1-drive', colour: null, title: '10 min, 9 km', directions_from: 'h0', directions_to: 'a10', start: at(6, 45), end: at(7) },
      { ...known, id: 'J2-drive', colour: 'red', title: '40 min, 36 km', directions_from: 'a10', directions_to: 'a50', start: at(9, 30), end: at(10) },
      { ...known, id: 'J2-home', colour: null, title: '50 min, 45 km', directions_from: 'a50', directions_to: 'h0', start: at(12), end: at(12, 50) },
    ]);
  });
});
