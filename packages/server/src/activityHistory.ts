// A record's activity history for a page (docs/ACTIVITY_HISTORY.md): what the
// `ActivityHistory` component shows. Everything that decides what a person may
// see happens here — the browser gets entries ready to draw, and nothing of the
// ones left out.
//
// The order matters: the entries of the activities the page's expression
// answered, cut down to what may be shown, and only then searched. So a search
// can find nothing its caller could not already see.

import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  attributeFieldRef, compositeSubs, geoPoint, isBlank, mergeUsage,
  type ActivityDef, type ActivityHistoryAnswer, type ActivityHistoryEntry, type ActivityHistoryLine, type ActivityHistoryView,
  type AttributeDef, type AttributeUsageDef, type RecordInstance, type SolutionModel,
} from '@fluxus/engine';
import type { DbOrTx } from './db/client';
import { pageVersions, records } from './db/schema';
import { fillStoredFiles, isHandedOutFile, isStoredFile } from './files';
import { findActivity, type OperationHost } from './host';
import { isAppRecord } from './apps';
import { authorNames } from './users';

/** The component whose slot this call answers for. */
export const HISTORY_COMPONENT = 'ActivityHistory';
/** How many entries come at a time. */
export const HISTORY_PART = 20;

type Bag = Record<string, unknown>;
const isBag = (v: unknown): v is Bag => v !== null && typeof v === 'object' && !Array.isArray(v);

// ── What the page says ───────────────────────────────────────────────────────

/** The slot no longer holds this component: the page was published again since
 *  this browser opened it. */
export class PageChangedError extends Error {
  constructor() { super('This page has changed. Please reload it.'); }
}

/**
 * The `activities` expression of a slot of the page's **latest published
 * version**: what the browser holds is never asked, since it does not have it.
 */
export async function publishedExpression(db: DbOrTx, solutionId: string, pageId: string, slotId: string): Promise<string> {
  const [latest] = await db.select({ def: pageVersions.def }).from(pageVersions)
    .where(and(eq(pageVersions.solutionId, solutionId), eq(pageVersions.path, pageId)))
    .orderBy(desc(pageVersions.version))
    .limit(1);
  const slots = (latest?.def as { slotConfigs?: unknown } | undefined)?.slotConfigs;
  const slot = isBag(slots) && Object.prototype.hasOwnProperty.call(slots, slotId) ? slots[slotId] : null;
  if (!isBag(slot) || slot.componentName !== HISTORY_COMPONENT) throw new PageChangedError();
  const source = isBag(slot.serverProps) ? slot.serverProps.activities : undefined;
  return typeof source === 'string' ? source : '';
}

/** What an expression answered, as activity ids. Blank is none; anything but a
 *  list of texts is the author's mistake, never "everything". */
export async function listedActivities(host: OperationHost, source: string, record: RecordInstance): Promise<string[]> {
  if (source.trim() === '') return [];
  const answer = await host.engine.evaluateAsync(source, { anchorRecord: record, readonlyRecords: true });
  if (answer === null || answer === undefined) return [];
  if (!Array.isArray(answer) || answer.some((a) => typeof a !== 'string')) {
    throw new Error("'activities' must answer a list of activity ids");
  }
  return [...new Set(answer as string[])];
}

// ── Reading the entries ──────────────────────────────────────────────────────

const rowsOf = <T>(result: unknown): T[] => (result as { rows: T[] }).rows;
const parsed = <T>(value: unknown): T => (typeof value === 'string' ? JSON.parse(value) : value) as T;
const inList = (ids: readonly string[]) => sql.join(ids.map((id) => sql`${id}`), sql`, `);

/** Which of these activities the record has entries of, with the name its
 *  newest one was saved under. */
