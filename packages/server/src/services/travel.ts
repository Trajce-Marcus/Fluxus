// services.travel — which addresses are near another by car (BOOKING §8.3).
// Server hosts only: a form's own expressions run in the browser, which has no
// such service, so a form asks through a GET.
//
// `services.travel.within(address, addresses, minutes)`: those of the
// addresses within so many minutes' drive of the first, without traffic. One
// that is blank or cannot be found is left out. Null when the first cannot be
// found, and the script says what that means. It never guesses: when the
// provider cannot answer in time, the script fails.
//
// `services.travel.trips(visits)`: the drives between a day's visits, and from
// and to home, each with its own start and end (docs/CALENDAR.md §5). An
// indication to look at, not something to decide by, so it does the opposite
// when the provider cannot answer: null rather than a failure. An empty list
// says it did answer, and no drive is known.
//
// `services.travel.minutes(address, rows)`: the minutes from an address to each
// row's (BOOKING_HOURS §9). It shares `within`'s answers, and like `trips` it
// leaves out what is not known rather than fail.
//
// Once the provider has not answered in time, the rest of the request does not
// ask it again: a script may ask several times while it holds a record, and
// each wait is 5 seconds.

import type { ServiceModuleDef } from '@fluxus/dsl';
import type { Drive, DriveTimes, Leg, RouteDrives } from './googleRoutes';

export interface TravelServiceDeps {
  /** The provider; null when none is set up. */
  driveTimes: DriveTimes | null;
  /** The provider for `trips`; null when none is set up. */
  routeDrives?: RouteDrives | null;
}

const LABEL = 'services.travel.within';
/** Short: Submit asks while it holds the record. */
const TIMEOUT_MS = 5_000;
const NOT_AVAILABLE = 'Travel times are not available just now. Please try again later.';

const TRIPS = 'services.travel.trips';
const MINUTES = 'services.travel.minutes';
const MINUTE = 60_000;
/** No drive is drawn shorter than this, so there is room to read it. */
const LEAST_MINUTES = 15;

interface Visit {
  id: string;
  route: string;
  person: string | null;
  address: string;
  home: string;
  start: number;
  end: number;
}

/** A drive, ready to draw. A type, not an interface, so that it is a plain
 *  object to a script. */
export type Trip = {
  id: string;
  /** The visit it leads to; the last one, for the drive home. */
  visit: string;
  person: string | null;
  start: Date;
  end: Date;
  minutes: number;
  /** To the nearest one. */
  km: number;
  /** Where it starts and ends, as the visits gave them: a home is among them,
   *  so the script decides who is given these. */
  from: string;
  to: string;
  /** The minutes between the two visits; null on the first drive and the last. */
  allowed: number | null;
  fits: boolean;
};

const text = (x: unknown): string => (typeof x === 'string' ? x.trim() : '');

/** A script's row, its keys in lower case: FluxScript folds an object
 *  literal's, and a select's are as written. */
function rowOf(value: unknown, otherwise: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(otherwise);
  return Object.fromEntries(Object.entries(value).map(([k, x]) => [k.toLowerCase(), x]));
}

function visitOf(value: unknown): Visit {
  const v = rowOf(value, `${TRIPS}: each visit must be an object`);
  const start = v.start instanceof Date ? v.start.getTime() : Date.parse(text(v.start));
  const hours = Number(v.hours);
  if (text(v.id) === '' || text(v.route) === '') throw new Error(`${TRIPS}: each visit needs an id, and the route it is on`);
  if (Number.isNaN(start) || v.hours === null || !(hours > 0)) throw new Error(`${TRIPS}: each visit needs a start, and hours above 0`);
  return { id: text(v.id), route: text(v.route), person: text(v.person) || null, address: text(v.address), home: text(v.home), start, end: start + hours * 60 * MINUTE };
}

