// Record queries run in the database (SERVER_DATA_LOADING §5, §7 step 3):
// what a query means against PGlite (§5.3), that memory agrees on ordinary
// cases (§5.4), that a hook's writes are seen by its later queries, that
// `model.*` still answers from the model, the row quota (§5.5), and the
// run-time refusal (ruling 14). Records are written straight into the table so
// the stored values are exactly the ones under test — blanks, numbers kept as
// text, dates with and without offsets, booleans both ways.

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq, sql, TransactionRollbackError, type SQL } from 'drizzle-orm';
import { evaluateExpression, evaluateExpressionAsync, executeScriptAsync, type DslRecord } from '@fluxus/dsl';
import { buildEvalHost, buildTimeModule, createEngine, MemoryAdapter, type RecordInstance, type SolutionModel } from '@fluxus/engine';
import { createDb, type Db } from '../src/db/client';
import { DatabaseStore, ensureOperation, ensureSolution, loadOperationHost, putModel } from '../src/host';
import { appRouter } from '../src/router';
import { records } from '../src/db/schema';
import { recordQuerySql } from '../src/recordQuery';

const SOL = 'test/record-query';
const OP = 'test/record-query';

const field = (key: string, type: string, extra: Record<string, unknown> = {}) => ({ key, type, label: key, default: '', ...extra });
const act = (id: string, record_map: string | null, attributes: string[], after?: string) => ({
  id, name: id, description: '', record_map, before_hook: null, after_hook: after ?? null,
  attributes: attributes.map((a) => ({ attribute_ref: a })),
});

const config = {
  attributes: [{ key: 'name', type: 'text', label: 'name', description: '' }],
  recordTypes: [
    { id: 'rt_jobs', name: 'Jobs', description: '', workflow_ref: 'wf_jobs',
      custom_fields: [
        field('name', 'text'), field('code', 'text'), field('qty', 'int'), field('price', 'decimal'),
        field('due', 'date'), field('starts', 'datetime'), field('at', 'time'), field('active', 'bool'),
        field('photo', 'photo'), field('spot', 'geopoint'),
        field('grp', 'fk_ref', { fk_record_type: 'rt_groups', fk_display_field: 'region' }),
      ] },
    { id: 'rt_groups', name: 'Groups', description: '', workflow_ref: 'wf_groups',
      custom_fields: [field('region', 'text'), field('since', 'date')] },
    { id: 'rt_items', name: 'Items', description: '', workflow_ref: 'wf_items',
      custom_fields: [field('label', 'text'), field('job', 'fk_ref', { fk_record_type: 'rt_jobs', fk_display_field: 'name' })] },
  ],
  activities: [
      // A hook that writes, then reads its writes back through every form of query.
      act('act_touch_jobs', null, [], `
        let g = records.groups.where(region = 'north').first
        records.jobs.create({ name: 'zz fresh', qty: 3, grp: g.id })
        records.jobs.where(name = 'Alpha').first.update({ qty: 99 })
        records.jobs.where(name = 'gone').first.delete()
        warn('direct:' + records.jobs.where(name = 'zz fresh').count)
        warn('through:' + records.jobs.where(grp.region = 'north' and name = 'zz fresh').count)
        warn('top:' + records.jobs.orderby(qty desc).top(1).first.name)
        warn('first:' + records.jobs.where(qty = 99).first.name)
        warn('gone:' + records.jobs.where(name = 'gone').count)`),
  ],
  workflows: [
    { id: 'wf_jobs', name: 'Jobs', description: '', activities: [{ activity_ref: 'act_touch_jobs' }] },
    { id: 'wf_groups', name: 'Groups', description: '', activities: [] },
    { id: 'wf_items', name: 'Items', description: '', activities: [] },
  ],
} as unknown as SolutionModel;

