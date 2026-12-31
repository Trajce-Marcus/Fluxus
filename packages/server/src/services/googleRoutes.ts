// Driving times — Google's Routes API: Compute Route Matrix, one address against
// many (SCHEDULING §8.1), and Compute Routes, the drives of a day in order
// (docs/CALENDAR.md §5).
// Only the travel service imports this: nothing else in the platform names
// Google, so another provider can replace it behind the same function.
//
// Only addresses are sent, never names, and nothing is kept: Google's terms do
// not allow keeping driving times.

/** The seconds it takes to drive there; or there is no road there; or the
 *  address (or the one it is asked from) cannot be found. */
export type Drive = number | 'no-route' | 'not-found';

/** The drive from one address to each of the others, in their order, without
 *  traffic. Fails when Google cannot be asked, or `signal` gives up first. */
export type DriveTimes = (from: string, to: string[], signal: AbortSignal) => Promise<Drive[]>;

const ENDPOINT = 'https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix';
/** Google takes 50 addresses in a request, the one asked from included. */
const PER_REQUEST = 49;
/** Google's codes for an address it cannot place: invalid argument, not found. */
const NOT_PLACED = new Set([3, 5]);

interface Element {
  destinationIndex?: number;
  status?: { code?: number };
  condition?: string;
  duration?: string;
  error?: unknown;
}

/**
 * Google's driving times, from `FLUXUS_GOOGLE_ROUTES_API_KEY`; null when it is
 * not set. `TRAFFIC_UNAWARE` is both what the scripts want, the same answer at
 * any hour, and the price with 10,000 results a month free.
 */
export function googleDriveTimes(env: NodeJS.ProcessEnv = process.env, fetchFn: typeof fetch = fetch): DriveTimes | null {
  const key = env.FLUXUS_GOOGLE_ROUTES_API_KEY;
  if (!key) return null;
  const waypoint = (address: string) => ({ waypoint: { address } });

  const ask = async (from: string, to: string[], signal: AbortSignal): Promise<Drive[]> => {
    const res = await fetchFn(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key,
        // Without `status` every pair looks right, whatever went wrong.
        'X-Goog-FieldMask': 'originIndex,destinationIndex,status,condition,duration',
      },
      body: JSON.stringify({
        origins: [waypoint(from)],
        destinations: to.map(waypoint),
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_UNAWARE',
        // An address that names no country is read as an Australian one.
        regionCode: 'au',
      }),
      signal,
    });
    if (!res.ok) throw new Error(await refusal(res));
    const elements = (await res.json()) as Element[];
    if (!Array.isArray(elements)) throw new Error('Google answered something other than a list');

    const drives = new Array<Drive | undefined>(to.length).fill(undefined);
    for (const el of elements) {
      const code = el.status?.code ?? 0;
      if (el.error || (code !== 0 && !NOT_PLACED.has(code))) throw new Error(`Google could not work out a pair (code ${code})`);
      const seconds = Number(/^(\d+(?:\.\d+)?)s$/.exec(el.duration ?? '')?.[1] ?? NaN);
      drives[el.destinationIndex ?? 0] =
        code !== 0 ? 'not-found' : el.condition === 'ROUTE_NOT_FOUND' ? 'no-route' : Number.isNaN(seconds) ? undefined : seconds;
    }
    // Never guessed: a pair it said nothing usable about fails the whole.
    if (drives.some((d) => d === undefined)) throw new Error('Google left a pair out of its answer');
    return drives as Drive[];
  };

  return async (from, to, signal) => {
    const parts: string[][] = [];
    for (let i = 0; i < to.length; i += PER_REQUEST) parts.push(to.slice(i, i + PER_REQUEST));
    return (await Promise.all(parts.map((part) => ask(from, part, signal)))).flat();
  };
}

/** One drive along a route. */
export interface Leg { seconds: number; metres: number }

/** The drives along some stops in order: one fewer than the stops.
 *  Null where there is no road, or either end is blank or cannot be placed.
 *  Fails when Google cannot be asked, or `signal` gives up first. */
export type RouteDrives = (stops: string[], signal: AbortSignal) => Promise<(Leg | null)[]>;

const ROUTES_ENDPOINT = 'https://routes.googleapis.com/directions/v2:computeRoutes';
/** The two ends and ten between: more than that is billed at a higher price. */
const STOPS_PER_REQUEST = 12;

