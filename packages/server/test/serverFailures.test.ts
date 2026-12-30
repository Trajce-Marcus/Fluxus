// What a caller is told when the database, or the server itself, fails
// (src/db/errors.ts): never a statement, its parameters, or a driver's text.

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { createApp } from '../src/app';
import { createDb, type Db } from '../src/db/client';
import { SERVER_FAILURE, safeFailure, withSafeFailures } from '../src/db/errors';
import { classifyOutcome } from '../src/perf';
import { createOperation, ensureSolution, putModel } from '../src/host';
import { appRouter } from '../src/router';
import { records } from '../src/db/schema';
import type { ActivityRawDef, SolutionModel } from '@fluxus/engine';

const SOL = 'test/failures';
const act = (id: string, record_map: ActivityRawDef['record_map'], before_hook: string | null = null): ActivityRawDef => ({
  id, name: id, description: '', record_map, attributes: [{ attribute_ref: 'note' }], before_hook, after_hook: null,
});
const activities = [act('act_create', 'CREATE'), act('act_read', 'UPDATE', `let r = records.notes.where(note = attributes.note)\nif r.count > 0 { fail('found') }`)];
const model: SolutionModel = {
  access: { roles: [] },
  attributes: [{ key: 'note', label: 'Note', description: '', type: 'text' }],
  recordTypes: [{ id: 'rt_notes', name: 'Notes', description: '', workflow_ref: 'wf_notes', custom_fields: [{ key: 'note', type: 'text' }] }],
  activities,
  workflows: [{ id: 'wf_notes', name: 'Notes', description: '', activities: activities.map((a) => ({ activity_ref: a.id })) }],
};

// Postgres holds no NUL character: a value carrying one fails its statement.
const NUL = 'secret-value\u0000';
const LEAK = /Failed query|params:|secret-value|select |insert |update "|invalid byte|unicode/i;

let db: Db;
let logged: string[];

beforeAll(async () => {
  db = await createDb();
  await ensureSolution(db, SOL, 'Failures');
  await putModel(db, SOL, model);
  await createOperation(db, { id: SOL, solutionId: SOL, name: 'Failures', timeZone: 'Australia/Melbourne' });
  await db.insert(records).values({ operationId: SOL, id: 'N1', typeRef: 'rt_notes', customFields: {}, activityHistory: [] });
});
beforeEach(() => {
  logged = [];
  vi.spyOn(console, 'error').mockImplementation((...args) => { logged.push(args.join(' ')); });
});
afterEach(() => { vi.restoreAllMocks(); });

const told = async (call: Promise<unknown>): Promise<string> => call.then(() => { throw new Error('did not fail'); }, (e: Error) => e.message);

describe('a failed statement', () => {
  it('of a router, answered over HTTP to a caller with no sign-in: one plain sentence, and nothing else of it', async () => {
    const res = await createApp({ db }).request('/trpc/publicAccess.open?input=' + encodeURIComponent(JSON.stringify({ appId: NUL })));
    const body = await res.text();
    expect(res.status).toBe(500);
    expect(body).toContain(SERVER_FAILURE);
    expect(body).not.toMatch(LEAK);
    // The server's log says what happened, without the values.
    expect(logged.join('\n')).toMatch(/\[server failure\].*in: select/s);
    expect(logged.join('\n')).not.toContain('secret-value');
  });

  it("in an activity, or read by its hook: the activity's message quotes no statement", async () => {
    const run = (activityId: string, recordId?: string) =>
      told(appRouter.createCaller({ db }).activities.run({ operationId: SOL, activityId, typeId: 'rt_notes', recordId, attributes: { note: NUL } }));
    for (const message of [await run('act_create'), await run('act_read', 'N1')]) {
      expect(message).toContain(SERVER_FAILURE);
      expect(message).not.toMatch(LEAK);
    }
    const [row] = await db.select().from(records).where(eq(records.id, 'N1'));
    expect(row.activityHistory).toEqual([]);
  });

  it('a duplicate says so', async () => {
    expect(await told(createOperation(db, { id: SOL, solutionId: SOL, name: 'Again', timeZone: 'Australia/Melbourne' }).catch((err) => { throw safeFailure(err); }))).toBe('That already exists');
  });

  it('is not in the performance log either', async () => {
    const err = await db.execute(sql`SELECT ${'secret-value'} FROM no_such_table`).then(() => null, (e: unknown) => e);
    expect(classifyOutcome(err)).toEqual({ outcome: 'error', message: SERVER_FAILURE });
    expect(logged).toHaveLength(1);
    // Asked about again on its way out, it is not logged twice.
    safeFailure(err);
    expect(logged).toHaveLength(1);
  });
});

describe('safeFailure', () => {
  it('leaves a message written for the caller alone', () => {
    const err = new Error('Note is required');
    expect(safeFailure(err)).toBe(err);
  });

  it('says so when the database stopped one of two that each waited for the other', () => {
    const deadlock = Object.assign(new Error('deadlock detected'), { code: '40P01' });
    expect(safeFailure(deadlock)).toMatchObject({ message: 'Someone else was changing this at the same moment. Please try again.', conflict: true });
  });

  it("covers the services' own queries", async () => {
    const [module] = withSafeFailures([{
      name: 'm',
      functions: { q: { kind: 'effect', params: [], fn: () => db.execute(sql`SELECT 1 FROM no_such_table`) } },
    } as never]);
    expect(await told((module.functions.q.fn as () => Promise<unknown>)())).toBe(SERVER_FAILURE);
  });
});
