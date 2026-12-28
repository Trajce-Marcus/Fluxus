// A visitor's form on a public app (docs/PUBLIC_ACCESS.md §8): the code comes
// first, and files wait for it. The capture form asks this host — present only
// when the client is a visitor's — to send the code, confirm it, and upload
// the files picked before the session.
//
// Files wait without the widgets knowing: the upload service answers a
// placeholder at once (id and storage key `pending:<uuid>`) and keeps the file;
// its preview is a local object URL. At submit, in the session,
// `uploadPending` uploads each for real and swaps the placeholder for the
// stored descriptor. Always at submit, so a file is uploaded in the session
// that sends it — never in one an earlier enquiry left behind.

import type { Descriptor, FluxusClient, UploadService } from '@fluxus/client';

export interface PublicAccessHost {
  /** Whether the tab holds a session this form can use — a right code within
   *  the last 2 hours. One whose create has saved is about that record: it
   *  serves no other create, so the next enquiry asks for a new code. */
  hasSession(forCreate: boolean): boolean;
  /** A create has saved in this session. */
  recordMade(): void;
  /** The Turnstile site key; null when none is configured. */
  captchaSiteKey: string | null;
  /** Email a code for this form: its create activity and its values without
   *  the files not yet uploaded, with the waived ones' reasons. Answers the id the code is confirmed with. */
  sendCode(activityId: string, values: Record<string, unknown>, waived: Record<string, string>, captchaToken: string): Promise<string>;
  /** Confirm the code; a right one starts the session. */
  confirmCode(publicAccessId: string, code: string): Promise<void>;
  /** The server said the session has ended: drop it, so the next submit asks
   *  for a new code. */
  endSession(): void;
  /** The values with every waiting file uploaded and its stored descriptor in
   *  its place. In the session only. When one fails, those already uploaded
   *  are remembered: trying again uploads only the rest. */
  uploadPending(values: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** The values without the files still waiting — what `sendCode` carries. */
  withoutPending(values: Record<string, unknown>): Record<string, unknown>;
}

const PENDING = 'pending:';
const isPending = (v: unknown): v is Descriptor =>
  typeof v === 'object' && v !== null && typeof (v as { id?: unknown }).id === 'string' && (v as { id: string }).id.startsWith(PENDING);

/** What the server says when a visitor's session is gone (server
 *  `SESSION_ENDED`), or has made its record in another copy of the tab: either
 *  way the form needs a new code. */
export const isSessionEnded = (err: unknown): boolean =>
  /session has (ended|made its record)/i.test(err instanceof Error ? err.message : String(err));

export function createPublicAccess(client: FluxusClient, captchaSiteKey: string | null): { uploads: UploadService; host: PublicAccessHost } {
  const waiting = new Map<string, { attributeKey: string; file: File; url: string; stored?: { token: string | null; descriptor: Descriptor } }>();

  const uploads: UploadService = {
    async upload(attributeKey, file, onProgress) {
      const id = `${PENDING}${globalThis.crypto.randomUUID()}`;
      const url = URL.createObjectURL(file);
      waiting.set(id, { attributeKey, file, url });
      onProgress?.(1);
      const isImage = file.type.startsWith('image/');
      return {
        id, storage_key: id, name: file.name, mime: file.type, size: file.size, hash: '',
        ...(isImage ? { thumb_key: id, width: 0, height: 0 } : {}),
      } as Descriptor;
    },
    async resolveUrl(storageKey) {
      const held = waiting.get(storageKey);
      return held ? held.url : client.uploads.resolveUrl(storageKey);
    },
  };

  const mapValues = async (values: Record<string, unknown>, fn: (d: Descriptor) => Promise<Descriptor | null>) => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(values)) {
      if (Array.isArray(value)) {
        const items: unknown[] = [];
        for (const item of value) {
          if (!isPending(item)) { items.push(item); continue; }
          const next = await fn(item);
          if (next) items.push(next);
        }
        out[key] = items;
      } else if (isPending(value)) {
        const next = await fn(value);
        if (next) out[key] = next;
      } else {
        out[key] = value;
      }
    }
    return out;
  };

  const host: PublicAccessHost = {
    hasSession: (forCreate) => client.accessToken !== null && !(forCreate && client.sessionHasRecord),
    recordMade: () => client.markSessionRecord(),
    captchaSiteKey,
    async sendCode(activityId, values, waived, captchaToken) {
      const { publicAccessId } = await client.sendCode({ activityId, attributes: values, waived, captchaToken });
      return publicAccessId;
    },
    confirmCode: (publicAccessId, code) => client.confirmCode(publicAccessId, code),
    endSession: () => client.setAccessToken(null),
    async uploadPending(values) {
      const done: string[] = [];
      const out = await mapValues(values, async (d) => {
        const held = waiting.get(d.id);
        if (!held) throw new Error(`'${d.name}' is no longer here — pick it again`);
        // One uploaded in an earlier session may be another email's: again.
        if (!held.stored || held.stored.token !== client.accessToken) {
          held.stored = { token: client.accessToken, descriptor: await client.uploads.upload(held.attributeKey, held.file) };
        }
        done.push(d.id);
        return held.stored.descriptor;
      });
      // Let go only once all are up: until then the form still shows the
      // placeholders, and a failure sends them here again.
      for (const id of done) {
        const held = waiting.get(id);
        if (held) URL.revokeObjectURL(held.url);
        waiting.delete(id);
      }
      return out;
    },
    withoutPending: (values) => {
      const out: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(values)) {
        if (Array.isArray(value)) out[key] = value.filter((item) => !isPending(item));
        else if (!isPending(value)) out[key] = value;
      }
      return out;
    },
  };
  return { uploads, host };
}