/** The table under test. Ids sort in the order written, so "by id" is readable. */
const ROWS: [string, string, Record<string, unknown>][] = [
  ['g1', 'rt_groups', { region: 'north', since: '2020-01-01' }],
  ['g2', 'rt_groups', { region: 'South', since: '' }],
  ['g3', 'rt_groups', { region: 'west', since: '2020-12-31T24:00:00' }],
  ['j01', 'rt_jobs', { name: 'Alpha', code: 'A', qty: 10, price: 1.5, due: '2026-09-01', starts: '2026-09-01T10:00:00+10:00', at: '08:30', active: 'true', photo: '', spot: '', grp: 'g1' }],
  ['j02', 'rt_jobs', { name: 'alpha', code: 'b', qty: '7', price: '2.25', due: '2020-01-01', starts: '2026-09-01T00:30:00', at: '09:15', active: true, photo: { storage_key: 'k', name: 'p.jpg' }, spot: { lat: 1, lng: 2 }, grp: 'g2' }],
  ['j03', 'rt_jobs', { name: 'BETA', code: 'c', qty: '', price: '', due: '', starts: '2026-09-01', at: '', active: 'false', photo: '', spot: '', grp: '' }],
  ['j04', 'rt_jobs', { name: '', code: 'd', qty: 'abc', price: 3, due: 'bad', starts: 'nope', at: '17:00', active: '', photo: '', spot: '', grp: 'g1' }],
  ['j05', 'rt_jobs', { name: 'line\nbreak', code: 'e', qty: 0, price: -2, due: '2026-02-30', starts: '', at: '', active: false, photo: '', spot: '', grp: 'missing' }],
  ['j06', 'rt_jobs', { name: 'back\\slash', code: 'f', qty: 5, price: 0.5, due: '2026-12-31', starts: '2026-12-31T23:59:00Z', at: '23:59', active: 'TRUE', photo: '', spot: '', grp: 'g2' }],
  // Declares every field but holds only a name — the rest are missing keys, not blanks.
  ['j07', 'rt_jobs', { name: 'sparse' }],
  ['j08', 'rt_jobs', { name: 'gone', code: 'g', qty: 1 }],
  ['i1', 'rt_items', { label: 'x', job: 'j01' }],
  ['i2', 'rt_items', { label: 'x', job: 'j06' }],
  ['i3', 'rt_items', { label: 'y', job: 'j02' }],
];

let db: Db;
const caller = () => appRouter.createCaller({ db });

async function seed(): Promise<void> {
  await db.delete(records).where(eq(records.operationId, OP));
  for (const [id, typeRef, customFields] of ROWS) {
    await db.insert(records).values({ operationId: OP, id, typeRef, customFields, activityHistory: [], updatedAt: new Date() });
  }
}

/** Ids a query answers, in order, from the database. */
async function inDb(expr: string): Promise<unknown> {
  const host = await loadOperationHost(db, OP);
  return shape(await host.engine.evaluateAsync(expr, {}));
}

/** The same query over the same table held in a MemoryAdapter — the browser's path. */
function inMemory(expr: string): unknown {
  const initialRecords = ROWS.map(([id, typeRef, customFields]): [string, RecordInstance] => [
    id,
    { id, typeRef, customFields: structuredClone(customFields), activityHistory: [] },
  ]);
  const adapter = new MemoryAdapter(config, { initialRecords });
  return shape(createEngine({ store: adapter, model: config }).evaluate(expr, {}));
}

function shape(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((r) => (r as DslRecord).id ?? r);
  if (value && typeof value === 'object' && 'id' in value) return (value as DslRecord).id;
  return value;
}

beforeAll(async () => {
  db = await createDb();
  await ensureSolution(db, SOL, 'Record query');
  await putModel(db, SOL, config);
  await ensureOperation(db, OP, SOL, 'Record query');
  await seed();
});

afterEach(() => vi.restoreAllMocks());