interface Geocoded {
  geocoderStatus?: { code?: number };
  type?: string[];
}
interface RouteAnswer {
  routes?: { legs?: { duration?: string; distanceMeters?: number }[] }[];
  geocodingResults?: { origin?: Geocoded; destination?: Geocoded; intermediates?: (Geocoded & { intermediateWaypointRequestIndex?: number })[] };
}

/** Not found, or only its state or country was: Google then uses the middle of it. */
const unplaced = (g: Geocoded | undefined): boolean =>
  (g?.geocoderStatus?.code ?? 0) !== 0 || (g?.type ?? []).some((t) => t === 'administrative_area_level_1' || t === 'country');

/** Google's drives along a route, one request for up to twelve stops; null
 *  when its key is not set. */
export function googleRouteDrives(env: NodeJS.ProcessEnv = process.env, fetchFn: typeof fetch = fetch): RouteDrives | null {
  const key = env.FLUXUS_GOOGLE_ROUTES_API_KEY;
  if (!key) return null;
  const waypoint = (address: string) => ({ address });

  /** `again` is for the stops that remain once the ones not found are out. */
  const ask = async (stops: string[], signal: AbortSignal, again = false): Promise<(Leg | null)[]> => {
    const res = await fetchFn(ROUTES_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': 'routes.legs.duration,routes.legs.distanceMeters,geocodingResults',
      },
      body: JSON.stringify({
        origin: waypoint(stops[0]),
        destination: waypoint(stops[stops.length - 1]),
        intermediates: stops.slice(1, -1).map(waypoint),
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_UNAWARE',
        regionCode: 'au',
      }),
      signal,
    });
    if (!res.ok) throw new Error(await refusal(res));
    const answer = (await res.json()) as RouteAnswer;
    const found = answer.geocodingResults;
    const lost = stops.map((_, i) => unplaced(
      i === 0 ? found?.origin
        : i === stops.length - 1 ? found?.destination
          : found?.intermediates?.find((g) => (g.intermediateWaypointRequestIndex ?? 0) === i - 1)));

    const legs = answer.routes?.[0]?.legs;
    if (legs) {
      if (legs.length !== stops.length - 1) throw new Error('Google left a drive out of its answer');
      return legs.map((leg, i) => {
        if (lost[i] || lost[i + 1]) return null;
        const seconds = Number(/^(\d+(?:\.\d+)?)s$/.exec(leg.duration ?? '')?.[1] ?? NaN);
        if (Number.isNaN(seconds)) throw new Error('Google left a duration out of its answer');
        // A distance of 0 is left out of the answer, as Google leaves out any 0.
        return { seconds, metres: leg.distanceMeters ?? 0 };
      });
    }
    // One address it cannot find and it answers no drives at all, so the rest
    // are asked about without it. With none lost, there is no road.
    if (again || !lost.some(Boolean)) return stops.slice(1).map(() => null);
    return along(stops.map((s, i) => (lost[i] ? '' : s)), (run) => ask(run, signal, true));
  };

  return (stops, signal) => along(stops, (run) => ask(run, signal));
}

/** Ask about each unbroken run of stops, no longer than a request takes; a
 *  blank stop breaks the run. */
async function along(stops: string[], ask: (run: string[]) => Promise<(Leg | null)[]>): Promise<(Leg | null)[]> {
  const drives = new Array<Leg | null>(Math.max(stops.length - 1, 0)).fill(null);
  const runs: { at: number; run: string[] }[] = [];
  for (let from = 0; from < stops.length - 1;) {
    if (stops[from].trim() === '') { from += 1; continue; }
    let to = from;
    while (to + 1 < stops.length && stops[to + 1].trim() !== '' && to + 1 - from < STOPS_PER_REQUEST) to += 1;
    if (to > from) runs.push({ at: from, run: stops.slice(from, to + 1) });
    from = Math.max(to, from + 1); // the next run starts where this one ended
  }
  await Promise.all(runs.map(async ({ at, run }) => { (await ask(run)).forEach((d, i) => { drives[at + i] = d; }); }));
  return drives;
}

/** Why Google refused, for the server's log: its own codes only, as its
 *  message may repeat an address. */
async function refusal(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { status?: string; details?: { reason?: string }[] } } | { error?: { status?: string; details?: { reason?: string }[] } }[];
    const error = (Array.isArray(body) ? body[0] : body)?.error;
    const reason = error?.details?.find((d) => d.reason)?.reason;
    return `Google answered ${res.status}${error?.status ? ` ${error.status}` : ''}${reason ? ` (${reason})` : ''}`;
  } catch {
    return `Google answered ${res.status}`;
  }
}
