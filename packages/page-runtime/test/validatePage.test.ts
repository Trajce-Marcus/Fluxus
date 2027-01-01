// Save-time checks on a page that names a GET activity for a dynamic prop
// (DATA_THROUGH_ACTIVITIES step 2). The reference check is the one part of
// validation that knows which surface a source came from — an `invoke` is the
// point of a dynamic prop and impossible in a callback — so it is worth its
// own tests.
//
// The host is a stub: `validatePage` asks it a handful of questions and this
// file answers them, which keeps these tests about the checks and not about the
// model behind them. Step 3 added one more question — what record type is this
// page about, and how does one come into being — so the stub answers that too.

import { describe, expect, it } from 'vitest';
import { validatePage, type PageValidationHost } from '../src/validatePage';
import type { PageDef } from '../src/pageDef';

const ACTIVITIES: Record<string, { record_map?: string }> = {
  act_get_work_orders: { record_map: 'GET' },
  act_dispatch_work_orders: { record_map: 'UPDATE' },
  act_fill_calendar: {},
  act_count_slots: { record_map: 'GET' },
};
/** The app's own: on its page's list, in no record type's workflow. */
const OWN = new Set(['act_fill_calendar', 'act_count_slots']);

type StubType = { workflow: { activities: { record_map?: string; attributes: { key: string; required?: boolean }[] }[] } };

const RECORD_TYPES: Record<string, StubType> = {
  rt_dispatch_boards: {
    workflow: { activities: [{ record_map: 'CREATE', attributes: [] }] },
  },
  // A type whose create asks for something: nobody is there to answer when a
  // page opens its own record.
  rt_projects: {
    workflow: { activities: [{ record_map: 'CREATE', attributes: [{ key: 'name', required: true }] }] },
  },
  // A type raised only by other workflows — no way in from a page.
  rt_notifications: {
    workflow: { activities: [{ record_map: 'UPDATE', attributes: [] }] },
  },
};

const HOST: PageValidationHost = {
  validateExpression: () => [],
  // Stands in for the real records-banned pass: the parser answers this in
  // production, so the stub answers the same question the cheap way.
  validateExpressionWithoutRecords: (source) =>
    /(^|[^\w.])records\./.test(source)
      ? [{ severity: 'error' as const, message: "'records' is not available here", line: 1, col: 1 }]
      : [],
  validateCallback: () => [],
  validateServerExpression: () => [],
  hasActivity: (id) => id in ACTIVITIES,
  findActivity: (id) => (ACTIVITIES[id] ? { activity: ACTIVITIES[id], typeDef: OWN.has(id) ? null : { id: 'rt_work_orders' } } : null),
  findRecordType: (id) => RECORD_TYPES[id] ?? null,
};

const BOARD: PageDef['record'] = { type: 'rt_dispatch_boards' };

// Both of WorkOrderList's callbacks are wired unless a test says otherwise:
// an unwired one is a finding of its own now (its control shows and reports an
// error when used), and every test below is about something else.
const WIRED = {
  onDispatch: "services.activities.run('act_dispatch_work_orders', callbackData.value)",
  onReschedule: "services.activities.run('act_dispatch_work_orders', callbackData.value)",
};

const page = (dynamicProps: Record<string, string>, callbacks: Record<string, string> = WIRED): PageDef => ({
  record: BOARD,
  slotConfigs: {
    main: { componentName: 'WorkOrderList', staticConfig: {}, dynamicProps, callbacks },
  },
});

const messages = (def: PageDef) => validatePage(HOST, def).map((f) => f.diagnostic.message);