/** One route's drives, from its visits in order, the stops and what is between them. */
function tripsOf(visits: Visit[], stops: string[], legs: (Leg | null)[]): Trip[] {
  const trips: Trip[] = [];
  legs.forEach((leg, i) => {
    if (leg === null) return; // not known
    const minutes = Math.round(leg.seconds / 60);
    const from = i === 0 ? null : visits[i - 1];
    const to = i === visits.length ? null : visits[i];
    const known = { visit: (to ?? from)!.id, person: (to ?? from)!.person, minutes, km: Math.round(leg.metres / 1000), from: stops[i], to: stops[i + 1] };
    if (!to) {
      const done = Math.max(...visits.map((v) => v.end)); // where visits overlap, the last to start may not be the last to end
      trips.push({ id: `${from!.id}-home`, ...known, start: new Date(done), end: new Date(done + Math.max(minutes, LEAST_MINUTES) * MINUTE), allowed: null, fits: true });
      return;
    }
    const allowed = from ? Math.max(0, Math.round((to.start - from.end) / MINUTE)) : null;
    const fits = allowed === null || minutes <= allowed;
    const drawn = Math.max(fits ? minutes : allowed!, LEAST_MINUTES);
    trips.push({ id: `${to.id}-drive`, ...known, start: new Date(to.start - drawn * MINUTE), end: new Date(to.start), allowed, fits });
  });
  return trips;
}

