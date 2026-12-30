// Driving times — Google's Routes API, Compute Route Matrix (SCHEDULING §8.1).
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