describe('validatePage — a prop naming its producer', () => {
  it('accepts a dynamic prop that names a GET activity', () => {
    expect(messages(page({ workOrders: "invoke('act_get_work_orders', { status: 'Raised' })" }))).toEqual([]);
  });

  it('rejects an activity that does not exist', () => {
    expect(messages(page({ workOrders: "invoke('act_get_nothing', { status: 'Raised' })" })))
      .toEqual(["Unknown activity 'act_get_nothing'"]);
  });

  it('rejects an activity that is not a GET — only a GET can answer', () => {
    expect(messages(page({ workOrders: "invoke('act_dispatch_work_orders')" })))
      .toEqual(["'act_dispatch_work_orders' is not a GET activity — only a GET can answer invoke()"]);
  });

  it('warns about a callback nobody wired — its control is shown either way', () => {
    const def = page({ workOrders: "invoke('act_get_work_orders', { status: 'Raised' })" }, {
      onDispatch: "services.activities.run('act_dispatch_work_orders', callbackData.value)",
    });
    expect(messages(def)).toEqual([
      "'onReschedule' is not wired — its control is shown and reports an error when used",
    ]);
  });

  it('warns when a prop reads records directly — the Runtime app holds none', () => {
    expect(messages(page({ workOrders: 'records.work_orders' })))
      .toEqual(['This reads records directly, so it shows nothing in the Runtime app — name a GET activity instead']);
  });

  it('says nothing about a prop that names a GET, however it filters', () => {
    expect(messages(page({ workOrders: "invoke('act_get_work_orders', { status: context.page.status })" })))
      .toEqual([]);
  });

  it('finds an invoke nested inside a larger expression', () => {
    expect(messages(page({ workOrders: "invoke('act_get_nothing').first" })))
      .toEqual(["Unknown activity 'act_get_nothing'"]);
  });

  it('leaves a non-literal activity id to runtime', () => {
    expect(messages(page({ workOrders: 'invoke(context.page.which)' }))).toEqual([]);
  });

  it('rejects invoke in a callback, where the host has no door to the model', () => {
    const findings = messages(page({}, { onDispatch: "invoke('act_get_work_orders')" }));
    expect(findings).toContain('invoke() is not available in a callback — name the GET from a dynamic prop instead');
  });

  it('still resolves activity ids passed to services.activities.run', () => {
    expect(messages(page({}, { onDispatch: "services.activities.run('act_gone', callbackData.value)" })))
      .toContain("Unknown activity 'act_gone'");
  });
});

// The other half of step 3: a page that acts needs a record to act about, and
// a type the model does not have is worth catching where it can still be fixed.
describe('validatePage — the record a page is about', () => {
  const reads = { workOrders: "invoke('act_get_work_orders', { status: 'Raised' })" };
  const about = (record: PageDef['record']): PageDef => ({ ...page(reads), record });

  it('accepts a page about a record type the model has', () => {
    expect(messages(about(BOARD))).toEqual([]);
    expect(messages(about({ type: 'rt_projects' }))).toEqual([]);
  });

  it('rejects a record type the model does not have', () => {
    expect(messages(about({ type: 'rt_gone' })))
      .toEqual(["'rt_gone' is not a record type in this model"]);
  });

  it('warns that a page reading without a record leaves no trace', () => {
    const def: PageDef = { ...page(reads) };
    delete def.record;
    expect(messages(def)).toEqual(['This page names a GET but is about no record, so its reads are not logged']);
  });

  it('says nothing about a pure view that reads nothing', () => {
    expect(messages({ slotConfigs: {} })).toEqual([]);
  });
});

describe('what a page starts as it opens', () => {
  const said = (openingActivityId: string) => validatePage(HOST, { openingActivityId }).map((f) => f.diagnostic.message).join(' ');

  it("is one of the app's own activities that is not a GET", () => {
    expect(said('act_fill_calendar')).toBe('');
    expect(said('act_ghost')).toMatch(/not an activity in this model/);
    expect(said('act_dispatch_work_orders')).toMatch(/activity of rt_work_orders/);
    expect(said('act_count_slots')).toMatch(/is a GET/);
  });
});

describe('validatePage — a property the server works out (docs/ACTIVITY_HISTORY.md §2)', () => {
  const history = (slot: Partial<import('../src/pageDef').SlotConfig>): PageDef => ({
    record: BOARD,
    slotConfigs: { main: { componentName: 'ActivityHistory', staticConfig: {}, dynamicProps: { record: 'context.record.id' }, callbacks: {}, ...slot } },
  });
  const found = (def: PageDef) => validatePage(HOST, def).map((f) => [f.diagnostic.severity, f.diagnostic.message]);

  it('is accepted under its own key, reading records directly included', () => {
    expect(found(history({ serverProps: { activities: "iif(records.jobs.count > 1, ['act_dispatch_work_orders'], [])" } }))).toEqual([]);
  });

  it('only warns about an activity the model does not have', () => {
    expect(found(history({ serverProps: { activities: "['act_gone']" } }))).toEqual([['warning', "'act_gone' is not an activity in this model"]]);
  });

  it('is an error under another key, and another property is one under this', () => {
    expect(found(history({ dynamicProps: { record: 'context.record.id', activities: '[]' } })).map(([, m]) => m)).toContain("'activities' is server-data, not dynamic-data");
    expect(found(history({ serverProps: { activities: '[]', record: "'x'" } }))).toEqual([['error', "'record' is dynamic-data, not server-data"]]);
  });

  it('left unset is a warning', () => {
    expect(found(history({}))).toEqual([['warning', "required prop 'activities' has no expression"]]);
  });
});
