// Ask Google for real (SCHEDULING §8.1), to see what it answers for an address
// it cannot find, which its documentation does not say. Costs a few of the
// 10,000 free results a month. Reads FLUXUS_GOOGLE_ROUTES_API_KEY.
//
//   npx tsx --env-file=.env scripts/try-travel.ts
//
// Public places only: never a customer's address.

import { googleDriveTimes, googleRouteDrives, type Drive } from '../src/services/googleRoutes';

const FROM = 'Flinders Street Station, Melbourne VIC';
const PLACES = ['Melbourne Zoo, Parkville VIC', 'Geelong Station, Geelong VIC', 'Hobart TAS', '99999 Zzyzx Nowhere Road, Qqqq VIC'];

const raw: typeof fetch = async (url, init) => {
  const res = await fetch(url, init);
  console.log(`  answered ${res.status}: ${await res.clone().text()}`);
  return res;
};
const ask = googleDriveTimes(process.env, raw);
if (!ask) throw new Error('Set FLUXUS_GOOGLE_ROUTES_API_KEY');
const said = (d: Drive) => (typeof d === 'number' ? `${Math.round(d / 60)} minutes` : d);

for (const [what, from, to] of [
  ['places it can find', FROM, PLACES.slice(0, 3)],
  ['one it cannot, among others', FROM, [PLACES[0], PLACES[3]]],
  ['only one it cannot', FROM, [PLACES[3]]],
  ['from one it cannot', PLACES[3], [PLACES[0]]],
  ['one it cannot, to itself', PLACES[3], [PLACES[3]]],
] as const) {
  console.log(`${what}:`);
  try {
    const answers = await ask(from, [...to], AbortSignal.timeout(10_000));
    to.forEach((address, i) => console.log(`  ${address}: ${said(answers[i])}`));
  } catch (err) {
    console.log(`  failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// The drives of a day (docs/CALENDAR.md §5): Compute Routes, one request each,
// and two or three when an address cannot be found.
const drives = googleRouteDrives(process.env)!;
for (const [what, stops] of [
  ['a day it can find', [FROM, PLACES[0], PLACES[1], FROM]],
  ['one it cannot, among others', [FROM, PLACES[0], PLACES[3], PLACES[1], FROM]],
  ['no home', ['', PLACES[0], PLACES[1], '']],
  ['no road', [FROM, 'Lord Howe Island NSW', FROM]],
] as const) {
  try {
    const answers = await drives([...stops], AbortSignal.timeout(10_000));
    console.log(`${what}: ${answers.map((s) => (s === null ? 'none' : `${Math.round(s.seconds / 60)} minutes ${Math.round(s.metres / 1000)} km`)).join(', ')}`);
  } catch (err) {
    console.log(`${what}: failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}
