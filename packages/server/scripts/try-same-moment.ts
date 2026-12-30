// Two people at the same moment (solutions/inspections/docs/BOOKING.md §8.4),
// tried on a real Postgres: the tests' in-memory database has one connection,
// so there two activities never overlap.
//
//   DATABASE_URL=… npx tsx scripts/try-same-moment.ts [--without]
//
// The database must be an EMPTY one made for this. `--without` turns the
// holding of records off, to show that the cases do go wrong then.

import { sql } from 'drizzle-orm';
import type { ActivityRawDef, SolutionModel } from '@fluxus/engine';
import { closeDb, createDb } from '../src/db/client';
import { DatabaseStore } from '../src/databaseStore';
import { ensureOperation, ensureSolution, putModel } from '../src/host';
import { appRouter } from '../src/router';

if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to an empty database made for this');
const without = process.argv.includes('--without');
const ROUNDS = 40;
const OP = 'try/same-moment';

if (without) {
  DatabaseStore.prototype.lockRecord = function (this: DatabaseStore, id: string) { return this.getRecord(id); };
  const query = DatabaseStore.prototype.queryRecords;
  DatabaseStore.prototype.queryRecords = function (this: DatabaseStore, q) { return query.call(this, { ...q, lock: false }); };
}

const text = (...keys: string[]) => keys.map((key) => ({ key, type: 'text' as const, label: key }));
const act = (id: string, after_hook: string, attributes: string[] = [], show_condition?: string): ActivityRawDef =>
  ({ id, name: id, description: '', record_map: 'UPDATE', attributes: attributes.map((attribute_ref) => ({ attribute_ref })), before_hook: null, after_hook, ...(show_condition ? { show_condition } : {}) }) as ActivityRawDef;
const TAKE = `
records.slots.where(job = context.record.id).update({ job: null })
let taken = records.slots.where(id = attributes.wanted and job is null and closed is null).update({ job: context.record.id })
if taken = 0 { fail('That time has just gone.') }
context.record.update({ status: 'Scheduled' })`;
const TOP_UP = `
for each who in records.inspectors.where(open_until is null) {
  let claimed = records.inspectors.where(id = who.id and open_until is null).update({ open_until: 'made' })
  if claimed > 0 {
    for each n in ['1', '2', '3'] { records.slots.create({ inspector: who.id, day: n }) }
  }
}`;
const activities = [
  act('act_book', TAKE, ['wanted'], "context.record.status = 'Accepted'"),
  act('act_change', TAKE, ['wanted'], "context.record.status = 'Scheduled'"),
  act('act_top_up', TOP_UP),
  act('act_accept', "context.record.update({ status: 'Accepted' })\nrecords.jobs.create({ quote: context.record.id })", [], "context.record.status = 'Quoted'"),
  act('act_days_off', "records.slots.where(inspector = context.record.id).update({ closed: 'Leave' })"),
  // Holds one row, stops at another somebody else holds, then wants a third.
  act('act_three', "records.slots.where(id = attributes.wanted).update({ day: 'x' })\nrecords.slots.where(id = attributes.second).update({ day: 'x' })\nrecords.slots.where(id = attributes.third).update({ day: 'x' })", ['wanted', 'second', 'third']),
];
// What a page starts as it opens: one of the app's own, on the page's list.
const { record_map: _none, ...opening } = act('act_open', TOP_UP, [], 'records.inspectors.where(open_until is null).count > 0');
const type = (name: string, fields: string[]) => ({ id: `rt_${name}`, name, description: '', workflow_ref: `wf_${name}`, custom_fields: text(...fields) });
const workflow = (name: string, ids: string[]) => ({ id: `wf_${name}`, name, description: '', activities: ids.map((activity_ref) => ({ activity_ref })) });
const model = {
  attributes: text('wanted', 'second', 'third').map((a) => ({ ...a, description: '' })),
  recordTypes: [type('slots', ['inspector', 'job', 'closed', 'day']), type('jobs', ['status', 'quote']), type('inspectors', ['open_until'])],
  activities,
  workflows: [
    workflow('slots', []),
    workflow('jobs', activities.map((a) => a.id).filter((id) => id !== 'act_days_off')),
    workflow('inspectors', ['act_days_off']),
  ],
} as unknown as SolutionModel;