async function present(db: DbOrTx, operationId: string, recordId: string, ids: readonly string[]): Promise<Map<string, string>> {
  const rows = rowsOf<{ id: string; name: string }>(await db.execute(sql`
    SELECT DISTINCT ON (e.entry->>'activityId') e.entry->>'activityId' AS id, e.entry->>'activityName' AS name
    FROM records r CROSS JOIN LATERAL jsonb_array_elements(r.activity_history) WITH ORDINALITY AS e(entry, n)
    WHERE r.operation_id = ${operationId} AND r.id = ${recordId} AND e.entry->>'activityId' IN (${inList(ids)})
    ORDER BY e.entry->>'activityId', e.n DESC
  `));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/**
 * The record's entries of these activities, newest first **by their place in the
 * stored list** — an activity and those its hooks start can share a moment.
 * `before` is the last entry already shown; its place is found in the whole
 * list, so it holds whatever is left out now.
 */
async function entriesOf(
  db: DbOrTx, operationId: string, recordId: string, ids: readonly string[], before: string | undefined, limit: number | null,
): Promise<ActivityHistoryEntry[]> {
  const rows = rowsOf<{ entry: unknown }>(await db.execute(sql`
    SELECT e.entry
    FROM records r CROSS JOIN LATERAL jsonb_array_elements(r.activity_history) WITH ORDINALITY AS e(entry, n)
    WHERE r.operation_id = ${operationId} AND r.id = ${recordId} AND e.entry->>'activityId' IN (${inList(ids)})
      ${before === undefined ? sql`` : sql`AND e.n < (
        SELECT b.n FROM jsonb_array_elements(r.activity_history) WITH ORDINALITY AS b(entry, n) WHERE b.entry->>'id' = ${before} LIMIT 1
      )`}
    ORDER BY e.n DESC
    ${limit === null ? sql`` : sql`LIMIT ${limit}`}
  `));
  return rows.map((r) => parsed<ActivityHistoryEntry>(r.entry));
}

// ── Names of referenced records ──────────────────────────────────────────────

/** Records by id as a name needs them: never the whole row, which carries the
 *  record's own activity history. */
export async function referencedRows(
  db: DbOrTx, operationId: string, ids: Iterable<string>,
): Promise<Map<string, { id: string; typeRef: string; customFields: Record<string, unknown> }>> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return new Map();
  const rows = await db.select({ id: records.id, typeRef: records.typeRef, customFields: records.customFields }).from(records)
    .where(and(eq(records.operationId, operationId), inArray(records.id, wanted)));
  return new Map(rows.map((r) => [r.id, r]));
}

/** The field a record of this type is named by: the first reference field
 *  anywhere in the model that points at the type and says so, the asking
 *  record's own type first. */
function namingField(model: SolutionModel, typeId: string, askingType: string): string | undefined {
  const types = [...model.recordTypes].sort((a, b) => Number(b.id === askingType) - Number(a.id === askingType));
  for (const rt of types) {
    const field = rt.custom_fields.find((cf) => cf.type === 'fk_ref' && cf.fk_record_type === typeId && cf.fk_display_field)?.fk_display_field;
    if (field) return field;
  }
  return undefined;
}

/** A reference on its way to becoming a name. */
class Ref { constructor(readonly id: string, readonly field: string | undefined) {} }

/** The display field a reference attribute is read by: that of the record field
 *  it names, or of the field with its own key. */
function attributeField(host: OperationHost, def: AttributeDef, typeRef: string): string | undefined {
  const ref = attributeFieldRef(def.type_config as Bag | undefined);
  return ref ? host.store.resolveAttributeDisplayField(ref.typeId, ref.fieldKey) : host.store.resolveAttributeDisplayField(typeRef, def.key);
}

// ── An entry, cut down ───────────────────────────────────────────────────────

const isFile = (v: unknown) => isStoredFile(v) || isHandedOutFile(v);

/**
 * The id of a record a hook put in an attribute; only that is taken. It is
 * stored as a pointer (`{ targetType, id }`), as the whole record (`{ id, type,
 * fields }`, `serializeFieldValue`), or, from a GET's answer, flattened to
 * `{ id, ...fields }` (`toComponentValue`), which nothing tells apart from any
 * other object with an id. So **every** object with one is taken for a record:
 * the mistake then is a line saying too little, never another record's fields.
 * Not a composite that has an `id` cell of its own.
 */
function recordId(value: unknown, def: AttributeDef | undefined): string | null {
  if (!isBag(value) || typeof value.id !== 'string' || isFile(value)) return null;
  return compositeSubs(def)?.some((sub) => sub.key === 'id') ? null : value.id;
}

/** An activity of the model, in use or not: what it was called and asked for
 *  still holds for the entries it left. */
const anyActivity = (host: OperationHost, id: string): ActivityDef | null =>
  findActivity(host, id) ?? host.store.listActivities().find((a) => a.id === id) ?? null;

/** An attribute as the model defines it, for a key its activity does not ask
 *  for, a composite with its cells. */
