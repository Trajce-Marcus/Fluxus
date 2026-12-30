// services.travel — which addresses are near another by car (BOOKING §8.3).
// Server hosts only: a form's own expressions run in the browser, which has no
// such service, so a form asks through a GET.
//
// `services.travel.within(address, addresses, minutes)`: those of the
// addresses within so many minutes' drive of the first, without traffic. One
// that is blank or cannot be found is left out. Null when the first cannot be
// found, and the script says what that means. It never guesses: when the
// provider cannot answer in time, the script fails.

import type { ServiceModuleDef } from '@fluxus/dsl';
import type { Drive, DriveTimes } from './googleRoutes';

export interface TravelServiceDeps {
  /** The provider; null when none is set up. */
  driveTimes: DriveTimes | null;
}

const LABEL = 'services.travel.within';
/** Short: Submit asks while it holds the record. */
const TIMEOUT_MS = 5_000;
const NOT_AVAILABLE = 'Travel times are not available just now. Please try again later.';

export function buildTravelModule(deps: TravelServiceDeps): ServiceModuleDef {
  // Asked once in a request, however often its scripts ask. Nothing is kept
  // beyond it: the module is made for each request.
  const known = new Map<string, Drive>();
  const pair = (from: string, to: string) => JSON.stringify([from, to]);

  async function drives(from: string, to: string[], signal: AbortSignal): Promise<Drive[]> {
    const asked = to.filter((address) => !known.has(pair(from, address)));
    if (asked.length > 0) {
      if (!deps.driveTimes) {
        console.error('[travel] not set up: FLUXUS_GOOGLE_ROUTES_API_KEY is not set');
        throw new Error(NOT_AVAILABLE);
      }
      try {
        const answers = await deps.driveTimes(from, asked, signal);
        asked.forEach((address, i) => known.set(pair(from, address), answers[i]));
      } catch (err) {
        console.error(`[travel] ${signal.aborted ? `no answer in ${TIMEOUT_MS / 1000} seconds` : err instanceof Error ? err.message : String(err)}`);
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
    },
  };
}
