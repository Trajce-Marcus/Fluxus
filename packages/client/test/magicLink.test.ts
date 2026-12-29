// A page opened from a magic link (PUBLIC_ACCESS §9.2): every call goes in the
// link's session; a new enquiry made there borrows a session of its own and
// gives the link's back; the host is told when the link's session has ended.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FluxusClient } from '../src/index';

const opened = {
  operationId: 'op', orgId: 'org', solutionId: 'sol', orgName: 'Org', solutionName: 'Sol', operationName: 'Op',
  app: { id: 'app-1', label: 'Enquire', pageId: 'p', definition: '{}' },
  page: { path: 'p', def: {} },
  model: {
    attributes: [], recordTypes: [], workflows: [],
    activities: [{ id: 'act_create', name: 'Create', record_map: 'CREATE', attributes: [] }, { id: 'act_note', name: 'Note', record_map: 'UPDATE', attributes: [] }],
  },
};

/** What each call answers, by procedure; and the session token each was sent with. */
let answers: Record<string, () => unknown>;
let calls: { path: string; token: string | null }[];
const ended = () => { throw { message: 'Your session has ended — confirm your email again', code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: 401 } }; };

beforeEach(() => {
  calls = [];
  answers = {
    'publicAccess.sendCode': () => ({ publicAccessId: 'row-1' }),
    'publicAccess.openPage': () => ({ accessToken: 'link-session', recordId: 'R1', opened }),
    'activities.run': () => ({ status: 'done', recordId: 'R2' }),
    'page.activities': () => [[]],
  };
  vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
    const paths = new URL(String(url)).pathname.split('/trpc/')[1].split(',');
    const token = new Headers(init?.headers).get('x-fluxus-access');
    const body = paths.map((path) => {
      calls.push({ path, token });
      try { return { result: { data: answers[path]() } }; } catch (error) { return { error }; }
    });
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => vi.unstubAllGlobals());

const url = 'http://server.test/trpc';
const open = () => FluxusClient.openMagicLink({ url, key: 'k', publicAccessId: 'row-1', code: '123456' });

describe('a magic link', () => {
  it('opens its app about its record, in its session', async () => {
    await expect(FluxusClient.sendMagicLinkCode({ url, key: 'k', captchaToken: 'ok' })).resolves.toEqual({ publicAccessId: 'row-1' });
    const { client, recordId, accessToken } = await open();
    expect({ recordId, accessToken, app: client.appId, visitor: client.visitor }).toEqual({ recordId: 'R1', accessToken: 'link-session', app: 'app-1', visitor: true });
    await client.pageActivities([{ recordId: 'R1' }]);
    expect(calls.at(-1)).toEqual({ path: 'page.activities', token: 'link-session' });
    // Its session has its record: a create needs a new code.
    expect(client.sessionHasRecord).toBe(true);
  });

  it("answers null for a code when the link's record is gone", async () => {
    answers['publicAccess.sendCode'] = () => { throw { message: 'This is no longer available', code: -32004, data: { code: 'NOT_FOUND', httpStatus: 404 } }; };
    await expect(FluxusClient.sendMagicLinkCode({ url, key: 'k', captchaToken: 'ok' })).resolves.toBeNull();
  });

  it("a new enquiry there runs in its own session, then the page is back in the link's", async () => {
    const { client } = await open();
    client.setSession({ token: 'own-session', email: 'a@b.c' });
    expect(client.sessionServesCreate('a@b.c')).toBe(true);
    await client.runActivity({ activityId: 'act_create', typeId: 'rt' });
    expect(calls.at(-1)).toEqual({ path: 'activities.run', token: 'own-session' });
    expect(client.accessToken).toBe('link-session');
    expect(client.sessionHasRecord).toBe(true);
    // Dropping the enquiry's session also goes back to it.
    client.setSession({ token: 'own-session', email: 'a@b.c' });
    client.setSession(null);
    expect(client.accessToken).toBe('link-session');
  });

  it("tells the host when the link's session has ended, and by which kind of call — not a new enquiry's", async () => {
    const { client } = await open();
    const told: string[] = [];
    client.onLinkSessionEnded = (call) => told.push(call);
    answers['page.activities'] = ended;
    answers['activities.run'] = ended;
    await expect(client.pageActivities([{ recordId: 'R1' }])).rejects.toThrow(/session has ended/);
    await expect(client.runActivity({ activityId: 'act_note', typeId: 'rt', recordId: 'R1' })).rejects.toThrow(/session has ended/);
    expect(told).toEqual(['query', 'mutation']);
    client.setSession({ token: 'own-session', email: 'a@b.c' });
    await expect(client.runActivity({ activityId: 'act_create', typeId: 'rt' })).rejects.toThrow(/session has ended/);
    expect(told).toHaveLength(2);
  });
});

describe('a form with no magic link', () => {
  it('a create that saved is noted, and its session no longer kept for the tab', async () => {
    answers['publicAccess.open'] = () => opened;
    const client = (await FluxusClient.openPublic({ url, appId: 'app-1' }))!;
    const kept: unknown[] = [];
    client.onSession = (session) => kept.push(session);
    await client.confirmCode('row-1', '123456', ' Ann@B.c');
    // The session is for the email its code went to, and no other.
    expect(client.sessionServesCreate('ann@b.c')).toBe(true);
    expect(client.sessionServesCreate('bob@b.c')).toBe(false);
    await client.runActivity({ activityId: 'act_create', typeId: 'rt' });
    expect(client.sessionHasRecord).toBe(true);
    expect(client.sessionServesCreate('ann@b.c')).toBe(false);
    expect(client.accessToken).toBe('link-session');
    expect(kept).toEqual([{ token: 'link-session', email: 'ann@b.c' }, null]);
    // One kept for the tab knows its email after a reload.
    const again = (await FluxusClient.openPublic({ url, appId: 'app-1', session: { token: 't', email: 'ann@b.c' } }))!;
    expect([again.accessToken, again.sessionServesCreate('ann@b.c'), again.sessionServesCreate('bob@b.c')]).toEqual(['t', true, false]);
  });
});

describe('an activity that makes its visitor a user (CODE_SIGN_IN §5)', () => {
  it('tells the host their email, and reads nothing more', async () => {
    const { client } = await open();
    const told: string[] = [];
    client.onBecameUser = (email) => told.push(email);
    answers['activities.run'] = () => ({ status: 'done', recordId: 'R1', becameUser: 'ann@example.com' });
    calls = [];
    await expect(client.runActivity({ activityId: 'act_note', recordId: 'R1' })).resolves.toMatchObject({ becameUser: 'ann@example.com' });
    expect(told).toEqual(['ann@example.com']);
    expect(calls.map((c) => c.path)).toEqual(['activities.run']);
  });
});
