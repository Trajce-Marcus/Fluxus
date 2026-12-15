// Photo sizes, made on request and kept as a cache (PDF_SERVICE §4).
//
// Given photos and the widths wanted, answer a short-lived link to each photo
// at each width. A size is made the first time it is asked for — from the
// original, with sharp — and stored at `sizes/<storage key>/w<width>.jpg`,
// apart from the photos themselves, so one R2 rule can delete sizes (six
// months after they were made) and nothing else. 320 is the photo's existing
// thumbnail: nothing is made for it.
//
// Everything about making sizes sits behind `photoSizeLinks`, so Cloudflare's
// image service could take it over without anything outside changing. Storage
// is reached only through the BlobStore seam.

import sharp from 'sharp';
import { PLATFORM_MAX_BYTES, type BlobStore } from './blob';

/** The fixed list of widths — "width" is the long edge. 320 is the thumbnail. */
export const PHOTO_WIDTHS: readonly number[] = [320, 800, 1200, 2000];
/** How long a link to a size stays valid — the converter downloads while it works. */
export const SIZE_LINK_SECONDS = 15 * 60;
/** An original with more pixels than this is refused (memory, and images built to blow up). */
export const MAX_PHOTO_PIXELS = 64_000_000;

const THUMB_WIDTH = 320;

/**
 * Links to each photo at each width asked for: storage key → width → link.
 * Makes and stores the sizes not yet in storage. Fails — naming the photo —
 * when a width is not on the list, a value is not a photo (no `thumb_key`),
 * an original is missing, over 20 MB or over the pixel cap, or cannot be read.
 */
export async function photoSizeLinks(
  blob: BlobStore,
  photos: readonly { photo: unknown; width: number }[],
): Promise<Map<string, Map<number, string>>> {
  // Group by photo, so each original is downloaded once for all its widths.
  const byKey = new Map<string, { name: string; thumbKey: string; widths: Set<number> }>();
  for (const { photo, width } of photos) {
    if (!PHOTO_WIDTHS.includes(width)) {
      throw new Error(`No photo size ${width} — the sizes are ${PHOTO_WIDTHS.join(', ')}`);
    }
    const p = (photo ?? {}) as { storage_key?: unknown; thumb_key?: unknown; name?: unknown };
    const label = typeof p.name === 'string' ? p.name : typeof p.storage_key === 'string' ? p.storage_key : 'value';
    if (typeof p.storage_key !== 'string' || typeof p.thumb_key !== 'string') {
      throw new Error(`'${label}' is not a photo`);
    }
    const entry = byKey.get(p.storage_key) ?? { name: label, thumbKey: p.thumb_key, widths: new Set<number>() };
    entry.widths.add(width);
    byKey.set(p.storage_key, entry);
  }

  // Ask storage which sizes exist — all checks at once.
  const wanted: { storageKey: string; width: number }[] = [];
  for (const [storageKey, { widths }] of byKey) {
    for (const width of widths) if (width !== THUMB_WIDTH) wanted.push({ storageKey, width });
  }
  const present = await Promise.all(wanted.map((w) => blob.exists(sizePath(w.storageKey, w.width))));
  const missing = new Map<string, number[]>();
  wanted.forEach((w, i) => {
    if (!present[i]) missing.set(w.storageKey, [...(missing.get(w.storageKey) ?? []), w.width]);
  });

  // Make the missing ones, at most 4 photos at a time.
  await atMost(4, [...missing], async ([storageKey, widths]) => {
    const { name } = byKey.get(storageKey)!;
    const original = await blob.read(storageKey, PLATFORM_MAX_BYTES);
    if (!original) throw new Error(`Photo '${name}' is not in storage`);
    if (!original.bytes) {
      throw new Error(
        Number.isFinite(original.size)
          ? `Photo '${name}' is over ${PLATFORM_MAX_BYTES / (1024 * 1024)} MB and cannot be printed`
          : `Photo '${name}' has no size in storage and cannot be printed`,
      );
    }
    for (const width of widths) {
      const jpeg = await makeSize(original.bytes, width, name);
      await blob.write(sizePath(storageKey, width), jpeg, 'image/jpeg');
    }
  });

  // A short-lived link to every size asked for.
  const links = new Map<string, Map<number, string>>();
  await Promise.all(
    [...byKey].flatMap(([storageKey, { thumbKey, widths }]) =>
      [...widths].map(async (width) => {
        const key = width === THUMB_WIDTH ? thumbKey : sizePath(storageKey, width);
        const url = await blob.presignGet(key, SIZE_LINK_SECONDS);
        const perPhoto = links.get(storageKey) ?? new Map<number, string>();
        perPhoto.set(width, url);
        links.set(storageKey, perPhoto);
      }),
    ),
  );
  return links;
}

/** Where a size is stored — apart from the photo's own folder. */
function sizePath(storageKey: string, width: number): string {
  return `sizes/${storageKey}/w${width}.jpg`;
}

/**
 * One size: the stored rotation applied first (phones keep it as a flag), the
 * long edge fitted to `width` and never enlarged, transparency on white, JPEG.
 * sharp drops the original's metadata (GPS included) from what it writes.
 */
async function makeSize(original: Uint8Array, width: number, name: string): Promise<Uint8Array> {
  try {
    return await sharp(original, { limitInputPixels: MAX_PHOTO_PIXELS })
      .rotate()
      .resize({ width, height: width, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 80 })
      .toBuffer();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/pixel limit/i.test(message)) {
      throw new Error(`Photo '${name}' is over ${MAX_PHOTO_PIXELS / 1_000_000} million pixels and cannot be printed`);
    }
    throw new Error(`Photo '${name}' could not be resized: ${message}`);
  }
}

/**
 * Run `work` over `items`, `limit` at a time. After a failure no new item is
 * started, but those already running are waited for — nothing is left working
 * after the call returns — and then the first failure is thrown.
 */
async function atMost<T>(limit: number, items: T[], work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  let failure: { err: unknown } | null = null;
  const worker = async () => {
    while (!failure && next < items.length) {
      const item = items[next++];
      try {
        await work(item);
      } catch (err) {
        failure ??= { err };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (failure) throw (failure as { err: unknown }).err;
}