function poolAttribute(model: SolutionModel, key: string): AttributeDef | undefined {
  const def = model.attributes.find((a) => a.key === key) as AttributeDef | undefined;
  if (def?.type !== 'composite') return def;
  const cells = (def.type_config as { attributes?: AttributeUsageDef[] } | undefined)?.attributes ?? [];
  return {
    ...def,
    sub_attributes: cells.flatMap((cell) => {
      const sub = model.attributes.find((a) => a.key === cell.attribute_ref);
      return sub ? [mergeUsage(sub, cell)] : [];
    }),
  };
}

/**
 * An entry's lines: its attributes in the order the activity defines them, then
 * any a hook added, a composite a line per cell. Blank ones are left out, and so
 * is everything the platform writes (`system_…`). References stay `Ref`s until
 * their records are read.
 */
function linesOf(host: OperationHost, entry: ActivityHistoryEntry, activity: ActivityDef | null, typeRef: string): ActivityHistoryLine[] {
  const captured = entry.capturedAttributes ?? {};
  const waived = entry.waived ?? {};
  const lines: ActivityHistoryLine[] = [];
  const told = new Set<string>();

  const shown = (value: unknown, def: AttributeDef | undefined): unknown => {
    const id = recordId(value, def);
    if (id !== null) return new Ref(id, def?.type === 'reference' ? attributeField(host, def, typeRef) : undefined);
    if (def?.type === 'reference' && typeof value === 'string' && value !== '') return new Ref(value, attributeField(host, def, typeRef));
    return value;
  };

  const push = (key: string, label: string, def: AttributeDef | undefined, given: unknown): void => {
    if (key in waived) { waive(key, label, def); return; }
    const value = Array.isArray(given) ? given.map((v) => shown(v, def)) : shown(given, def);
    if (value === undefined || isBlank(value)) return;
    const whole = (v: unknown) => !isBag(v) || v instanceof Ref || isFile(v) || (geoPoint(v) !== null && (def?.type === 'geopoint' || Object.keys(v).length === 2));
    if (Array.isArray(value)) {
      if (value.every((v) => whole(v) && !Array.isArray(v))) lines.push({ key, label, type: def?.type ?? null, value });
      // A list of bags a hook wrote: each in turn, numbered.
      else value.forEach((v, i) => push(`${key}.${i}`, `${label} ${i + 1}`, undefined, v));
      return;
    }
    if (whole(value)) { lines.push({ key, label, type: def?.type ?? null, value }); return; }
    const cells = value as Bag;
    const subs = compositeSubs(def) ?? [];
    for (const sub of subs) {
      const at = `${key}.${sub.key}`;
      if (sub.key in cells || at in waived) push(at, `${label}: ${sub.label}`, sub, cells[sub.key]);
    }
    for (const [k, v] of Object.entries(cells)) {
      if (!subs.some((s) => s.key === k)) push(`${key}.${k}`, `${label}: ${k}`, undefined, v);
    }
  };
  const waive = (key: string, label: string, def: AttributeDef | undefined): void => {
    if (told.has(key)) return;
    told.add(key);
    lines.push({ key, label, type: def?.type ?? null, value: null, waived: waived[key] });
  };

  const seen = new Set<string>();
  for (const def of activity?.attributes ?? []) {
    if (def.type === 'section') continue;
    seen.add(def.key);
    if (def.key.startsWith('system_')) continue;
    const cells = compositeSubs(def);
    // A composite whose every cell was waived has no value of its own.
    const given = captured[def.key] ?? (cells?.some((s) => `${def.key}.${s.key}` in waived) ? {} : undefined);
    if (given !== undefined || def.key in waived) push(def.key, def.label, def, given);
  }
  for (const key of [...Object.keys(captured), ...Object.keys(waived)]) {
    if (seen.has(key) || key.startsWith('system_') || told.has(key)) continue;
    seen.add(key);
    const def = poolAttribute(host.model, key);
    push(key, def?.label || key, def, captured[key]);
  }
  return lines;
}

/** Entries as they are shown: with their people's and references' names, and
 *  their files' details. */
