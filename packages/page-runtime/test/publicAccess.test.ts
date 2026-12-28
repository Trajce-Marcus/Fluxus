// A visitor's form (PUBLIC_ACCESS §8.1, §8.4): files picked before the session
// wait in the browser — the upload service answers a placeholder and keeps
// the file — and upload for real once the code has started the session.

import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Descriptor, FluxusClient } from '@fluxus/client';
import { createPublicAccess, isSessionEnded } from '../src/capture/publicAccess';

beforeAll(() => {
  globalThis.URL.createObjectURL = () => 'blob:local';
  globalThis.URL.revokeObjectURL = () => {};
});

const ann = { access_email: 'ann@b.c' };

function fakeClient() {
  let token: string | null = null;
  let email = '';
  const upload = vi.fn(async (_key: string, file: File): Promise<Descriptor> => ({ id: `real-${file.name}`, storage_key: `k/${file.name}`, name: file.name, mime: file.type, size: file.size, hash: 'h' }));
  const client = {
    sessionHasRecord: false,
    get accessToken() { return token; },
    setSession: (s: { token: string } | null) => { token = s?.token ?? null; },
    sessionServesCreate(e: string) { return token !== null && !this.sessionHasRecord && e === email; },
    uploads: { upload, resolveUrl: async (key: string) => `https://get/${key}` },
    sendCode: vi.fn(async () => ({ publicAccessId: 'row-1' })),
    confirmCode: vi.fn(async (_id: string, _code: string, e: string) => { token = 'session'; email = e; }),
  } as unknown as FluxusClient;
  return { client, upload };
}

describe('deferred uploads', () => {
  it('before the session a picked file is a placeholder, previewed locally, left out of sendCode', async () => {
    const { client, upload } = fakeClient();
    const { uploads, host } = createPublicAccess(client, null);
    const file = new File(['x'], 'roof.pdf', { type: 'application/pdf' });
    const d = await uploads.upload('photo', file);
    expect(upload).not.toHaveBeenCalled();
    expect(d.id).toMatch(/^pending:/);
    await expect(uploads.resolveUrl(d.storage_key)).resolves.toBe('blob:local');
    expect(host.withoutPending({ note: 'hi', photo: d, many: [d, { id: 'stored' }] })).toEqual({ note: 'hi', many: [{ id: 'stored' }] });
  });

  it('after the code they upload for real, and the placeholder is replaced', async () => {
    const { client, upload } = fakeClient();
    const { uploads, host } = createPublicAccess(client, 'site-key');
    const d = await uploads.upload('photo', new File(['x'], 'roof.pdf', { type: 'application/pdf' }));
    expect(host.hasSession(true, ann)).toBe(false);
    await host.confirmCode('row-1', '123456', ann);
    expect(host.hasSession(true, ann)).toBe(true);
    const values = await host.uploadPending({ note: 'hi', photo: d });
    expect(upload).toHaveBeenCalledWith('photo', expect.any(File));
    expect(values).toMatchObject({ note: 'hi', photo: { id: 'real-roof.pdf' } });
    // In the session too, a pick waits for the submit.
    expect((await uploads.upload('photo', new File(['y'], 'more.pdf'))).id).toMatch(/^pending:/);
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('when one fails, trying again uploads only the rest', async () => {
    const { client, upload } = fakeClient();
    const { uploads, host } = createPublicAccess(client, null);
    const a = await uploads.upload('photo', new File(['a'], 'a.pdf'));
    const b = await uploads.upload('photo', new File(['b'], 'b.pdf'));
    await host.confirmCode('row-1', '123456', ann);
    const ok = upload.getMockImplementation()!;
    upload.mockImplementation(async (key, file) => { if (file.name === 'b.pdf') throw new Error('network'); return ok(key, file); });
    await expect(host.uploadPending({ many: [a, b] })).rejects.toThrow('network');
    upload.mockImplementation(ok);
    await expect(host.uploadPending({ many: [a, b] })).resolves.toMatchObject({ many: [{ id: 'real-a.pdf' }, { id: 'real-b.pdf' }] });
    expect(upload.mock.calls.map(([, f]) => f.name)).toEqual(['a.pdf', 'b.pdf', 'b.pdf']);
  });

  it('a session is for the email its code went to: another on the form asks for a new code', async () => {
    const { client } = fakeClient();
    const { host } = createPublicAccess(client, null);
    await host.confirmCode('row-1', '123456', ann);
    expect(host.hasSession(true, ann)).toBe(true);
    expect(host.hasSession(true, { access_email: 'bob@b.c' })).toBe(false);
  });

  it('once a create has saved, the next create needs a new code; other activities do not', async () => {
    const { client } = fakeClient();
    const { host } = createPublicAccess(client, null);
    await host.confirmCode('row-1', '123456', ann);
    client.sessionHasRecord = true;
    expect(host.hasSession(true, ann)).toBe(false);
    expect(host.hasSession(false, ann)).toBe(true);
  });

  it('knows the server saying the session has ended', () => {
    expect(isSessionEnded(new Error('Your session has ended — confirm your email again'))).toBe(true);
    expect(isSessionEnded(new Error('This session has made its record already — a new one needs a new code'))).toBe(true);
    expect(isSessionEnded(new Error('Note is required'))).toBe(false);
  });
});
