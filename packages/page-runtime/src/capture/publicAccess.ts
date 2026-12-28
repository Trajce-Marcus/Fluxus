// A visitor's form on a public app (docs/PUBLIC_ACCESS.md §8): the code comes
// first, and files wait for it. The capture form asks this host — present only
// when the client is a visitor's — to send the code, confirm it, and upload
// the files picked before the session.
//
// Files wait without the widgets knowing: before the session, the upload
// service answers a placeholder at once (id and storage key `pending:<uuid>`)
// and keeps the file; its preview is a local object URL. After the code,
// `uploadPending` uploads each for real and swaps the placeholder for the
// stored descriptor.

import type { Descriptor, FluxusClient, UploadService } from '@fluxus/client';

export interface PublicAccessHost {
  /** Whether the tab holds a session — a right code within the last 2 hours. */
  hasSession(): boolean;
  /** The Turnstile site key; null when none is configured. */
  captchaSiteKey: string | null;
  /** Email a code for this form: its create activity and its values without
   *  the files not yet uploaded. Answers the id the code is confirmed with. */
  sendCode(activityId: string, values: Record<string, unknown>, captchaToken: string): Promise<string>;
  /** Confirm the code; a right one starts the session. */
  confirmCode(publicAccessId: string, code: string): Promise<void>;
  /** The server said the session has ended: drop it, so the next submit asks
   *  for a new code. */
  endSession(): void;
  /** The values with every waiting file uploaded and its stored descriptor in
   *  its place. In the session only. */
  uploadPending(values: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** The values without the files still waiting — what `sendCode` carries. */
  withoutPending(values: Record<string, unknown>): Record<string, unknown>;
}

const PENDING = 'pending:';
const isPending = (v: unknown): v is Descriptor =>
  typeof v === 'object' && v !== null && typeof (v as { id?: unknown }).id === 'string' && (v as { id: string }).id.startsWith(PENDING);

/** What the server says when a visitor's session is gone (server `SESSION_ENDED`). */
export const isSessionEnded = (err: unknown): boolean =>
  /session has ended/i.test(err instanceof Error ? err.message : String(err));

export function createPublicAccess(client: FluxusClient, captchaSiteKey: string | null): { uploads: UploadService; host: PublicAccessHost } {
  const waiting = new Map<string, { attributeKey: string; file: File; url: string }>();

  const uploads: UploadService = {
    async upload(attributeKey, file, onProgress) {
      if (client.accessToken) return client.uploads.upload(attributeKey, file, onProgress);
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
    hasSession: () => client.accessToken !== null,
    captchaSiteKey,
    async sendCode(activityId, values, captchaToken) {
      const { publicAccessId } = await client.sendCode({ activityId, attributes: values, captchaToken });
      return publicAccessId;
    },
    confirmCode: (publicAccessId, code) => client.confirmCode(publicAccessId, code),
    endSession: () => client.setAccessToken(null),
    uploadPending: (values) => mapValues(values, async (d) => {
      const held = waiting.get(d.id);
      if (!held) throw new Error(`'${d.name}' is no longer here — pick it again`);
      const stored = await client.uploads.upload(held.attributeKey, held.file);
      URL.revokeObjectURL(held.url);
      waiting.delete(d.id);
      return stored;
    }),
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
