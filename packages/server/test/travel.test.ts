// services.travel (BOOKING §8.3): which addresses are near another by car. The
// rules over a stand-in for the provider, how Google is asked and read over a
// stand-in for the network, and a GET and a hook using it as a solution does.

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SolutionModel } from '@fluxus/engine';
import { createDb, type Db } from '../src/db/client';
import { records } from '../src/db/schema';
import { ensureOperation, ensureSolution, putModel } from '../src/host';
import { appRouter } from '../src/router';
import { googleDriveTimes, type Drive, type DriveTimes, type RouteDrives } from '../src/services/googleRoutes';
import { buildTravelModule } from '../src/services/travel';

const NOT_AVAILABLE = 'Travel times are not available just now. Please try again later.';
/** Minutes from anywhere, by address; one not listed cannot be found. */
const MINUTES: Record<string, number> = { home: 0, near: 20, edge: 30, far: 45 };
const drive = (from: string, to: string): Drive =>
  !(from in MINUTES) || !(to in MINUTES) ? 'not-found' : to === 'island' ? 'no-route' : MINUTES[to] * 60;
const provider = () => vi.fn<DriveTimes>(async (from, to) => to.map((t) => drive(from, t)));
const within = (driveTimes: DriveTimes | null) =>
  buildTravelModule({ driveTimes }).functions.within.fn as (a: unknown, b: unknown, m: unknown) => Promise<string[] | null>;

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });

describe('services.travel.within', () => {
  it('gives back those within the minutes, the limit included, as they were written', async () => {
    expect(await within(provider())('home', ['far', ' near ', 'edge', 'near'], 30)).toEqual([' near ', 'edge', 'near']);
  });

  it('leaves out a blank one, and one that cannot be found', async () => {
    const ask = provider();
    expect(await within(ask)('home', [null, '', ' ', 'nowhere', 'near'], 30)).toEqual(['near']);
    expect(ask.mock.calls.map((c) => c[1])).toEqual([['nowhere', 'near']]);
  });

  it('gives null when the first cannot be found, or is blank', async () => {
    expect(await within(provider())('nowhere', ['near', 'far'], 30)).toBeNull();
    expect(await within(provider())(null, ['near'], 30)).toBeNull();
    // An address asked about itself: found, or not.
    expect(await within(provider())('nowhere', ['nowhere'], 1)).toBeNull();
    expect(await within(provider())('home', ['home'], 1)).toEqual(['home']);
  });

  it('gives an empty list, not null, when only the others cannot be found', async () => {
    expect(await within(provider())('home', ['nowhere'], 30)).toEqual([]);
  });

  it('with nothing to compare, asks nothing', async () => {
    const ask = provider();
    expect(await within(ask)('home', [], 30)).toEqual([]);
    expect(await within(ask)(null, [null, ''], 30)).toEqual([]);
    expect(ask).not.toHaveBeenCalled();
  });

  it('asks about a pair once in a request', async () => {
    const ask = provider();
    const fn = within(ask);
    await fn('home', ['near', 'near', 'far'], 30);
    await fn('home', ['near', 'edge'], 60);
    expect(ask.mock.calls.map((c) => c[1])).toEqual([['near', 'far'], ['edge']]);
  });

  it('never guesses: no provider, or one that fails, is said in plain words', async () => {
    await expect(within(null)('home', ['near'], 30)).rejects.toThrow(NOT_AVAILABLE);
    await expect(within(async () => { throw new Error('Google answered 429'); })('home', ['near'], 30)).rejects.toThrow(NOT_AVAILABLE);
  });

  it('gives up after 5 seconds', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => AbortSignal.abort());
    const slow: DriveTimes = (_from, _to, signal) => new Promise((_, reject) => { if (signal.aborted) reject(signal.reason as Error); });
    await expect(within(slow)('home', ['near'], 30)).rejects.toThrow(NOT_AVAILABLE);
    expect(timeout).toHaveBeenCalledWith(5000);
    timeout.mockRestore();
  });

  it("says what is wrong with a script's own mistake", async () => {
    const fn = within(provider());
    await expect(fn('home', 'near', 30)).rejects.toThrow(/must be a list of addresses/);
    await expect(fn('home', ['near'], null)).rejects.toThrow(/minutes must be a number/);
    await expect(fn(7, ['near'], 30)).rejects.toThrow(/must be an address/);
  });
});