describe('what a query means (§5.3), against PGlite', () => {
  const cases: [string, unknown][] = [
    // blanks and values that do not fit the type read as null; a missing key too
    ["records.jobs.where(qty is null)", ['j03', 'j04', 'j07']],
    ["records.jobs.where(due is null)", ['j03', 'j04', 'j05', 'j07', 'j08']],
    ["records.jobs.where(name is null)", ['j04']],
    // text: case-insensitive
    ["records.jobs.where(name = 'ALPHA')", ['j01', 'j02']],
    ["records.jobs.where(code < 'c')", ['j01', 'j02']],
    // numbers as float8, numeric text included
    ["records.jobs.where(qty > 5)", ['j01', 'j02']],
    ["records.jobs.where(qty = '7')", ['j02']],
    ["records.jobs.where(price * 2 >= 3)", ['j01', 'j02', 'j04']],
    // date against date(), against text; a datetime with an offset, without one (UTC), date-only
    ["records.jobs.where(due < date('2026-09-02'))", ['j01', 'j02']],
    ["records.jobs.where(due = '2026-09-01')", ['j01']],
    ["records.jobs.where(starts = date('2026-09-01T00:00:00Z'))", ['j01', 'j03']],
    ["records.jobs.where(starts > '2026-09-01T00:15:00Z' and starts < '2026-09-02')", ['j02']],
    ["records.jobs.where(starts >= date('2026-12-31T23:59:00+00:00'))", ['j06']],
    // 24:00 is the next midnight, in the database and in memory alike
    ["records.groups.where(since = date('2021-01-01'))", ['g3']],
    // time as text
    ["records.jobs.where(at > '09:00')", ['j02', 'j04', 'j06']],
    // bool as text and as JSON
    ["records.jobs.where(active)", ['j01', 'j02', 'j06']],
    ["records.jobs.where(active = false)", ['j03', 'j05']],
    ["records.jobs.where(not active)", ['j03', 'j04', 'j05', 'j07', 'j08']],
    // the null rules
    ["records.jobs.where(name != 'alpha')", ['j03', 'j04', 'j05', 'j06', 'j07', 'j08']],
    ["records.jobs.where(name = null)", []],
    ["records.jobs.where(qty not in [10, 7])", ['j03', 'j04', 'j05', 'j06', 'j07', 'j08']],
    ["records.jobs.where(name not like 'a%')", ['j03', 'j04', 'j05', 'j06', 'j07', 'j08']],
    ["records.jobs.where(not (qty > 5))", ['j03', 'j04', 'j05', 'j06', 'j07', 'j08']],
    ["records.jobs.where(qty not between 1 and 6)", ['j01', 'j02', 'j03', 'j04', 'j05', 'j07']],
    // nulls last whichever the direction, ties by id
    ["records.jobs.orderby(qty)", ['j05', 'j08', 'j06', 'j02', 'j01', 'j03', 'j04', 'j07']],
    ["records.jobs.orderby(qty desc)", ['j01', 'j02', 'j06', 'j08', 'j05', 'j03', 'j04', 'j07']],
    ["records.jobs.orderby(active desc, name)", ['j01', 'j02', 'j06', 'j03', 'j05', 'j08', 'j07', 'j04']],
    // like: a line break, a backslash, no escape character
    ["records.jobs.where(name like 'line%break')", ['j05']],
    ["records.jobs.where(name like 'back\\%')", ['j06']],
    ["records.jobs.where(name like '_lpha')", ['j01', 'j02']],
    // references
    ["records.jobs.where(grp.region = 'NORTH')", ['j01', 'j04']],
    ["records.jobs.where(grp.since is null)", ['j02', 'j03', 'j05', 'j06', 'j07', 'j08']],
    ["records.jobs.where(grp.id = 'g2')", ['j02', 'j06']],
    ["records.items.where(job.grp.region = 'south').values(label)", ['x', 'y']],
    // in: a list, a subquery run once
    ["records.jobs.where(code in ['A', 'B'])", ['j01', 'j02']],
    ["records.jobs.where(id in records.items.where(label = 'x').values(job))", ['j01', 'j06']],
    ["records.jobs.where(name in [code, 'beta'])", ['j03']],
    // a record's id: alone, with other conditions, in a list, inside an or, left out, blank
    ["records.jobs.where(id = 'j02')", ['j02']],
    ["records.jobs.where('j02' = id and name = 'ALPHA')", ['j02']],
    ["records.jobs.where(id = 'j02' and name = 'beta')", []],
    ["records.jobs.where(id in ['j03', 'j01', 'nope'])", ['j01', 'j03']],
    ["records.jobs.where(id in [])", []],
    ["records.jobs.where(id = 'j02' or code = 'C')", ['j02', 'j03']],
    ["records.jobs.where(id != 'j02' and name = 'alpha')", ['j01']],
    ["records.jobs.where(id not in ['j02'] and name = 'alpha')", ['j01']],
    ["records.jobs.where(not (id = 'j02') and name = 'alpha')", ['j01']],
    ["records.jobs.where(id = null)", []],
    ["records.jobs.where(id = 'j02').count", 1],
    // between, iif, arithmetic, unary minus, the built-ins and date methods
    ["records.jobs.where(price between 1 and 2.25)", ['j01', 'j02']],
    ["records.jobs.where(iif(active, qty, 0) > 6)", ['j01', 'j02']],
    ["records.jobs.where(-price > 1)", ['j05']],
    ["records.jobs.where(qty % 4 = 2)", ['j01']],
    ["records.jobs.where(len(name) = 5)", ['j01', 'j02']],
    ["records.jobs.where(upper(code) = 'A' or lower(name) = 'beta')", ['j01', 'j03']],
    ["records.jobs.where(trim(code) = 'b')", ['j02']],
    ["records.jobs.where(abs(price) = 2)", ['j05']],
    ["records.jobs.where(round(price) = 2)", ['j01', 'j02']],
    ["records.jobs.where(exact(name, 'alpha'))", ['j02']],
    ["records.jobs.where(date(code) is null and code = 'a')", ['j01']],
    ["records.jobs.where(due.addDays(1) = date('2026-09-02'))", ['j01']],
    ["records.jobs.where(due.addMonths(1) = date('2020-02-01'))", ['j02']],
    ["records.jobs.where(due.addYears(-6) = date('2020-12-31'))", ['j06']],
    // top, .count, .first, chained wheres
    ["records.jobs.orderby(name).top(2)", ['j01', 'j02']],
    ["records.jobs.where(qty > 0).count", 4],
    ["records.jobs.where(qty > 0).orderby(qty).first", 'j08'],
    ["records.jobs.where(qty > 0).where(active).count", 3],
    // a reverse reference, and a chain continuing from it
    ["records.groups.where(region = 'north').first.jobs.where(qty > 5)", ['j01']],
  ];

  for (const [expr, expected] of cases) {
    it(expr, async () => {
      expect(await inDb(expr)).toEqual(expected);
    });
  }

  it('records.jobs.where(due < now()), on a day between the dates', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T00:00:00Z') });
    try {
      expect(await inDb('records.jobs.where(due < now())')).toEqual(['j01', 'j02']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a record lacking a declared key reads it as null, though an outer variable has that name (ruling 13)', async () => {
    const host = await loadOperationHost(db, OP);
    const result = await executeScriptAsync(
      `let qty = 999
       return records.jobs.where(qty is null).count`,
      buildEvalHost(host.store, host.model, {}),
    );
    expect(result.value).toBe(3);
  });

  it('division by zero is the DSL error', async () => {
    await expect(inDb('records.jobs.where(10 / qty > 1)')).rejects.toThrow(/Division by zero/);
  });

  it('text that does not convert to the field type is an error in the query', async () => {
    await expect(inDb("records.jobs.where(due < 'soon')")).rejects.toThrow(/Invalid date: 'soon'/);
    await expect(inDb("records.jobs.where(qty > 'many')")).rejects.toThrow(/'many' is not a number/);
  });
});

describe('memory agrees on ordinary cases (§5.4)', () => {
  const ordinary = [
    "records.jobs.where(qty is null)",
    "records.jobs.where(due is null)",
    "records.jobs.where(name = 'ALPHA')",
    "records.jobs.where(qty > 5)",
    "records.jobs.where(qty = '7')",
    "records.jobs.where(due < date('2026-09-02'))",
    "records.jobs.where(starts = date('2026-09-01T00:00:00Z'))",
    "records.jobs.where(at > '09:00')",
    "records.jobs.where(active)",
    "records.jobs.where(not active)",
    "records.jobs.where(name != 'alpha')",
    "records.jobs.where(name = null)",
    "records.jobs.where(qty not in [10, 7])",
    "records.jobs.where(name not like 'a%')",
    "records.jobs.orderby(qty)",
    "records.jobs.orderby(qty desc)",
    "records.jobs.orderby(active desc, name)",
    "records.jobs.where(name like 'line%break')",
    "records.jobs.where(grp.region = 'NORTH')",
    "records.items.where(job.grp.region = 'south').values(label)",
    "records.jobs.where(id in records.items.where(label = 'x').values(job))",
    "records.jobs.where(price between 1 and 2.25)",
    "records.jobs.where(iif(active, qty, 0) > 6)",
    "records.jobs.where(due.addDays(1) = date('2026-09-02'))",
    "records.groups.where(since = date('2021-01-01'))",
    "records.jobs.orderby(name).top(2)",
    "records.jobs.where(qty > 0).count",
    "records.jobs.where(qty > 0).orderby(qty).first",
    "records.groups.where(region = 'north').first.jobs.where(qty > 5)",
  ];
  for (const expr of ordinary) {
    it(expr, async () => {
      expect(inMemory(expr)).toEqual(await inDb(expr));
    });
  }
});

describe("dates in the operation's time zone (OPERATION_TIME_ZONE §2.3)", () => {
  const MELBOURNE = 'Australia/Melbourne';
  const inZone = async (expr: string, timeZone: string) => {
    const host = await loadOperationHost(db, OP);
    return shape(await evaluateExpressionAsync(expr, buildEvalHost(host.store, host.model, { timeZone })));
  };
  const inZoneMemory = (expr: string, timeZone: string) => {
    const initialRecords = ROWS.map(([id, typeRef, customFields]): [string, RecordInstance] => [
      id, { id, typeRef, customFields: structuredClone(customFields), activityHistory: [] },
    ]);
    return shape(evaluateExpression(expr, buildEvalHost(new MemoryAdapter(config, { initialRecords }), config, { timeZone })));
  };

  const cases: [string, unknown][] = [
    // a date is midnight there: 14:00 the day before, in UTC
    ["records.jobs.where(due = date('2026-08-31T14:00:00Z'))", ['j01']],
    ["records.jobs.where(due <= date('2026-08-31T13:59:59Z'))", ['j02']],
    ["records.jobs.where(due = '2026-09-01')", ['j01']],
    // no offset: on its clock. With one: where it always was
    ["records.jobs.where(starts = date('2026-08-31T14:30:00Z'))", ['j02']],
    ["records.jobs.where(starts = date('2026-09-01T00:00:00Z'))", ['j01']],
    ["records.groups.where(since = date('2021-01-01'))", ['g3']],
    // 1 September plus 40 days crosses the start of daylight saving
    ["records.jobs.where(due.addDays(40) = date('2026-10-11'))", ['j01']],
    ["records.jobs.where(due.addDays(40) = date('2026-10-10T13:00:00Z'))", ['j01']],
    ["records.jobs.where(due.addMonths(2) = date('2026-11-01'))", ['j01']],
    ["records.jobs.where(due.addYears(-6) = date('2020-12-31'))", ['j06']],
  ];
  for (const [expr, expected] of cases) {
    it(`${expr}, in the database and in memory`, async () => {
      expect(await inZone(expr, MELBOURNE)).toEqual(expected);
      expect(inZoneMemory(expr, MELBOURNE)).toEqual(expected);
    });
  }

  // Past the end of a month the days run over, as a script's do.
  it('months and years moved in a query land where a script puts them', async () => {
    const days = ['2026-01-31', '2024-02-29', '2026-08-31', '2026-12-31', '2026-10-03', '2026-04-30'];
    await db.delete(records).where(eq(records.operationId, OP));
    await db.insert(records).values(days.map((due) => ({ id: due, operationId: OP, typeRef: 'rt_jobs', customFields: { due }, activityHistory: [] })));
    try {
      for (const move of ['addMonths(1)', 'addMonths(-1)', 'addMonths(18)', 'addYears(1)', 'addYears(-1)']) {
        for (const day of days) {
          const moved = evaluateExpression(`date('${day}').${move}`, { timeZone: MELBOURNE }) as Date;
          expect([move, day, await inZone(`records.jobs.where(due.${move} = date('${moved.toISOString()}')).values(id)`, MELBOURNE)])
            .toEqual([move, day, expect.arrayContaining([day])]);
        }
      }
    } finally {
      await seed();
    }
  });

  // Every quarter hour around each kind of change, a skipped and a repeated
  // midnight included, and moved by a day.
  it('the database and the zone module agree on every clock time', async () => {
    const days: [string, string][] = [
      [MELBOURNE, '2026-10-04'], [MELBOURNE, '2026-04-05'], ['Australia/Perth', '2026-10-04'], ['Australia/Lord_Howe', '2026-10-04'],
      ['America/New_York', '2026-03-08'], ['America/New_York', '2026-11-01'], ['America/Santiago', '2026-09-06'], ['America/Havana', '2026-11-01'], ['UTC', '2026-01-01'],
    ];
    for (const [zone, day] of days) {
      const start = Date.parse(`${day}T00:00:00Z`) - 6 * 3_600_000;
      const texts = Array.from({ length: 72 }, (_, i) => new Date(start + i * 900_000).toISOString().slice(0, 19));
      const answer = await db.execute(sql`
        SELECT v AS clock, (v::timestamp AT TIME ZONE ${zone}::text) AS at,
               ((v::timestamp AT TIME ZONE ${zone}::text) AT TIME ZONE ${zone}::text + interval '1 day') AT TIME ZONE ${zone}::text AS next
        FROM jsonb_array_elements_text(${JSON.stringify(texts)}::jsonb) AS v`);
      for (const row of answer.rows as { clock: string; at: string; next: string }[]) {
        const host = { timeZone: zone };
        expect([zone, row.clock, evaluateExpression(`date('${row.clock}')`, host)]).toEqual([zone, row.clock, new Date(row.at)]);
        expect([zone, row.clock, evaluateExpression(`date('${row.clock}').addDays(1)`, host)]).toEqual([zone, row.clock, new Date(row.next)]);
      }
    }
  });
});

describe("a hook's writes are seen by its later queries", () => {
  it('directly, through a reference, with orderby … top, .count and .first; its delete hidden', async () => {
    await seed();
    const result = await caller().activities.run({ operationId: OP, activityId: 'act_touch_jobs', recordId: 'j01', attributes: {} });
    expect(result.warnings).toEqual(expect.arrayContaining(['direct:1', 'through:1', 'top:Alpha', 'first:Alpha', 'gone:0']));
    await seed();
  });
});

describe('model.* still answers from the model', () => {
  it('a model collection never reaches the database', async () => {
    const byQuery = vi.spyOn(DatabaseStore.prototype, 'queryRecords');
    const result = await caller().scripts.query({ operationId: OP, source: "model.record_types.where(query_name = 'jobs').count" });
    expect(result.error).toBeUndefined();
    expect(result.value).toBe(1);
    const fields = await caller().scripts.query({ operationId: OP, source: "model.fields.where(record_type_ref.query_name = 'jobs' and type = 'date').values(key)" });
    expect(fields.value).toEqual(['due']);
    expect(byQuery).not.toHaveBeenCalled();
  });
});

describe('the row quota (§5.5)', () => {
  it('fires without reading past maxRows + 1; .count over more rows than the quota works', async () => {
    const host = await loadOperationHost(db, OP);
    const answers: unknown[] = [];
    const real = DatabaseStore.prototype.queryRecords;
    vi.spyOn(DatabaseStore.prototype, 'queryRecords').mockImplementation(async function (this: DatabaseStore, query) {
      const answer = await real.call(this, query);
      answers.push(answer);
      return answer;
    });
    const evalHost = buildEvalHost(host.store, host.model, { quotas: { maxRows: 3 } });
    await expect(executeScriptAsync('return records.jobs.where(true)', evalHost)).rejects.toThrow(/row quota \(3\)/);
    expect((answers[0] as unknown[]).length).toBe(4);
    expect((await executeScriptAsync('return records.jobs.count', evalHost)).value).toBe(8);
    expect((await executeScriptAsync('return records.jobs.where(qty > 5)', evalHost)).value).toHaveLength(2);
  });
});

describe('a filter that cannot become SQL is refused when it runs (ruling 14)', () => {
  it('reaching the server through scripts.query', async () => {
    const result = await caller().scripts.query({ operationId: OP, source: "records.jobs.where(services.time.hoursBetween(at, '10:00') > 1)" });
    expect(result.error?.message).toMatch(/A query filter cannot pass a record field to services\.time\.hoursbetween/i);
    const photo = await caller().scripts.query({ operationId: OP, source: "records.jobs.where(photo = 'x')" });
    expect(photo.error?.message).toMatch(/only test a photo, file, geopoint or composite field with 'is null'/);
  });

  it('the same call with no field argument is worked out once and used as a value', async () => {
    const result = await caller().scripts.query({ operationId: OP, source: "records.jobs.where(qty < services.time.hoursBetween('08:00', '14:00')).count" });
    expect(result.error).toBeUndefined();
    expect(result.value).toBe(3);
  });

  it('a list held in a variable is filtered in memory, where nothing is refused (ruling 8)', async () => {
    const host = await loadOperationHost(db, OP);
    const result = await executeScriptAsync(
      `let jobs = records.jobs.where(qty > 0)
       return jobs.where(services.time.hoursBetween(at, '23:59') > 0).count`,
      buildEvalHost(host.store, host.model, {}, [buildTimeModule()]),
    );
    expect(result.value).toBe(3);
  });
});

describe('the stored rows are what the tests say', () => {
  it('seeded once, read back', async () => {
    const [row] = await db.select().from(records).where(and(eq(records.operationId, OP), eq(records.id, 'j02')));
    expect((row.customFields as Record<string, unknown>).qty).toBe('7');
  });
});

describe('finding a record by its id', () => {
  /**
   * The index condition Postgres would use. This table is too small to need an
   * index, so the other ways to read it are taken away for the question: a full
   * read, and the index by type, which fits it just as well.
   */
  async function indexUsed(expr: string): Promise<string> {
    const statements: SQL[] = [];
    const host = await loadOperationHost(db, OP);
    const query = host.store.queryRecords.bind(host.store);
    vi.spyOn(host.store, 'queryRecords').mockImplementation(async (q) => { statements.push(recordQuerySql(q, OP)); return query(q); });
    await host.engine.evaluateAsync(expr, {});
    let found = '';
    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL enable_seqscan = off`);
      await tx.execute(sql`DROP INDEX records_operation_type`);
      const plan = await tx.execute(sql`EXPLAIN (COSTS OFF) ${statements[statements.length - 1]}`);
      found = (plan.rows as Record<string, string>[]).map((row) => row['QUERY PLAN']).filter((line) => line.includes('Index Cond')).join('\n');
      tx.rollback();
    }).catch((err: unknown) => { if (!(err instanceof TransactionRollbackError)) throw err; });
    return found;
  }

  it.each([
    "records.jobs.where(id = 'j02')",
    "records.jobs.where(id = 'j02' and name = 'alpha').count",
    "records.jobs.where(id in ['j01', 'j02'])",
  ])('%s looks it up in the index', async (expr) => {
    expect(await indexUsed(expr)).toMatch(/\bid = /);
  });

  it('matches only the very same id', async () => {
    expect(await inDb("records.jobs.where(id = 'J02')")).toEqual([]);
  });
});
