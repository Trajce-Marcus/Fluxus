// The `ActivityHistory` component's parts that need no screen, and the check on
// an expression the server works out (docs/ACTIVITY_HISTORY.md §2, §3).

import { describe, expect, it } from 'vitest';
import type { ActivityHistoryLine, ClientSolutionModel } from '@fluxus/engine';
import { readHistoryPlace, readLine } from '../src/components/historyLines';
import { activityIdsIn, buildPageServices, pageServicesStub, validateServerExpression } from '../src/pageHost';

const line = (type: string | null, value: unknown): ActivityHistoryLine => ({ key: 'k', label: 'K', type, value });
const text = (type: string | null, value: unknown) => readLine(line(type, value)).text;

describe('a value, written for a person', () => {
  it('by the attribute\'s type, several each on its own', () => {
    expect(text('decimal', 2400)).toBe('2,400');
    expect(text('datetime', ['2026-03-04', '2026-03-05'])).toBe('4/3/26, 5/3/26');
    expect(text('time', '09:30:00')).toBe('09:30');
    expect(text('list', ['A', 'B'])).toBe('A, B');
    expect(text('text', '2026-03-04')).toBe('2026-03-04');
    expect(text('reference', ['Mary', 'Deleted record'])).toBe('Mary, Deleted record');
  });

  it('with no type, by what it looks like', () => {
    expect(text(null, '2026-03-04')).toBe('4/3/26');
    expect(text(null, true)).toBe('Yes');
    expect(text(null, 1200)).toBe('1,200');
  });

  it('a geopoint is its two numbers, with a type or without', () => {
    for (const type of ['geopoint', null]) expect(text(type, { lat: -37.81364, lng: 144.96306 })).toBe('-37.8136, 144.9631');
  });

  it('files apart from the one that is gone', () => {
    const file = { id: 'f', storage_key: 'k', name: 'a.pdf' };
    expect(readLine(line('file', ['File not found', file]))).toEqual({ files: [file], text: 'File not found' });
  });
});

describe('the place kept in the tab', () => {
  it('reads back what was kept, and anything else as nothing', () => {
    expect(readHistoryPlace('{"search":"roof","off":["act_a"]}')).toEqual({ search: 'roof', off: ['act_a'] });
    for (const bad of [null, '', 'x', 'null', '[]', '{"search":1,"off":[1]}']) expect(readHistoryPlace(bad)).toEqual({ search: '', off: [] });
  });
});

describe('an expression the server works out', () => {
  const model = {
    attributes: [], activities: [], workflows: [{ id: 'wf_jobs', name: 'Jobs', activities: [] }],
    recordTypes: [{ id: 'rt_jobs', name: 'Jobs', workflow_ref: 'wf_jobs', custom_fields: [{ key: 'stage', type: 'text' }] }],
  } as unknown as ClientSolutionModel;
  const errors = (source: string) => validateServerExpression(model, source).filter((d) => d.severity === 'error').map((d) => d.message);

  it('may read the user, the app, the record and the records', () => {
    for (const source of ["iif('role_admin' in context.user.roles, ['act_a'], [])", 'context.app.definition.shown', "iif(context.record.stage = 'open', ['act_a'], [])", "iif(records.jobs.where(stage = 'open').count > 0, ['act_a'], [])", "['services', 'invoke']"]) {
      expect(errors(source), source).toEqual([]);
    }
  });

  it('may not read the page, name a GET or use services, however written', () => {
    for (const source of ['context.page.shown', 'Context.Page.shown', "context['page']", "iif(true, [], invoke('act_get'))", 'services.time.now()']) {
      expect(errors(source), source).not.toEqual([]);
    }
  });

  it('says what does not parse, once', () => {
    expect(errors("['act_a'")).toHaveLength(1);
  });

  it('finds the activities it names', () => {
    expect(activityIdsIn("iif(context.record.stage = 'open', ['act_a'], ['act_b', 'x'])").map((a) => a.id)).toEqual(['act_a', 'act_b']);
  });
});

it('no script can ask for an activity history', () => {
  void pageServicesStub;
  const names = buildPageServices({} as never).flatMap((m) => Object.keys(m.functions));
  expect(names).not.toContain('activityHistory');
});