const db = await createDb();
const found = await db.execute(sql`SELECT count(*)::int AS n FROM records`);
const others = await db.execute(sql`SELECT count(*)::int AS n FROM operations WHERE id <> ${OP}`);
if (Number(others.rows[0].n) > 0 || (Number(found.rows[0].n) > 0 && !process.argv.includes('--again'))) throw new Error('This database is not empty — make one for this');
await ensureSolution(db, 'try/same-moment', 'Same moment');
await ensureOperation(db, OP, 'try/same-moment', 'Same moment');
await putModel(db, 'try/same-moment', { ...model, workflows: [...model.workflows, workflow('app_calendar', [])] });

const caller = appRouter.createCaller({ db });
const SOL = 'try/same-moment';
await caller.pages.put({ solutionId: SOL, path: 'pages/calendar', def: { workflowId: 'wf_app_calendar' } });
await caller.pages.publish({ solutionId: SOL, path: 'pages/calendar', readme: 'x' });
await putModel(db, SOL, { ...model, activities: [...activities, opening], workflows: [...model.workflows, workflow('app_calendar', ['act_open'])] });
const { id: appId } = await caller.apps.put({ operationId: OP, pageId: 'pages/calendar', label: 'Calendar', roleIds: [], definition: '{}' });
const run = async (activityId: string, recordId: string, attributes: Record<string, unknown> = {}): Promise<string> => {
  try {
    await caller.activities.run({ operationId: OP, activityId, recordId, attributes, acknowledgedWarnings: true });
    return 'done';
  } catch (err) {
    return (err as Error).message;
  }
};
let seq = 0;
const put = async (typeRef: string, fields: Record<string, unknown>): Promise<string> => {
  const id = `r${String(++seq).padStart(6, '0')}-${process.pid}`;
  await db.execute(sql`INSERT INTO records (operation_id, id, type_ref, custom_fields, activity_history, updated_at) VALUES (${OP}, ${id}, ${typeRef}, ${JSON.stringify(fields)}::jsonb, '[]'::jsonb, now())`);
  return id;
};
const rows = async (typeRef: string, key: string, value: string): Promise<Record<string, unknown>[]> =>
  (await db.execute(sql`SELECT id, custom_fields AS f, jsonb_array_length(activity_history) AS entries FROM records WHERE operation_id = ${OP} AND type_ref = ${typeRef} AND ${key === 'id' ? sql`id` : sql`custom_fields->>${key}::text`} = ${value}`)).rows as Record<string, unknown>[];
const f = (row: Record<string, unknown>) => row.f as Record<string, unknown>;

const answers = new Map<string, number>();
const note = (...said: string[]) => { for (const s of said) answers.set(s, (answers.get(s) ?? 0) + 1); };
/** Run a case `ROUNDS` times, four at once, and say how often it went wrong. */
async function tried(name: string, round: () => Promise<string | null>): Promise<boolean> {
  answers.clear();
  const wrong: string[] = [];
  for (let i = 0; i < ROUNDS; i += 4) {
    for (const said of await Promise.all([round(), round(), round(), round()])) if (said) wrong.push(said);
  }
  console.log(`${wrong.length === 0 ? 'ok   ' : 'WRONG'} ${name}: ${ROUNDS} rounds, ${wrong.length} wrong${wrong[0] ? ` — ${wrong[0]}` : ''}`);
  for (const [said, n] of answers) console.log(`        ${n} × ${said}`);
  return wrong.length === 0;
}

const results: boolean[] = [];

results.push(await tried('two customers on one slot', async () => {
  const slot = await put('rt_slots', { day: '1' });
  const jobs = await Promise.all([put('rt_jobs', { status: 'Accepted' }), put('rt_jobs', { status: 'Accepted' })]);
  const said = await Promise.all(jobs.map((job) => run('act_book', job, { wanted: slot })));
  note(...said);
  const holder = f((await rows('rt_slots', 'id', slot))[0]).job;
  const states = await Promise.all(jobs.map(async (job) => f((await rows('rt_jobs', 'id', job))[0]).status));
  const booked = jobs.filter((_, i) => states[i] === 'Scheduled');
  return said.filter((s) => s === 'done').length === 1 && booked.length === 1 && booked[0] === holder ? null : `${booked.length} jobs think they have it`;
}));

