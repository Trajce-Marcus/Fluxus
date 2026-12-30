// A page and its forms read dates in the operation's time zone, never the
// browser's (OPERATION_TIME_ZONE §2.2): the same answer the server gives.

import { describe, expect, it, vi } from 'vitest';
import { MemoryAdapter, coerceCaptured, type AttributeDef, type ClientSolutionModel } from '@fluxus/engine';
import type { FluxusClient } from '@fluxus/client';
import { createPageRuntime } from '../src/runtime';
import type { PageContext, PageServiceHandlers } from '../src/pageHost';

const CONFIG: ClientSolutionModel = { attributes: [], activities: [], recordTypes: [], workflows: [] };
const CTX: PageContext = { app: { pageId: 'p', label: 'P', definition: {} }, page: {} };
const MIDNIGHT_IN_MELBOURNE = "date('2026-12-30T13:00:00Z')";

const open = (timeZone: string, query = vi.fn(async () => ({ data: null, warnings: [] }))) =>
  createPageRuntime({
    client: { adapter: new MemoryAdapter(CONFIG), model: CONFIG, timeZone, query, pages: new Map(), visitor: false, uploads: {} } as unknown as FluxusClient,
  });

describe("a page reads dates in the operation's zone", () => {
  it('in its expressions', async () => {
    const source = `date('2026-12-31') = ${MIDNIGHT_IN_MELBOURNE}`;
    expect(await open('Australia/Melbourne').evaluateExpression(source, CTX)).toBe(true);
    expect(await open('Australia/Perth').evaluateExpression(source, CTX)).toBe(false);
  });

  it('in what it asks a GET, and what a component is given', async () => {
    const query = vi.fn(async () => ({ data: null, warnings: [] }));
    const runtime = open('Australia/Melbourne', query);
    await runtime.evaluateExpression(`invoke('act_get_jobs', { from: ${MIDNIGHT_IN_MELBOURNE} })`, CTX);
    expect(query).toHaveBeenCalledWith(expect.objectContaining({ attributes: { from: '2026-12-31' } }));
    expect(await runtime.evaluateExpression(`{ from: ${MIDNIGHT_IN_MELBOURNE} }`, CTX)).toEqual({ from: '2026-12-31' });
  });

  it('in its callbacks', () => {
    const setContext = vi.fn();
    open('Australia/Melbourne').runCallback(
      `services.page.setContext('due', date('2026-12-31') = ${MIDNIGHT_IN_MELBOURNE})`, {}, CTX, { setContext } as unknown as PageServiceHandlers,
    );
    expect(setContext).toHaveBeenCalledWith('due', true);
  });

  it('in a form: a date typed in is midnight there, for a condition and a validation rule', () => {
    const { captureHost } = open('Australia/Melbourne');
    const attributes = coerceCaptured([{ key: 'due', type: 'date', label: 'Due' }] as AttributeDef[], { due: '2026-12-31' }, captureHost.timeZone);
    expect(captureHost.evaluate(`attributes.due = ${MIDNIGHT_IN_MELBOURNE} and value = date('2026-12-31')`, {
      attributes, anchorRecord: null, activity: { id: 'a', name: 'A' }, extras: { value: attributes.due },
    })).toBe(true);
  });
});