describe('services.travel.minutes', () => {
  const both = (driveTimes: DriveTimes | null) => {
    const { within: w, minutes: m } = buildTravelModule({ driveTimes }).functions;
    return { within: w.fn as (a: unknown, b: unknown, n: unknown) => Promise<string[] | null>, minutes: m.fn as (a: unknown, rows: unknown) => Promise<{ id: string; minutes: number }[]> };
  };
  const row = (id: string, address: unknown) => ({ id, address });

  it("gives the minutes to each row's address, by the row's id, to the nearest one", async () => {
    const ask = vi.fn<DriveTimes>(async (_from, to) => to.map((t) => (t === 'near' ? 20 * 60 + 29 : 30)));
    expect(await both(ask).minutes('home', [row('a', ' near '), row('b', 'far'), row('c', 'near')])).toEqual([{ id: 'a', minutes: 20 }, { id: 'b', minutes: 1 }, { id: 'c', minutes: 20 }]);
    expect(ask.mock.calls.map((c) => c[1])).toEqual([['near', 'far']]);
  });

  it('leaves out a row whose address is blank, cannot be found, or has no road to it', async () => {
    expect(await both(async (_f, to) => to.map((t): Drive => (t === 'island' ? 'no-route' : t === 'nowhere' ? 'not-found' : 600))).minutes('home', [row('a', null), row('b', ' '), row('c', 'nowhere'), row('d', 'island'), row('e', 'near')]))
      .toEqual([{ id: 'e', minutes: 10 }]);
  });

  it('leaves them all out, and never fails, when the first is blank or not found, or no answer comes', async () => {
    const rows = [row('a', 'near')];
    expect(await both(provider()).minutes('nowhere', rows)).toEqual([]);
    expect(await both(provider()).minutes(null, rows)).toEqual([]);
    expect(await both(null).minutes('home', rows)).toEqual([]);
    expect(await both(async () => { throw new Error('Google answered 429'); }).minutes('home', rows)).toEqual([]);
  });

  it("shares within's answers, so the two together cost what one does", async () => {
    const ask = provider();
    const { within: w, minutes: m } = both(ask);
    await w('home', ['near', 'far'], 30);
    expect(await m('home', [row('a', 'near'), row('b', 'far')])).toEqual([{ id: 'a', minutes: 20 }, { id: 'b', minutes: 45 }]);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("says what is wrong with a script's own mistake", async () => {
    const { minutes: m } = both(provider());
    await expect(m('home', 'near')).rejects.toThrow(/must be a list of rows/);
    await expect(m('home', ['near'])).rejects.toThrow(/each row must be an object/);
    await expect(m('home', [{ address: 'near' }])).rejects.toThrow(/needs an id/);
    await expect(m(7, [])).rejects.toThrow(/must be an address/);
  });
});

describe('one wait in a request', () => {
  const visits = [{ id: 'v', route: 'r', address: 'near', home: 'home', start: '2027-01-11T09:00:00Z', hours: 2 }];
  const made = (driveTimes: DriveTimes, routeDrives: RouteDrives) => {
    const { functions } = buildTravelModule({ driveTimes, routeDrives });
    return (name: string, ...args: unknown[]) => (functions[name].fn as (...a: unknown[]) => Promise<unknown>)(...args);
  };
  const late = (signal: AbortSignal) => new Promise<never>((_, reject) => { if (signal.aborted) reject(signal.reason as Error); });
  const aborted = () => vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => AbortSignal.abort());

  it('once there is no answer in time, nothing more is asked, whichever asks', async () => {
    const matrix = vi.fn<DriveTimes>((_f, _t, signal) => late(signal));
    const routes = vi.fn<RouteDrives>((_s, signal) => late(signal));
    const timeout = aborted();
    const call = made(matrix, routes);
    expect(await call('trips', visits)).toBeNull();
    expect(await call('trips', visits)).toBeNull();
    expect(await call('minutes', 'home', [{ id: 'a', address: 'near' }])).toEqual([]);
    await expect(call('within', 'home', ['near'], 30)).rejects.toThrow(NOT_AVAILABLE);
    expect([routes.mock.calls.length, matrix.mock.calls.length]).toEqual([1, 0]);

    const other = made(matrix, routes);
    await expect(other('within', 'home', ['near'], 30)).rejects.toThrow(NOT_AVAILABLE);
    expect(await other('trips', visits)).toBeNull();
    expect([routes.mock.calls.length, matrix.mock.calls.length]).toEqual([1, 1]);
    timeout.mockRestore();
  });

  it('trips: an answer with no known drive is an empty list, no answer is null', async () => {
    expect(await made(provider(), async (stops) => stops.slice(1).map(() => null))('trips', visits)).toEqual([]);
    expect(await made(provider(), async () => { throw new Error('Google answered 429'); })('trips', visits)).toBeNull();
  });

  it('what was already answered still is', async () => {
    const answers = provider();
    const call = made((from, to, signal) => (signal.aborted ? late(signal) : answers(from, to, signal)), (_s, signal) => late(signal));
    await call('within', 'home', ['near'], 30);
    const timeout = aborted();
    await call('trips', visits);
    timeout.mockRestore();
    expect(await call('minutes', 'home', [{ id: 'a', address: 'near' }])).toEqual([{ id: 'a', minutes: 20 }]);
    expect(await call('within', 'home', ['near'], 30)).toEqual(['near']);
    await expect(call('within', 'home', ['far'], 30)).rejects.toThrow(NOT_AVAILABLE);
  });

  it('a refusal is an answer: it took no time, so the next is asked', async () => {
    const matrix = vi.fn<DriveTimes>(async () => { throw new Error('Google answered 429'); });
    const call = made(matrix, async () => []);
    await call('minutes', 'home', [{ id: 'a', address: 'near' }]);
    await call('minutes', 'home', [{ id: 'a', address: 'near' }]);
    expect(matrix).toHaveBeenCalledTimes(2);
  });
});

describe("Google's Routes API", () => {
  const env = { FLUXUS_GOOGLE_ROUTES_API_KEY: 'k' };
  const answering = (elements: unknown, status = 200) =>
    vi.fn<typeof fetch>(async () => new Response(JSON.stringify(elements), { status }));
  const never = new AbortController().signal;

  it('is not set up without its key', () => {
    expect(googleDriveTimes({})).toBeNull();
  });

  it('sends addresses only, asks without traffic, and reads the pairs in any order', async () => {
    const net = answering([
      { originIndex: 0, destinationIndex: 2, status: {}, condition: 'ROUTE_NOT_FOUND' },
      { originIndex: 0, destinationIndex: 0, status: {}, duration: '160s', condition: 'ROUTE_EXISTS' },
      { originIndex: 0, destinationIndex: 1, status: { code: 5, message: 'x' } },
    ]);
    expect(await googleDriveTimes(env, net)!('1 A St', ['2 B St', '3 C St', '4 D St'], never)).toEqual([160, 'not-found', 'no-route']);
    const [url, init] = net.mock.calls[0];
    expect(url).toBe('https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix');
    expect((init!.headers as Record<string, string>)['X-Goog-FieldMask']).toContain('status');
    expect(JSON.parse(init!.body as string)).toEqual({
      origins: [{ waypoint: { address: '1 A St' } }],
      destinations: ['2 B St', '3 C St', '4 D St'].map((address) => ({ waypoint: { address } })),
      travelMode: 'DRIVE', routingPreference: 'TRAFFIC_UNAWARE', regionCode: 'au',
    });
  });

  it('splits more than 49 into requests of 50 addresses at most, and keeps their order', async () => {
    const net = vi.fn<typeof fetch>(async (_url, init) => {
      const { destinations } = JSON.parse(init!.body as string) as { destinations: { waypoint: { address: string } }[] };
      return new Response(JSON.stringify(destinations.map((d, i) => ({ destinationIndex: i, status: {}, condition: 'ROUTE_EXISTS', duration: `${d.waypoint.address}s` }))));
    });
    const to = Array.from({ length: 120 }, (_, i) => String(i));
    expect(await googleDriveTimes(env, net)!('a', to, never)).toEqual(to.map(Number));
    expect(net).toHaveBeenCalledTimes(3);
  });

  it('fails rather than guess: a refusal, another error on a pair, a pair left out', async () => {
    const ask = (net: typeof fetch) => googleDriveTimes(env, net)!('a', ['b'], never);
    const refused = { error: { code: 403, status: 'PERMISSION_DENIED', message: 'about 1 Secret St', details: [{ reason: 'API_KEY_INVALID' }] } };
    await expect(ask(answering(refused, 403))).rejects.toThrow('Google answered 403 PERMISSION_DENIED (API_KEY_INVALID)');
    await expect(ask(answering([{ destinationIndex: 0, status: { code: 8 } }]))).rejects.toThrow(/code 8/);
    await expect(ask(answering([]))).rejects.toThrow(/left a pair out/);
    await expect(ask(answering([{ destinationIndex: 0, status: {}, condition: 'ROUTE_EXISTS' }]))).rejects.toThrow(/left a pair out/);
    await expect(ask(answering({}))).rejects.toThrow(/other than a list/);
  });
});

describe('a solution using it', () => {
  const SOL = 'test/travel';
  const model: SolutionModel = {
    access: { roles: [] },
    attributes: [],
    recordTypes: [{ id: 'rt_jobs', name: 'Jobs', description: '', workflow_ref: 'wf_jobs', custom_fields: [{ key: 'address', type: 'text' }, { key: 'status', type: 'text' }] }],
    activities: [
      { id: 'act_get_near', name: 'Near', description: '', record_map: 'GET', attributes: [], before_hook: null, after_hook: null,
        returns: "records.jobs.where(address in services.travel.within(context.record.address, records.jobs.values(address), 30)).count" },
      { id: 'act_check', name: 'Check', description: '', record_map: 'UPDATE', attributes: [], before_hook: null,
        after_hook: "if services.travel.within(context.record.address, [context.record.address], 1) is null { fail('Not on the map') }\ncontext.record.update({ status: 'Found' })" },
    ],
    workflows: [{ id: 'wf_jobs', name: 'Jobs', description: '', activities: [{ activity_ref: 'act_get_near' }, { activity_ref: 'act_check' }] }],
  };
  let db: Db;
  const caller = (driveTimes: DriveTimes | null) => appRouter.createCaller({ db, driveTimes });

  beforeAll(async () => {
    db = await createDb();
    await ensureSolution(db, SOL, 'Travel');
    await putModel(db, SOL, model);
    await ensureOperation(db, SOL, SOL, 'Travel');
    await db.insert(records).values(['home', 'near', 'far', 'nowhere', null].map((address, i) => ({
      operationId: SOL, id: `J${i}`, typeRef: 'rt_jobs', customFields: { address }, activityHistory: [],
    })));
  });

  it('works in a GET, over the addresses of a query', async () => {
    await expect(caller(provider()).activities.query({ operationId: SOL, activityId: 'act_get_near', recordId: 'J0' })).resolves.toMatchObject({ data: 2 });
  });

  it('works in a hook, which says what an address it cannot find means', async () => {
    await expect(caller(provider()).activities.run({ operationId: SOL, activityId: 'act_check', recordId: 'J0' })).resolves.toMatchObject({ status: 'done' });
    await expect(caller(provider()).activities.run({ operationId: SOL, activityId: 'act_check', recordId: 'J3' })).rejects.toThrow(/Not on the map/);
  });

  it('says travel times are not available when none are set up', async () => {
    await expect(caller(null).activities.query({ operationId: SOL, activityId: 'act_get_near', recordId: 'J0' })).rejects.toThrow(NOT_AVAILABLE);
  });
});