results.push(await tried("a day's first two visitors", async () => {
  const who = await put('rt_inspectors', {});
  const jobs = await Promise.all([put('rt_jobs', {}), put('rt_jobs', {})]);
  note(...await Promise.all(jobs.map((job) => run('act_top_up', job))));
  const made = (await rows('rt_slots', 'inspector', who)).length;
  return made === 3 ? null : `${made} slots made, not 3`;
}));

// One round at a time: every round shares the one app.
answers.clear();
const wrongOpenings: string[] = [];
for (let i = 0; i < ROUNDS; i++) {
  const who = await put('rt_inspectors', {});
  const open = () => caller.activities.run({ operationId: OP, appId, activityId: 'act_open', opening: true }).then((r) => r.status, (e: Error) => e.message);
  note(...await Promise.all([open(), open(), open()]));
  const made = (await rows('rt_slots', 'inspector', who)).length;
  if (made !== 3) wrongOpenings.push(`${made} slots made, not 3`);
}
const started = answers.get('done') ?? 0;
const entries = Number((await db.execute(sql`SELECT count(*)::int AS n FROM records r, jsonb_array_elements(r.activity_history) e WHERE r.id = ${appId} AND e->>'activityId' = 'act_open'`)).rows[0].n);
const opened = wrongOpenings.length === 0 && started === ROUNDS && entries === ROUNDS && started + (answers.get('not-started') ?? 0) === ROUNDS * 3;
console.log(`${opened ? 'ok   ' : 'WRONG'} three people opening one page: ${ROUNDS} rounds, started ${started} times, ${entries} entries${wrongOpenings[0] ? ` — ${wrongOpenings[0]}` : ''}`);
for (const [said, n] of answers) console.log(`        ${n} × ${said}`);
results.push(opened);

results.push(await tried('Accept Quote pressed twice', async () => {
  const quote = await put('rt_jobs', { status: 'Quoted' });
  const said = await Promise.all([run('act_accept', quote), run('act_accept', quote)]);
  note(...said);
  const made = (await rows('rt_jobs', 'quote', quote)).length;
  const entries = Number((await rows('rt_jobs', 'id', quote))[0].entries);
  return made === 1 && entries === 1 ? null : `${made} jobs made, ${entries} entries`;
}));

results.push(await tried('Change Booking against Add Days Off', async () => {
  const who = await put('rt_inspectors', { open_until: 'made' });
  const job = await put('rt_jobs', { status: 'Scheduled' });
  // The new slot sorts before the old one, so each can wait for the other.
  const wanted = await put('rt_slots', { inspector: who, day: '1' });
  await put('rt_slots', { inspector: who, day: '2', job });
  const said = await Promise.all([run('act_change', job, { wanted }), run('act_days_off', who)]);
  note(...said.map((s, i) => `${['Change Booking', 'Add Days Off'][i]}: ${s}`));
  const slots = (await rows('rt_slots', 'inspector', who)).map(f);
  const held = slots.filter((s) => s.job === job).length;
  if (held !== 1) return `the job has ${held} slots`;
  if (said[1] === 'done' && slots.some((s) => s.closed !== 'Leave')) return 'a slot stayed open on a day off';
  return null;
}));

// Made to happen: each holds one row, both stop at a third held here, and then
// each wants the other's.
answers.clear();
const [a, b, gate] = await Promise.all([put('rt_slots', {}), put('rt_slots', {}), put('rt_slots', {})]);
const [x, y] = await Promise.all([put('rt_jobs', {}), put('rt_jobs', {})]);
const gate2 = await put('rt_slots', {});
let both!: Promise<string[]>;
await db.transaction(async (tx) => {
  await tx.execute(sql`SELECT id FROM records WHERE id IN (${gate}, ${gate2}) FOR UPDATE`);
  both = Promise.all([run('act_three', x, { wanted: a, second: gate, third: b }), run('act_three', y, { wanted: b, second: gate2, third: a })]);
  await new Promise((resolve) => setTimeout(resolve, 1500));
});
const said = (await both).sort();
const saved = (await Promise.all([a, b, gate, gate2].map(async (id) => f((await rows('rt_slots', 'id', id))[0]).day))).filter((d) => d === 'x').length;
const right = said.includes('done') && said.includes('Someone else was changing this at the same moment. Please try again.') && saved === 3;
console.log(`${right ? 'ok   ' : 'WRONG'} each waiting for the other: ${said.join(' | ')}; ${saved} of 4 rows changed, 3 expected`);
results.push(right);

await closeDb(db);
process.exitCode = results.every(Boolean) ? 0 : 1;
