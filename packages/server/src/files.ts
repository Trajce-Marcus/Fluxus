// Files held by id (FILES_AND_AUTOMATION_ENTRIES Part 3). Every stored file is
// one row in `attachments` — its attachment; wherever a file sits — a
// record field, an activity history entry, a composite cell, a list of files —
// what is **stored** is `{ "id": "<attachment id>" }`, and what is **handed
// out** is that object with the file's details added from its row (today's
// descriptor plus `id`), so components, widgets, the PDF's `photo` helper and
// scripts keep reading what they always read.
//
// Three walks over a value, one per direction:
//
// - **coming in** (`fillSubmittedFiles`) — a submitted run's files, inside the
//   attributes its activity declares as photo or file: each object carrying an
//   `id` is looked up in this operation and replaced with the row's details,
//   so no script ever sees details the browser sent;
// - **written** (`reduceFiles`) — every file, handed out (`id` + `storage_key`)
//   or already stored (`{ id }` alone), is written as `{ id }`, and its id must
//   name a row of this operation;
// - **going out** (`fillStoredFiles`) — every `{ id }` (an object holding
//   nothing else) that names a row of this operation gets its details; one
//   naming nothing is handed out as it is.
//
// Ids are compared as text: a uuid column compared with a string that is not a
// uuid would be a database error, not "not found".

import { and, eq, inArray, sql } from 'drizzle-orm';
import { isUploadType, compositeSubs, type ActivityDef, type AttributeDef } from '@fluxus/engine';
import type { DbOrTx } from './db/client';
import { attachments } from './db/schema';

/**
 * Whether a file's mime/extension satisfies a `file` attribute's `accept` list —
 * shared by the upload presign and the server's own save (Part 5).
 */
export function matchesAccept(accept: string[], mime: string, name: string): boolean {
  const ext = name.includes('.') ? '.' + name.split('.').pop()!.toLowerCase() : '';
  const m = mime.toLowerCase();
  return accept.some((entry) => {
    const t = entry.trim().toLowerCase();
    if (t.startsWith('.')) return t === ext;
    if (t.endsWith('/*')) return m.startsWith(t.slice(0, -1));
    return t === m;
  });
}

/** A file the request names that is not one of this operation's attachments. */
export class FileNotFoundError extends Error {
  constructor(readonly ids: string[]) {
    super('File not found');
  }
}

type Row = typeof attachments.$inferSelect;
type Bag = Record<string, unknown>;

const isBag = (v: unknown): v is Bag => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A file as handed out: carrying both its id and its storage key. */
export function isHandedOutFile(v: unknown): v is Bag & { id: string; storage_key: string } {
  return isBag(v) && typeof v.id === 'string' && typeof v.storage_key === 'string';
}

/** A file as stored: an object holding its id and nothing else. */
export function isStoredFile(v: unknown): v is { id: string } {
  if (!isBag(v) || typeof v.id !== 'string') return false;
  const keys = Object.keys(v);
  return keys.length === 1;
}

/** A row's details as a file is handed out (3.1): today's descriptor plus `id`. */
export function handedOutFile(row: Row): Bag {
  const out: Bag = {
    id: row.id,
    storage_key: row.storageKey,
    name: row.name,
    mime: row.mime,
    size: row.size,
  };
  if (row.hash !== null) out.hash = row.hash;
  if (row.thumbKey !== null) out.thumb_key = row.thumbKey;
  if (row.width !== null) out.width = row.width;
  if (row.height !== null) out.height = row.height;
  if (row.lat !== null) out.lat = row.lat;
  if (row.lng !== null) out.lng = row.lng;
  if (row.takenAt !== null) out.taken_at = row.takenAt.toISOString();
  return out;
}

/** This operation's attachments for these ids, by id — one query, none for no ids. */
export async function loadFiles(handle: DbOrTx, operationId: string, ids: Iterable<string>): Promise<Map<string, Row>> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return new Map();
  const rows = await handle
    .select()
    .from(attachments)
    .where(and(eq(attachments.operationId, operationId), inArray(sql`${attachments.id}::text`, wanted)));
  return new Map(rows.map((r) => [r.id, r]));
}

/** Throws "File not found" unless every id names a row of this operation. */
export async function checkFiles(handle: DbOrTx, operationId: string, ids: Iterable<string>): Promise<void> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return;
  const found = await loadFiles(handle, operationId, wanted);
  const missing = wanted.filter((id) => !found.has(id));
  if (missing.length > 0) throw new FileNotFoundError(missing);
}

// ── Coming in (3.2) ──────────────────────────────────────────────────────────

/** Each declared photo/file value in a payload: the attribute it belongs to, and how to read and replace it. */
function* declaredFileSlots(defs: AttributeDef[], captured: Bag): Generator<{ def: AttributeDef; get: () => unknown; set: (v: unknown) => void }> {
  const byKey = new Map(defs.map((d) => [d.key, d]));
  for (const [key, value] of Object.entries(captured)) {
    const dot = key.indexOf('.');
    if (dot > 0) {
      // A composite cell sent flat: `attr.sub`.
      const sub = compositeSubs(byKey.get(key.slice(0, dot)))?.find((s) => s.key === key.slice(dot + 1));
      if (sub && isUploadType(sub.type)) yield { def: sub as AttributeDef, get: () => captured[key], set: (v) => { captured[key] = v; } };
      continue;
    }
    const def = byKey.get(key);
    if (!def) continue;
    if (isUploadType(def.type)) {
      yield { def, get: () => captured[key], set: (v) => { captured[key] = v; } };
      continue;
    }
    const subs = compositeSubs(def);
    if (subs && isBag(value)) {
      // A composite sent nested: attr → sub.
      for (const sub of subs) {
        if (isUploadType(sub.type) && sub.key in value) yield { def: sub as AttributeDef, get: () => value[sub.key], set: (v) => { value[sub.key] = v; } };
      }
    }
  }
}

