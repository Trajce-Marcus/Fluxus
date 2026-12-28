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

function fakeClient() {
  let token: string | null = null;
  const upload = vi.fn(async (_key: string, file: File): Promise<Descriptor> => ({ id: `real-${file.name}`, storage_key: `k/${file.name}`, name: file.name, mime: file.type, size: file.size, hash: 'h' }));
  const client = {
    get accessToken() { return token; },
    setAccessToken: (t: string | null) => { token = t; },
    uploads: { upload, resolveUrl: async (key: string) => `https://get/${key}` },
    sendCode: vi.fn(async () => ({ publicAccessId: 'row-1' })),
    confirmCode: vi.fn(async () => { token = 'session'; }),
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
    expect(host.hasSession()).toBe(false);
    await host.confirmCode('row-1', '123456');
    expect(host.hasSession()).toBe(true);
    const values = await host.uploadPending({ note: 'hi', photo: d });
    expect(upload).toHaveBeenCalledWith('photo', expect.any(File));
    expect(values).toMatchObject({ note: 'hi', photo: { id: 'real-roof.pdf' } });
    // In the session a pick uploads at once.
    await uploads.upload('photo', new File(['y'], 'more.pdf'));
    expect(upload).toHaveBeenCalledTimes(2);
  });

  it('knows the server saying the session has ended', () => {
    expect(isSessionEnded(new Error('Your session has ended — confirm your email again'))).toBe(true);
    expect(isSessionEnded(new Error('Note is required'))).toBe(false);
  });
});
