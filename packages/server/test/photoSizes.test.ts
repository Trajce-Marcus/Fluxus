// Photo sizes made on request (PDF_SERVICE §4.1): against an in-memory store
// stub, as test/files.test.ts does — no R2. Images are made with sharp itself.

import { beforeEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import type { BlobStore } from '../src/services/blob';
import { MAX_PHOTO_PIXELS, SIZE_LINK_SECONDS, photoSizeLinks } from '../src/services/photoSizes';

/** An in-memory store: records reads, writes, signed lifetimes and how many calls overlap. */
function memoryStore(opts: { delayMs?: number } = {}) {
  const objects = new Map<string, { bytes: Uint8Array; size?: number }>();
  const log = { reads: [] as string[], writes: [] as string[], exists: [] as string[], lifetimes: [] as (number | undefined)[] };
  const overlap = { read: 0, readMax: 0, exists: 0, existsMax: 0 };
  const wait = () => new Promise((r) => setTimeout(r, opts.delayMs ?? 0));
  const blob: BlobStore = {
    configured: true,
    presignUpload: async (key) => `https://put.example/${key}`,
    presignGet: async (key, seconds) => {
      log.lifetimes.push(seconds);
      return `https://get.example/${key}`;
    },
    exists: async (key) => {
      log.exists.push(key);
      overlap.existsMax = Math.max(overlap.existsMax, ++overlap.exists);
      await wait();
      overlap.exists--;
      return objects.has(key);
    },
    read: async (key, maxBytes) => {
      log.reads.push(key);
      overlap.readMax = Math.max(overlap.readMax, ++overlap.read);
      await wait();
      overlap.read--;
      const o = objects.get(key);
      if (!o) return null;
      const size = o.size ?? o.bytes.length;
      return size > maxBytes ? { size } : { size, bytes: o.bytes };
    },
    write: async (key, bytes) => {
      log.writes.push(key);
      objects.set(key, { bytes });
    },
  };
  return { blob, objects, log, overlap };
}

const jpeg = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#3366aa' } }).jpeg().toBuffer();

const photo = (key: string) => ({ storage_key: key, thumb_key: `${key}-thumb`, name: `${key}.jpg` });

let store: ReturnType<typeof memoryStore>;
beforeEach(() => {
  store = memoryStore();
});

describe('photoSizeLinks — making sizes', () => {
  it('makes the missing sizes at sizes/<key>/w<width>.jpg and links each for 15 minutes', async () => {
    store.objects.set('2026/12/u1/a.jpg', { bytes: await jpeg(3000, 1500) });
    const links = await photoSizeLinks(store.blob, [
      { photo: photo('2026/12/u1/a.jpg'), width: 800 },
      { photo: photo('2026/12/u1/a.jpg'), width: 1200 },
    ]);
    expect(store.log.writes.sort()).toEqual(['sizes/2026/12/u1/a.jpg/w1200.jpg', 'sizes/2026/12/u1/a.jpg/w800.jpg']);
    expect(links.get('2026/12/u1/a.jpg')?.get(800)).toBe('https://get.example/sizes/2026/12/u1/a.jpg/w800.jpg');
    expect(links.get('2026/12/u1/a.jpg')?.get(1200)).toBe('https://get.example/sizes/2026/12/u1/a.jpg/w1200.jpg');
    expect(SIZE_LINK_SECONDS).toBe(15 * 60);
    expect(store.log.lifetimes).toEqual([SIZE_LINK_SECONDS, SIZE_LINK_SECONDS]);
  });

  it('320 is the thumbnail — linked, nothing made or checked', async () => {
    store.objects.set('k', { bytes: await jpeg(1000, 800) });
    const links = await photoSizeLinks(store.blob, [{ photo: photo('k'), width: 320 }]);
    expect(links.get('k')?.get(320)).toBe('https://get.example/k-thumb');
    expect(store.log.exists).toEqual([]);
    expect(store.log.reads).toEqual([]);
    expect(store.log.writes).toEqual([]);
  });

  it('reuses a size already stored — no download, no write', async () => {
    store.objects.set('k', { bytes: await jpeg(1000, 800) });
    await photoSizeLinks(store.blob, [{ photo: photo('k'), width: 800 }]);
    store.log.reads.length = 0;
    store.log.writes.length = 0;
    const links = await photoSizeLinks(store.blob, [{ photo: photo('k'), width: 800 }]);
    expect(links.get('k')?.get(800)).toBe('https://get.example/sizes/k/w800.jpg');
    expect(store.log.reads).toEqual([]);
    expect(store.log.writes).toEqual([]);
  });

  it('downloads each original once, for all the widths it needs', async () => {
    store.objects.set('k', { bytes: await jpeg(3000, 2000) });
    await photoSizeLinks(store.blob, [
      { photo: photo('k'), width: 800 },
      { photo: photo('k'), width: 1200 },
      { photo: photo('k'), width: 2000 },
      { photo: photo('k'), width: 800 },
    ]);
    expect(store.log.reads).toEqual(['k']);
    expect(store.log.writes).toHaveLength(3);
  });

  it('fits the long edge to the width — landscape and portrait', async () => {
    store.objects.set('wide', { bytes: await jpeg(3000, 1500) });
    store.objects.set('tall', { bytes: await jpeg(1500, 3000) });
    await photoSizeLinks(store.blob, [{ photo: photo('wide'), width: 800 }, { photo: photo('tall'), width: 800 }]);
    const wide = await sharp(store.objects.get('sizes/wide/w800.jpg')!.bytes).metadata();
    const tall = await sharp(store.objects.get('sizes/tall/w800.jpg')!.bytes).metadata();
    expect([wide.width, wide.height]).toEqual([800, 400]);
    expect([tall.width, tall.height]).toEqual([400, 800]);
    expect(wide.format).toBe('jpeg');
  });

  it('never enlarges — an original smaller than the width keeps its own size', async () => {
    store.objects.set('small', { bytes: await jpeg(600, 400) });
    await photoSizeLinks(store.blob, [{ photo: photo('small'), width: 1200 }]);
    const m = await sharp(store.objects.get('sizes/small/w1200.jpg')!.bytes).metadata();
    expect([m.width, m.height]).toEqual([600, 400]);
  });

  it('applies the stored rotation first, and writes no rotation flag', async () => {
    // Stored 400×200 with "rotate 90°" (orientation 6): upright it is 200×400.
    const flagged = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#888' } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    expect((await sharp(flagged).metadata()).orientation).toBe(6);
    store.objects.set('rot', { bytes: flagged });
    await photoSizeLinks(store.blob, [{ photo: photo('rot'), width: 800 }]);
    const m = await sharp(store.objects.get('sizes/rot/w800.jpg')!.bytes).metadata();
    expect([m.width, m.height]).toEqual([200, 400]);
    expect(m.orientation).toBeUndefined();
  });

  it('puts transparency on white, not black', async () => {
    const clear = await sharp({ create: { width: 20, height: 20, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .png()
      .toBuffer();
    store.objects.set('logo.png', { bytes: clear });
    await photoSizeLinks(store.blob, [{ photo: photo('logo.png'), width: 800 }]);
    const { data } = await sharp(store.objects.get('sizes/logo.png/w800.jpg')!.bytes).raw().toBuffer({ resolveWithObject: true });
    expect(Math.min(...data)).toBeGreaterThan(245);
  });
});

describe('photoSizeLinks — refusals', () => {
  it('refuses an original over 20 MB without downloading it', async () => {
    store.objects.set('big', { bytes: new Uint8Array(), size: 21 * 1024 * 1024 });
    await expect(photoSizeLinks(store.blob, [{ photo: photo('big'), width: 800 }])).rejects.toThrow(/'big\.jpg' is over 20 MB/);
    expect(store.log.writes).toEqual([]);
  });

  it('refuses an original whose size storage does not give, without downloading it', async () => {
    store.objects.set('nosize', { bytes: await jpeg(100, 100), size: Number.POSITIVE_INFINITY });
    await expect(photoSizeLinks(store.blob, [{ photo: photo('nosize'), width: 800 }])).rejects.toThrow(/'nosize\.jpg' has no size in storage/);
    expect(store.log.writes).toEqual([]);
  });

  it('refuses an original over the pixel cap', async () => {
    expect(MAX_PHOTO_PIXELS).toBe(64_000_000);
    const huge = await sharp({ create: { width: 8001, height: 8000, channels: 3, background: '#fff' } }).png().toBuffer();
    store.objects.set('huge', { bytes: huge });
    await expect(photoSizeLinks(store.blob, [{ photo: photo('huge'), width: 800 }])).rejects.toThrow(/over 64 million pixels/);
  }, 30_000);

  it('fails when the original is not in storage', async () => {
    await expect(photoSizeLinks(store.blob, [{ photo: photo('gone'), width: 800 }])).rejects.toThrow(/'gone\.jpg' is not in storage/);
  });

  it('fails when the original cannot be read as an image', async () => {
    store.objects.set('junk', { bytes: new TextEncoder().encode('not an image') });
    await expect(photoSizeLinks(store.blob, [{ photo: photo('junk'), width: 800 }])).rejects.toThrow(/'junk\.jpg' could not be resized/);
  });

  it('refuses a width not on the list', async () => {
    await expect(photoSizeLinks(store.blob, [{ photo: photo('k'), width: 640 }])).rejects.toThrow(/No photo size 640/);
  });

  it('refuses a value that is not a photo (no thumb_key)', async () => {
    const file = { storage_key: 'r.pdf', name: 'report.pdf' };
    await expect(photoSizeLinks(store.blob, [{ photo: file, width: 800 }])).rejects.toThrow(/'report\.pdf' is not a photo/);
  });
});

describe('photoSizeLinks — timing', () => {
  it('runs the existence checks together, and resizes at most 4 photos at once', async () => {
    store = memoryStore({ delayMs: 20 });
    const keys = Array.from({ length: 10 }, (_, i) => `p${i}`);
    const img = await jpeg(1000, 800);
    for (const k of keys) store.objects.set(k, { bytes: img });
    await photoSizeLinks(store.blob, keys.flatMap((k) => [{ photo: photo(k), width: 800 }, { photo: photo(k), width: 1200 }]));
    expect(store.overlap.existsMax).toBe(20);
    expect(store.overlap.readMax).toBe(4);
    expect(store.log.writes).toHaveLength(20);
  });

  it('after a failure, waits for the photos already being made, starts no more, then fails', async () => {
    store = memoryStore({ delayMs: 20 });
    const img = await jpeg(1000, 800);
    const keys = Array.from({ length: 8 }, (_, i) => `p${i}`);
    for (const k of keys) store.objects.set(k, { bytes: img });
    store.objects.delete('p0'); // the first one taken fails at once: not in storage
    const call = photoSizeLinks(store.blob, keys.map((k) => ({ photo: photo(k), width: 800 })));
    await expect(call).rejects.toThrow(/'p0\.jpg' is not in storage/);
    // p1–p3 were already being made alongside p0: finished and written before the call returned.
    const writes = [...store.log.writes];
    expect(writes.sort()).toEqual(['sizes/p1/w800.jpg', 'sizes/p2/w800.jpg', 'sizes/p3/w800.jpg']);
    await new Promise((r) => setTimeout(r, 100));
    expect(store.log.writes).toHaveLength(3); // nothing still working afterwards
    expect(store.log.reads).toHaveLength(4); // p4–p7 never started
  });
});