/**
 * A submitted run's files, before anything runs (3.2): every object carrying an
 * `id` inside an attribute the activity declares as photo or file — composite
 * cells included, sent nested or flat — is looked up in this operation in one
 * query and replaced with the row's details. Any id that names nothing fails
 * the run with "File not found". Anything else (a malformed value) is left for
 * the submission check to report. Answers a new payload; the given one is
 * not changed.
 */
export async function fillSubmittedFiles(
  handle: DbOrTx,
  operationId: string,
  activity: ActivityDef,
  attributes: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const captured = structuredClone(attributes) as Bag;
  const slots = [...declaredFileSlots(activity.attributes as AttributeDef[], captured)];
  const ids = new Set<string>();
  const each = (v: unknown, fn: (item: Bag & { id: string }) => unknown): unknown =>
    Array.isArray(v) ? v.map((item) => (isBag(item) && typeof item.id === 'string' ? fn(item as Bag & { id: string }) : item))
      : isBag(v) && typeof v.id === 'string' ? fn(v as Bag & { id: string }) : v;
  for (const slot of slots) each(slot.get(), (item) => ids.add(item.id));
  if (ids.size === 0) return captured;
  const found = await loadFiles(handle, operationId, ids);
  const missing = [...ids].filter((id) => !found.has(id));
  if (missing.length > 0) throw new FileNotFoundError(missing);
  for (const slot of slots) slot.set(each(slot.get(), (item) => handedOutFile(found.get(item.id)!)));
  return captured;
}

/**
 * The files a submitted payload names, each with the attribute it sits in —
 * what a visitor's run checks before it runs (PUBLIC_ACCESS §8.4).
 */
export function submittedFiles(activity: ActivityDef, attributes: Record<string, unknown>): { id: string; def: AttributeDef }[] {
  const captured = structuredClone(attributes) as Bag;
  const out: { id: string; def: AttributeDef }[] = [];
  for (const slot of declaredFileSlots(activity.attributes as AttributeDef[], captured)) {
    const v = slot.get();
    for (const item of Array.isArray(v) ? v : [v]) {
      if (isBag(item) && typeof item.id === 'string') out.push({ id: item.id, def: slot.def });
    }
  }
  return out;
}

/**
 * A submission may name a file only in an attribute declared as photo or
 * file. Whatever is written has every file in it checked and committed
 * wherever it sits (`reduceFiles`), so one sent in another attribute would be
 * attached with none of a file attribute's checks — its type, its size, whose
 * it is. Only what a caller submits: a hook's own values are the author's.
 * An `{ id }` naming no file of this operation is left alone.
 */
export async function refuseMisplacedFiles(
  handle: DbOrTx,
  operationId: string,
  activity: ActivityDef,
  attributes: Record<string, unknown>,
): Promise<void> {
  const rest = structuredClone(attributes) as Bag;
  for (const slot of [...declaredFileSlots(activity.attributes as AttributeDef[], rest)]) slot.set(null);
  const placed = Object.entries(rest).map(([key, value]) => ({ key, ids: reduceFiles(value).ids }));
  const found = await loadFiles(handle, operationId, placed.flatMap(({ ids }) => [...ids]));
  const wrong = placed.find(({ ids }) => [...ids].some((id) => found.has(id)));
  if (wrong) throw new Error(`'${wrong.key}' does not take a file`);
}

// ── Written (3.2) ────────────────────────────────────────────────────────────

/**
 * A value as the database stores it: every file, wherever it sits, becomes
 * `{ id }` — a handed-out one (`id` + `storage_key`) and one already in the
 * stored form (`{ id }` alone, the form the way out gives details to), so a
 * hook writing a bare `{ id }` is checked and committed like any other.
 * Answers the reduced copy and the ids it holds; the value given is not
 * changed (the store's held copy keeps the details).
 */
export function reduceFiles<T>(value: T): { value: T; ids: Set<string> } {
  const ids = new Set<string>();
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (isHandedOutFile(v) || isStoredFile(v)) {
      ids.add(v.id);
      return { id: v.id };
    }
    if (isBag(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return { value: walk(value) as T, ids };
}

// ── Going out (3.3) ──────────────────────────────────────────────────────────

/** Every file still in its stored form in a value — those to give details to.
 *  For every file whatever its form, see `reduceFiles`. */
function storedFileIds(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) storedFileIds(item, out);
  } else if (isStoredFile(value)) {
    out.add(value.id);
  } else if (isBag(value)) {
    for (const v of Object.values(value)) storedFileIds(v, out);
  }
  return out;
}

/** A value with every stored file that names a row given its details; others unchanged. */
export function withFileDetails<T>(value: T, rows: Map<string, Row>): T {
  if (rows.size === 0) return value;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (isStoredFile(v)) {
      const row = rows.get(v.id);
      return row ? handedOutFile(row) : v;
    }
    if (isBag(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}

/**
 * Values on their way out, given their files' details in one query of attachments
 * (3.3). `values` are read and answered in the same order; any value may be a
 * record's fields, an activity history, or anything else holding files.
 */
export async function fillStoredFiles<T>(handle: DbOrTx, operationId: string, values: T[]): Promise<T[]> {
  const ids = new Set<string>();
  for (const v of values) storedFileIds(v, ids);
  if (ids.size === 0) return values;
  const rows = await loadFiles(handle, operationId, ids);
  return values.map((v) => withFileDetails(v, rows));
}