async function view(db: DbOrTx, host: OperationHost, entries: ActivityHistoryEntry[], typeRef: string): Promise<ActivityHistoryView[]> {
  const activities = new Map<string, ActivityDef | null>();
  const cut = entries.map((entry) => {
    if (!activities.has(entry.activityId)) activities.set(entry.activityId, anyActivity(host, entry.activityId));
    return linesOf(host, entry, activities.get(entry.activityId)!, typeRef);
  });
  const each = (value: unknown, fn: (v: unknown) => unknown) => (Array.isArray(value) ? value.map(fn) : fn(value));
  const refs: Ref[] = [];
  for (const line of cut.flat()) each(line.value, (v) => { if (v instanceof Ref) refs.push(v); return v; });

  const rows = await referencedRows(db, host.operationId, refs.map((r) => r.id));
  const named = (ref: Ref): string => {
    const row = rows.get(ref.id);
    if (!row) return 'Deleted record';
    if (isAppRecord(row)) return 'Record';
    const fields = host.model.recordTypes.find((rt) => rt.id === row.typeRef)?.custom_fields ?? [];
    const key = [ref.field, namingField(host.model, row.typeRef, typeRef)].find((k) => fields.some((cf) => cf.key === k && cf.type !== 'fk_ref'));
    const name = key === undefined ? null : row.customFields[key];
    return isBlank(name) || typeof name === 'object' ? 'Record' : String(name);
  };
  const withNames = cut.map((lines) => lines.map((line) => {
    let isRef = false;
    const value = each(line.value, (v) => { if (!(v instanceof Ref)) return v; isRef = true; return named(v); });
    return isRef ? { ...line, type: 'reference', value } : line;
  }));
  const [people, filled] = await Promise.all([
    authorNames(db, host.orgId, entries.map((e) => e.author)),
    fillStoredFiles(db, host.operationId, withNames),
  ]);
  return entries.map((entry, i) => ({
    id: entry.id,
    activityId: entry.activityId,
    name: entry.activityName,
    person: (entry.author && people.get(entry.author)) || null,
    timestamp: entry.timestamp,
    // A file whose row is gone keeps its bare id, which says nothing.
    lines: filled[i].map((line) => ({ ...line, value: each(line.value, (v) => (isStoredFile(v) ? 'File not found' : v)) })),
  }));
}

// ── Searching ────────────────────────────────────────────────────────────────

/** A date and nothing else: words that begin with one are words. */
const DATED = /^\d{4}-\d{2}-\d{2}([T ]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/i;

/** What a search looks through in a line. Not dates: the browser writes them, on
 *  a clock the server does not know. */
function wordsOf(line: ActivityHistoryLine): string[] {
  if (line.waived !== undefined) return [line.waived];
  if (line.type === 'datetime') return [];
  return (Array.isArray(line.value) ? line.value : [line.value]).flatMap((v): string[] => {
    if (isHandedOutFile(v)) return typeof v.name === 'string' ? [v.name] : [];
    if (typeof v === 'number') return [String(v)];
    return typeof v === 'string' && !(line.type === null && DATED.test(v)) ? [v] : [];
  });
}

export function matches(entry: ActivityHistoryView, term: string): boolean {
  const wanted = term.toLowerCase();
  return [entry.name, entry.person ?? '', ...entry.lines.flatMap(wordsOf)].some((words) => words.toLowerCase().includes(wanted));
}

// ── The answer ───────────────────────────────────────────────────────────────

/**
 * One part of a record's activity history. `listed` is what the page's
 * expression answered; `off` only ever takes from it.
 */
export async function activityHistoryOf(
  db: DbOrTx,
  host: OperationHost,
  record: RecordInstance,
  listed: readonly string[],
  asked: { off?: readonly string[]; search?: string; before?: string },
): Promise<ActivityHistoryAnswer> {
  if (listed.length === 0) return { entries: [], more: false, activities: [] };
  const found = await present(db, host.operationId, record.id, listed);
  const activities = listed.filter((id) => found.has(id)).map((id) => ({ id, name: anyActivity(host, id)?.name ?? found.get(id)! }));
  // With one button or none there is nothing to turn back on, so nothing is off.
  const off = new Set(activities.length > 1 ? asked.off ?? [] : []);
  const on = activities.map((a) => a.id).filter((id) => !off.has(id));
  if (on.length === 0) return { entries: [], more: false, activities };

  const term = asked.search?.trim() ?? '';
  const entries = await entriesOf(db, host.operationId, record.id, on, asked.before, term === '' ? HISTORY_PART + 1 : null);
  if (term === '') {
    return { entries: await view(db, host, entries.slice(0, HISTORY_PART), record.typeRef), more: entries.length > HISTORY_PART, activities };
  }
  const hits = (await view(db, host, entries, record.typeRef)).filter((e) => matches(e, term));
  return { entries: hits.slice(0, HISTORY_PART), more: hits.length > HISTORY_PART, activities };
}