export function buildTravelModule(deps: TravelServiceDeps): ServiceModuleDef {
  // Asked once in a request, however often its scripts ask. Nothing is kept
  // beyond it: the module is made for each request.
  const known = new Map<string, Drive>();
  const pair = (from: string, to: string) => JSON.stringify([from, to]);
  /** The provider did not answer in time, so it is not asked again. */
  let silent = false;
  /** Why it gave no answer, for the log: never an address. */
  const noAnswer = (err: unknown, signal: AbortSignal): string => {
    if (!signal.aborted) return err instanceof Error ? err.message : String(err);
    silent = true;
    return `no answer in ${TIMEOUT_MS / 1000} seconds`;
  };

  async function drives(from: string, to: string[], signal: AbortSignal): Promise<Drive[]> {
    const asked = to.filter((address) => !known.has(pair(from, address)));
    if (asked.length > 0) {
      if (!deps.driveTimes) {
        console.error('[travel] not set up: FLUXUS_GOOGLE_ROUTES_API_KEY is not set');
        throw new Error(NOT_AVAILABLE);
      }
      if (silent) throw new Error(NOT_AVAILABLE);
      try {
        const answers = await deps.driveTimes(from, asked, signal);
        asked.forEach((address, i) => known.set(pair(from, address), answers[i]));
      } catch (err) {
        console.error(`[travel] ${noAnswer(err, signal)}`);
        throw new Error(NOT_AVAILABLE);
      }
    }
    return to.map((address) => known.get(pair(from, address))!);
  }

  async function within(address: unknown, addresses: unknown, minutes: unknown): Promise<string[] | null> {
    if (address !== null && address !== undefined && typeof address !== 'string') throw new Error(`${LABEL}: the first value must be an address, as text`);
    if (!Array.isArray(addresses) || addresses.some((a) => a !== null && a !== undefined && typeof a !== 'string')) {
      throw new Error(`${LABEL}: the second value must be a list of addresses`);
    }
    if (typeof minutes !== 'number' || !(minutes > 0)) throw new Error(`${LABEL}: the minutes must be a number above 0`);

    const given = addresses.filter((a): a is string => typeof a === 'string' && a.trim() !== '');
    const to = [...new Set(given.map((a) => a.trim()))];
    if (to.length === 0) return [];
    const from = (address ?? '').trim();
    if (from === '') return null;

    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const answers = await drives(from, to, signal);
    // None found: is it the first one that cannot be? The drive to itself says.
    if (answers.every((d) => d === 'not-found') && (await drives(from, [from], signal))[0] === 'not-found') return null;
    const near = new Set(to.filter((_, i) => typeof answers[i] === 'number' && (answers[i] as number) <= minutes * 60));
    return given.filter((a) => near.has(a.trim()));
  }

  async function minutes(address: unknown, rows: unknown): Promise<{ id: string; minutes: number }[]> {
    if (address !== null && address !== undefined && typeof address !== 'string') throw new Error(`${MINUTES}: the first value must be an address, as text`);
    if (!Array.isArray(rows)) throw new Error(`${MINUTES}: the second value must be a list of rows, each with an id and an address`);
    const given = rows.map((row) => {
      const r = rowOf(row, `${MINUTES}: each row must be an object, with an id and an address`);
      if (text(r.id) === '') throw new Error(`${MINUTES}: each row needs an id`);
      return { id: text(r.id), address: text(r.address) };
    }).filter((r) => r.address !== '');
    const from = text(address);
    if (from === '' || given.length === 0) return [];

    const to = [...new Set(given.map((r) => r.address))];
    let answers: Drive[];
    try {
      answers = await drives(from, to, AbortSignal.timeout(TIMEOUT_MS));
    } catch {
      return []; // already in the log
    }
    const byAddress = new Map(to.map((a, i) => [a, answers[i]]));
    return given.flatMap(({ id, address: a }) => {
      const drive = byAddress.get(a);
      return typeof drive === 'number' ? [{ id, minutes: Math.round(drive / 60) }] : [];
    });
  }

  async function trips(value: unknown): Promise<Trip[] | null> {
    if (!Array.isArray(value)) throw new Error(`${TRIPS}: the visits must be a list`);
    const routes = new Map<string, Visit[]>();
    for (const visit of value.map(visitOf)) routes.set(visit.route, [...(routes.get(visit.route) ?? []), visit]);
    if (routes.size === 0) return [];
    if (!deps.routeDrives) {
      console.error('[travel] no drives: FLUXUS_GOOGLE_ROUTES_API_KEY is not set');
      return null;
    }
    if (silent) return null;
    const ask = deps.routeDrives;
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    // Each on its own: a route that fails loses its own drives.
    const found = await Promise.all([...routes.values()].map(async (visits) => {
      visits.sort((a, b) => a.start - b.start);
      const { home } = visits[0];
      const stops = [home, ...visits.map((v) => v.address), home];
      try {
        return tripsOf(visits, stops, await ask(stops, signal));
      } catch (err) {
        console.error(`[travel] no drives: ${noAnswer(err, signal)}`);
        return null;
      }
    }));
    return found.every((drives) => drives === null) ? null : found.flatMap((drives) => drives ?? []);
  }

  return {
    name: 'travel',
    description: 'Driving times between addresses.',
    functions: {
      within: {
        params: ['address', 'addresses', 'minutes'],
        description:
          "Those of the addresses within so many minutes' drive of the first, without traffic. One that is blank or cannot be found is left out; null when the first cannot be found. On the server only: a form asks through a GET.",
        kind: 'read',
        fn: within,
      },
      minutes: {
        params: ['address', 'rows'],
        description:
          "The minutes' drive from an address to each row's, without traffic. Each row: { id, address }; each answer: { id, minutes }. A row whose address is blank or cannot be found is left out, and all of them when the first cannot be found or no answer comes. On the server only.",
        kind: 'read',
        rowKeys: ['id', 'minutes'],
        fn: minutes,
      },
      trips: {
        params: ['visits'],
        description:
          "The drives between visits, and from and to home, ready to draw. Each visit: { id, route, person, address, start, hours, home }; those with the same route are driven in the order they start. Each drive: { id, visit, person, start, end, minutes, km, from, to, allowed, fits }, from and to being its two addresses. One to or from an address that cannot be found is left out; null when no answer comes. On the server only.",
        kind: 'read',
        rowKeys: ['id', 'visit', 'person', 'start', 'end', 'minutes', 'km', 'from', 'to', 'allowed', 'fits'],
        fn: trips,
      },
    },
  };
}
