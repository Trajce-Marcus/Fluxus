// The server's database store (SERVER_DATA_LOADING §4.3). Built per request,
// holding no records at the start: it asks Postgres for each thing when a
// script needs it — one record by id, one record query as one SQL statement
// (§5), records by a field value — and writes each change the moment it is
// made.
//
// An activity run holds one transaction from before its first read to its end
// (`begin` … `commit` / `rollback`), so every later read in the run sees the
// run's own writes because the database does. A hook runs inside a savepoint
// (`savepoint`), so a failing hook undoes only its own writes. A GET and the
// DSL Editor open no transaction: they read, and a GET appends its entry in one
// statement at the end.
//
// Reads select `id, type_ref, custom_fields` — never `activity_history`. Every
// record read is held by id for the rest of the request, and the same object
// is handed back for the same id every time and changed in place by every
// write, as MemoryAdapter does: the router's anchor and the `invoke` closure an
// activity run builds rely on seeing the anchor change. That is not caching
// between requests (ruling 2) — it is discarded with the store.

import { and, asc, eq, ne, sql } from 'drizzle-orm';
import {
  MemoryAdapter,
  coerceFieldValues,
  shapeNewRecord,
  uniqueValues,
  type ActivityHistoryEntry,
  type RecordInstance,
  type RecordTypeDef,
  type ReverseRefEntry,
  type Savepoint,
  type SolutionModel,
  type WaitingStore,
  type WorkflowDef,
  type ActivityDef,
} from '@fluxus/engine';
import type { RecordQuery } from '@fluxus/dsl';
import type { Db, DbOrTx } from './db/client';
import { records } from './db/schema';
import { canFailOnRows, recordQuerySql } from './recordQuery';
import { safeFailure } from './db/errors';
import { FileNotFoundError, fillStoredFiles, fillSubmittedFiles, loadFiles, reduceFiles } from './files';

/**
 * A run changed a record that another request deleted while it ran
 * (SERVER_DATA_LOADING ruling 17). The run fails and nothing of it is written —
 * the alternative, writing the record back, would bring a deleted record back
 * to life.
 */
export class RecordDeletedMeanwhileError extends Error {
  constructor(recordId: string) {
    super(`Record '${recordId}' was deleted meanwhile — nothing was saved; reload and try again`);
  }
}

/** The `write_back` span's counts (PERFORMANCE_LOGGING.md §4). */
export interface WriteCounts {
  created: number;
  changed: number;
  deleted: number;
}

/** What a savepoint must put back in the held records if it rolls back. */
interface UndoLog {
  /** Held records as they were before the savepoint first touched them. */
  before: Map<string, { record: RecordInstance; customFields: Record<string, unknown>; historyLength: number } | null>;
  counts: { created: Set<string>; changed: Set<string>; deleted: Set<string> };
}

/** Thrown inside the transaction callback to roll it back on purpose. */
const ROLLBACK = Symbol('rollback');

const COLUMNS = { id: records.id, typeRef: records.typeRef, customFields: records.customFields };

export class DatabaseStore implements WaitingStore {
  /** The model, resolved exactly as every other host resolves it. Holds no records. */
  private readonly model: MemoryAdapter;
  private readonly recordTypes: Map<string, RecordTypeDef>;
  /** The database, or the run's open transaction. */
  private handle: DbOrTx;

  /** Where a read beside the store's own goes — the run's transaction while
   *  one is open (PGlite serves one at a time; Postgres would read outside it). */
  get connection(): DbOrTx {
    return this.handle;
  }
  private transaction: { finish: (commit: boolean) => void; done: Promise<void> } | null = null;
  private readonly held = new Map<string, RecordInstance>();
  /** Read before the transaction opened: one of these missing now has been deleted meanwhile. */
  private readonly readBefore = new Set<string>();
  private readonly undoLogs: UndoLog[] = [];
  private savepointSeq = 0;
  private afterCommitQueue: (() => unknown)[] = [];
  private readonly written = { created: new Set<string>(), changed: new Set<string>(), deleted: new Set<string>() };

  /**
   * Why this request's writes cannot commit, once something has made that so:
   * a database call that failed, or a record deleted meanwhile (ruling 17).
   * Kept after a hook's savepoint rolls back — a database error fails the
   * whole run (§4.2), not just the hook it happened in.
   */
  fault: unknown = null;

  constructor(
    private readonly db: Db,
    readonly operationId: string,
    config: SolutionModel,
  ) {
    this.model = new MemoryAdapter(config);
    this.recordTypes = new Map(config.recordTypes.map((rt) => [rt.id, rt]));
    this.handle = db;
  }

  // ── The model: immediate ────────────────────────────────────────────────────

  listRecordTypes(): RecordTypeDef[] {
    return this.model.listRecordTypes();
  }

  getRecordTypeDef(typeId: string): RecordTypeDef & { workflow: WorkflowDef } {
    return this.model.getRecordTypeDef(typeId);
  }

  listWorkflows(): WorkflowDef[] {
    return this.model.listWorkflows();
  }

  listActivities(): ActivityDef[] {
    return this.model.listActivities();
  }

  resolveAttributeDisplayField(typeId: string, attrKey: string): string | undefined {
    return this.model.resolveAttributeDisplayField(typeId, attrKey);
  }

  resolveAttributeTarget(typeId: string, fieldKey: string): string | undefined {
    return this.model.resolveAttributeTarget(typeId, fieldKey);
  }

  getReverseRefs(targetTypeId: string): ReverseRefEntry[] {
    return this.model.getReverseRefs(targetTypeId);
  }

  // ── The transaction ─────────────────────────────────────────────────────────

  /**
   * Open the run's transaction. Everything the store reads and writes goes
   * through it until `commit` or `rollback`. What was read before is forgotten:
   * by the time the activity gets its turn, someone else may have changed it
   * (BOOKING §8.4).
   */
  async begin(): Promise<void> {
    if (this.transaction) throw new Error('The run already holds a transaction');
    for (const id of this.held.keys()) this.readBefore.add(id);
    this.held.clear();
    let opened!: (tx: DbOrTx) => void;
    const ready = new Promise<DbOrTx>((resolve) => {
      opened = resolve;
    });
    let finish!: (commit: boolean) => void;
    const decided = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    // Held open across the run: the callback hands the transaction out and
    // then waits for the run to decide. Drizzle commits when it returns and
    // rolls back when it throws.
    const done = this.db.transaction(async (tx) => {
      opened(tx);
      if (!(await decided)) throw ROLLBACK;
    });
    // Nobody awaits `done` until the run decides; a failure to open is raced
    // below, and a rollback is expected.
    done.catch(() => undefined);
    this.handle = await Promise.race([
      ready,
      done.then(() => {
        throw new Error('The transaction ended before it began');
      }),
    ]);
    this.transaction = { finish, done };
  }

  /**
   * Commit the run's writes, then dispatch what waited for it — `queue`d
   * calls, and the activity's emails (EMAIL_SERVICE 1.4). A store at fault
   * rolls back instead, and throws why.
   *
   * Each dispatch is guarded: the writes are saved, so nothing after this
   * point may change the person's answer. A throw or a rejected promise is
   * logged, never passed on, and the next dispatch still runs.
   */
  async commit(): Promise<WriteCounts> {
    if (this.fault) {
      await this.rollback();
      throw this.fault;
    }
    const transaction = this.endTransaction();
    transaction.finish(true);
    await transaction.done;
    const queued = this.afterCommitQueue;
    this.afterCommitQueue = [];
    for (const dispatch of queued) {
      try {
        const result = dispatch();
        if (result instanceof Promise) result.catch((err: unknown) => console.error('[after commit] failed:', err));
      } catch (err) {
        console.error('[after commit] failed:', err);
      }
    }
    return this.counts();
  }

  /** Roll the run's writes back. Its `queue`d calls never fire. */
  async rollback(): Promise<void> {
    this.afterCommitQueue = [];
    if (!this.transaction) return;
    const transaction = this.endTransaction();
    transaction.finish(false);
    try {
      await transaction.done;
    } catch (err) {
      if (err !== ROLLBACK) throw err;
    }
  }

  private endTransaction(): { finish: (commit: boolean) => void; done: Promise<void> } {
    const transaction = this.transaction;
    if (!transaction) throw new Error('The run holds no transaction');
    this.transaction = null;
    this.handle = this.db;
    return transaction;
  }

  /** How many records the request created, changed and deleted. */
  counts(): WriteCounts {
    const { created, changed, deleted } = this.written;
    let changedOnly = 0;
    for (const id of changed) if (!created.has(id) && !deleted.has(id)) changedOnly++;
    return { created: created.size, changed: changedOnly, deleted: deleted.size };
  }

  /** A hook's undo point (SERVER_DATA_LOADING ruling 10). */
  async savepoint(): Promise<Savepoint> {
    if (!this.transaction) throw new Error('A hook writes only inside a run, and this request opened none');
    const name = `hook_${++this.savepointSeq}`;
    await this.run(this.handle.execute(sql.raw(`SAVEPOINT ${name}`)));
    const log: UndoLog = {
      before: new Map(),
      counts: {
        created: new Set(this.written.created),
        changed: new Set(this.written.changed),
        deleted: new Set(this.written.deleted),
      },
    };
    this.undoLogs.push(log);
    const pop = () => {
      const at = this.undoLogs.lastIndexOf(log);
      if (at !== -1) this.undoLogs.splice(at, 1);
    };
    return {
      release: async () => {
        await this.run(this.handle.execute(sql.raw(`RELEASE SAVEPOINT ${name}`)));
        pop();
        // An enclosing savepoint must still be able to put these back.
        const outer = this.undoLogs[this.undoLogs.length - 1];
        if (outer) for (const [id, before] of log.before) if (!outer.before.has(id)) outer.before.set(id, before);
      },
      rollback: async () => {
        await this.run(this.handle.execute(sql.raw(`ROLLBACK TO SAVEPOINT ${name}`)));
        await this.run(this.handle.execute(sql.raw(`RELEASE SAVEPOINT ${name}`)));
        pop();
        this.restore(log);
      },
    };
  }

  afterCommit(fn: () => unknown): void {
    this.afterCommitQueue.push(fn);
  }

  // ── Reads ───────────────────────────────────────────────────────────────────

  async getRecord(recordId: string): Promise<RecordInstance> {
    const record = await this.findRecord(recordId);
    if (!record) {
      if (this.readBefore.has(recordId)) this.deletedMeanwhile(recordId);
      throw new Error(`Record not found: ${recordId}`);
    }
    return record;
  }

  /** `getRecord` for a caller to whom a missing record is an answer, not a
   *  failure — `page.activities`, which answers it with an empty list. */
  async findRecord(recordId: string): Promise<RecordInstance | null> {
    const held = this.held.get(recordId);
    if (held) return held;
    const rows = await this.run(
      this.handle
        .select(COLUMNS)
        .from(records)
        .where(and(eq(records.operationId, this.operationId), eq(records.id, recordId))),
    );
    if (rows.length === 0) return null;
    return (await this.holdAll(rows))[0];
  }

  /**
   * The record an activity runs on, held until the transaction ends (BOOKING
   * §8.4): a second activity on it waits here, then reads what the first saved.
   * Always read from the database, whatever was read earlier in the request.
   */
  async lockRecord(recordId: string): Promise<RecordInstance> {
    if (!this.transaction) throw new Error('A record is held only inside a run, and this request opened none');
    const rows = await this.run(
      this.handle
        .select(COLUMNS)
        .from(records)
        .where(and(eq(records.operationId, this.operationId), eq(records.id, recordId)))
        .for('update'),
    );
    if (rows.length === 0) {
      if (this.held.has(recordId) || this.readBefore.has(recordId)) this.deletedMeanwhile(recordId);
      throw new Error(`Record not found: ${recordId}`);
    }
    return (await this.holdAll(rows, true))[0];
  }

  /**
   * A type's every record. A script's record query does not come here — it is
   * `queryRecords` — but the engine's own paths still may.
   */
  async getRecordTypeData(typeId: string): Promise<RecordInstance[]> {
    const rows = await this.run(
      this.handle
        .select(COLUMNS)
        .from(records)
        .where(and(eq(records.operationId, this.operationId), eq(records.typeRef, typeId)))
        .orderBy(asc(records.id)),
    );
    return this.holdAll(rows);
  }

  /** Compared as text, as MemoryAdapter compares; a missing key never matches. */
  async getRecordsByField(typeId: string, fieldKey: string, value: string): Promise<RecordInstance[]> {
    const rows = await this.run(
      this.handle
        .select(COLUMNS)
        .from(records)
        .where(and(
          eq(records.operationId, this.operationId),
          eq(records.typeRef, typeId),
          sql`${records.customFields}->>${fieldKey} = ${value}`,
        ))
        .orderBy(asc(records.id)),
    );
    return this.holdAll(rows);
  }

  /**
   * A started run's files (FILES_AND_AUTOMATION_ENTRIES 3.2, 4.2): the values a
   * hook passes to `addActivity`, looked up in this operation and given their
   * attachments' details, exactly as the router does for a person's run.
   */
  fillSubmittedFiles(activity: ActivityDef, captured: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.run(fillSubmittedFiles(this.handle, this.operationId, activity, captured));
  }

  /**
   * One record query as one SQL statement (SERVER_DATA_LOADING §5), inside the
   * run's transaction when there is one, so it sees the run's own writes. At
   * most `maxRows + 1` rows come back; the evaluator raises the quota.
   *
   * A division by zero is the DSL's error, not a database fault (§5.3): inside
   * a transaction the statement runs under its own savepoint, so failing leaves
   * the run able to go on — an after hook that fails this way is recorded like
   * any other failing after hook.
   */
  async queryRecords(query: RecordQuery): Promise<RecordInstance[] | number> {
    const statement = recordQuerySql(query, this.operationId);
    const guarded = this.transaction !== null && canFailOnRows(query);
    const name = guarded ? `query_${++this.savepointSeq}` : null;
    if (name) await this.run(this.handle.execute(sql.raw(`SAVEPOINT ${name}`)));
    let result: unknown;
    try {
      result = await this.handle.execute(statement);
    } catch (err) {
      if (isDivisionByZero(err) && (name !== null || this.transaction === null)) {
        if (name) {
          await this.run(this.handle.execute(sql.raw(`ROLLBACK TO SAVEPOINT ${name}`)));
          await this.run(this.handle.execute(sql.raw(`RELEASE SAVEPOINT ${name}`)));
        }
        throw new Error('Division by zero');
      }
      throw this.failed(err);
    }
    if (name) await this.run(this.handle.execute(sql.raw(`RELEASE SAVEPOINT ${name}`)));
    const rows = (result as { rows: Record<string, unknown>[] }).rows;
    if (query.count) return Number(rows[0]?.n ?? 0);
    return this.holdAll(
      rows.map((row) => ({ id: row.id as string, typeRef: row.type_ref as string, customFields: parseJson(row.custom_fields) })),
      query.lock,
    );
  }

  async resolveDisplayLabel(fkRecordType: string, fkDisplayField: string | undefined, rawId: string): Promise<string> {
    if (!rawId) return '';
    let record: RecordInstance;
    try {
      record = await this.getRecord(rawId);
    } catch {
      return rawId;
    }
    if (record.typeRef !== fkRecordType || !fkDisplayField) return rawId;
    return String(record.customFields[fkDisplayField] ?? rawId);
  }

  // ── Writes, as they happen (ruling 10) ──────────────────────────────────────

  async buildRecord(typeId: string, customFields: Record<string, unknown>): Promise<RecordInstance> {
    const rt = this.recordType(typeId);
    const record = shapeNewRecord(rt, customFields);
    await this.checkUnique(rt, record.customFields, null);
    return record;
  }

  /** The primary key refuses a clashing id — ids are UUIDv7, so nothing reads to check. */
  async insertRecord(record: RecordInstance): Promise<void> {
    // Files are written as { id } (FILES_AND_AUTOMATION_ENTRIES 3.2); the held
    // record keeps their details.
    const stored = await this.storedForm(record.customFields);
    await this.run(
      this.handle.insert(records).values({
        operationId: this.operationId,
        id: record.id,
        typeRef: record.typeRef,
        customFields: stored,
        activityHistory: [],
        updatedAt: new Date(),
      }),
    );
    this.remember(record.id, null);
    this.held.set(record.id, record);
    this.written.created.add(record.id);
  }

  async createRecord(typeId: string, customFields: Record<string, unknown>): Promise<RecordInstance> {
    const record = await this.buildRecord(typeId, customFields);
    await this.insertRecord(record);
    return record;
  }

  async validateUpdate(recordId: string, fields: Record<string, unknown>): Promise<void> {
    const current = await this.getRecord(recordId);
    const rt = this.recordTypes.get(current.typeRef);
    for (const cf of rt?.custom_fields ?? []) {
      if (!(cf.key in fields)) continue;
      const newVal = String(fields[cf.key] ?? '').trim();
      if (cf.immutable && newVal !== String(current.customFields[cf.key] ?? '')) {
        throw new Error(`"${cf.key}" is immutable and cannot be changed`);
      }
    }
    if (rt) await this.checkUnique(rt, fields, recordId);
  }

  /** Only the fields given are written — `custom_fields || $changed`. */
  async updateRecord(recordId: string, fields: Record<string, unknown>): Promise<void> {
    await this.validateUpdate(recordId, fields);
    const current = await this.getRecord(recordId);
    const rt = this.recordTypes.get(current.typeRef);
    const changed = rt ? coerceFieldValues(rt, fields) : fields;
    const stored = await this.storedForm(changed);
    const updated = await this.run(
      this.handle
        .update(records)
        .set({
          customFields: sql`${records.customFields} || ${JSON.stringify(stored)}::jsonb`,
          updatedAt: new Date(),
        })
        .where(and(eq(records.operationId, this.operationId), eq(records.id, recordId)))
        .returning({ id: records.id }),
    );
    if (updated.length === 0) this.deletedMeanwhile(recordId);
    this.remember(recordId, current);
    Object.assign(current.customFields, changed);
    this.written.changed.add(recordId);
  }

  async deleteRecord(recordId: string): Promise<void> {
    const deleted = await this.run(
      this.handle
        .delete(records)
        .where(and(eq(records.operationId, this.operationId), eq(records.id, recordId)))
        .returning({ id: records.id }),
    );
    if (deleted.length === 0) this.deletedMeanwhile(recordId);
    this.remember(recordId, this.held.get(recordId) ?? null);
    this.held.delete(recordId);
    this.written.deleted.add(recordId);
  }

  /**
   * Append one history entry, its reporting rows and the attachments flip — **one
   * statement**, so a GET, which opens no transaction, writes it atomically.
   * The entry lands on the record only if the record is still there; if it is
   * not, nothing lands and the request fails (ruling 17).
   */
  async appendActivity(recordId: string, entry: ActivityHistoryEntry): Promise<void> {
    const appended = await this.run(appendHistoryEntry(this.handle, this.operationId, recordId, entry));
    if (appended === 0) this.deletedMeanwhile(recordId);
    const held = this.held.get(recordId);
    if (held) {
      this.remember(recordId, held);
      held.activityHistory = [...held.activityHistory, entry];
    }
    this.written.changed.add(recordId);
  }

  // ── Internals ───────────────────────────────────────────────────────────────

  private recordType(typeId: string): RecordTypeDef {
    const rt = this.recordTypes.get(typeId);
    if (!rt) throw new Error(`RecordType not found: ${typeId}`);
    return rt;
  }

  /** "Does another record already have this unique value?" — one query per unique field set. */
  private async checkUnique(rt: RecordTypeDef, fields: Record<string, unknown>, exceptId: string | null): Promise<void> {
    for (const { key, value } of uniqueValues(rt, fields)) {
      const clash = await this.run(
        this.handle
          .select({ one: sql<number>`1` })
          .from(records)
          .where(and(
            eq(records.operationId, this.operationId),
            eq(records.typeRef, rt.id),
            sql`${records.customFields}->>${key} = ${value}`,
            exceptId === null ? undefined : ne(records.id, exceptId),
          ))
          .limit(1),
      );
      if (clash.length > 0) throw new Error(`"${key}" must be unique — "${value}" already exists`);
    }
  }

  /**
   * Rows as held records, their files given their details first — one query of
   * attachments for all of them (FILES_AND_AUTOMATION_ENTRIES 3.3). A row already
   * held keeps the object it has — and, unless the rows are `locked`, what it
   * said when it was read. Locked rows are the latest, so it says that instead.
   */
  private async holdAll(rows: { id: string; typeRef: string; customFields: Record<string, unknown> }[], locked = false): Promise<RecordInstance[]> {
    const fresh = locked ? rows : rows.filter((row) => !this.held.has(row.id));
    const fields = await this.run(fillStoredFiles(this.handle, this.operationId, fresh.map((row) => row.customFields)));
    fresh.forEach((row, i) => {
      row.customFields = fields[i];
      const held = this.held.get(row.id);
      if (held) replaceFields(held, row.customFields);
    });
    return rows.map((row) => this.hold(row));
  }

  /**
   * Fields as the database stores them: every file as { id }, each naming a
   * row of this operation ("File not found" otherwise — the hook or run that
   * wrote it fails, the store is not at fault).
   */
  private async storedForm(fields: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { value, ids } = reduceFiles(fields);
    if (ids.size > 0) {
      const found = await this.run(loadFiles(this.handle, this.operationId, ids));
      const missing = [...ids].filter((id) => !found.has(id));
      if (missing.length > 0) throw new FileNotFoundError(missing);
    }
    return value;
  }

  /** The held object for a row — the one already held for its id, if any. */
  private hold(row: { id: string; typeRef: string; customFields: Record<string, unknown> }): RecordInstance {
    const held = this.held.get(row.id);
    if (held) return held;
    const record: RecordInstance = { id: row.id, typeRef: row.typeRef, customFields: row.customFields, activityHistory: [] };
    this.held.set(row.id, record);
    return record;
  }

  /** Before the open savepoint first changes a held record, note how it was. */
  private remember(recordId: string, record: RecordInstance | null): void {
    const log = this.undoLogs[this.undoLogs.length - 1];
    if (!log || log.before.has(recordId)) return;
    log.before.set(
      recordId,
      record ? { record, customFields: { ...record.customFields }, historyLength: record.activityHistory.length } : null,
    );
  }

  /** A savepoint rolled back: the held records say again what the database says. */
  private restore(log: UndoLog): void {
    for (const [id, before] of log.before) {
      if (before === null) {
        this.held.delete(id); // created inside the savepoint
        continue;
      }
      const { record, customFields, historyLength } = before;
      replaceFields(record, customFields);
      record.activityHistory = record.activityHistory.slice(0, historyLength);
      this.held.set(id, record); // deleted inside the savepoint comes back
    }
    this.written.created = log.counts.created;
    this.written.changed = log.counts.changed;
    this.written.deleted = log.counts.deleted;
  }

  private deletedMeanwhile(recordId: string): never {
    const error = new RecordDeletedMeanwhileError(recordId);
    this.fault ??= error;
    throw error;
  }

  /**
   * Every database call: a failure puts the store at fault (§4.2 — the whole
   * run rolls back). A file that is not this operation's is a refusal, not a
   * database failure: it fails the write that named it, as a record write's
   * check does (FILES_AND_AUTOMATION_ENTRIES 3.2).
   */
  private async run<T>(query: PromiseLike<T>): Promise<T> {
    try {
      return await query;
    } catch (err) {
      if (err instanceof FileNotFoundError) throw err;
      throw this.failed(err);
    }
  }

  /** A database call has failed: kept as the store's fault, and passed on in
   *  words anyone may read — a hook quotes them, an entry keeps them. */
  private failed(err: unknown): unknown {
    const failure = safeFailure(err);
    this.fault ??= failure;
    return failure;
  }
}

/**
 * Append one history entry to a record, with its reporting rows and the
 * attachments flip, in **one statement**; answers how many records it
 * landed on (0 when the record is gone). The entry's files are written as
 * `{ id }`, each naming a row of this operation ("File not found" otherwise),
 * and the flip turns exactly those rows `committed` — by id, compared as text,
 * limited to the operation (FILES_AND_AUTOMATION_ENTRIES 3.2, 3.5). The
 * reporting rows get the stored form, `<key>.id`. Every history entry is written
 * through here: an activity run's (`appendActivity`) and a Console change to
 * an operation's app (APPS_AND_INSTANCES §2.4), so both reach `rpt_activities`
 * the same way.
 */
export async function appendHistoryEntry(handle: DbOrTx, operationId: string, recordId: string, given: ActivityHistoryEntry): Promise<number> {
  const { value: capturedAttributes, ids } = reduceFiles(given.capturedAttributes);
  const entry: ActivityHistoryEntry = { ...given, capturedAttributes };
  if (ids.size > 0) {
    const found = await loadFiles(handle, operationId, ids);
    const missing = [...ids].filter((id) => !found.has(id));
    if (missing.length > 0) throw new FileNotFoundError(missing);
  }
  const fileIds = [...ids];
  // The activity's messages (EMAIL_SERVICE 1.3): saving the entry that holds
  // their ids makes them ready to send. A `failed` one stays failed.
  const held = entry.capturedAttributes.system_messages;
  const messageIds = Array.isArray(held) ? held.filter((id): id is string => typeof id === 'string') : [];
  const attributes = projectionAttributeRows(entry).map((row) => ({
    key: row.key,
    value: row.value,
    waive_desc: row.waiveDesc,
  }));
  const result = await handle.execute(sql`
    WITH appended AS (
      UPDATE records
      SET activity_history = activity_history || ${JSON.stringify([entry])}::jsonb, updated_at = now()
      WHERE operation_id = ${operationId} AND id = ${recordId}
      RETURNING id, type_ref
    ), activity_row AS (
      INSERT INTO rpt_activities (operation_id, record_id, record_type, activity_id, activity_name, author, ts)
      SELECT ${operationId}, appended.id, appended.type_ref, ${entry.activityId}, ${entry.activityName},
             ${entry.author ?? LEGACY_AUTHOR}, ${entry.timestamp}::timestamptz
      FROM appended
      RETURNING id
    ), attribute_rows AS (
      INSERT INTO rpt_attributes (activity_row_id, key, value, waive_desc)
      SELECT activity_row.id, a.key, a.value, a.waive_desc
      FROM activity_row, jsonb_to_recordset(${JSON.stringify(attributes)}::jsonb) AS a(key text, value text, waive_desc text)
    ), attachments_flip AS (
      UPDATE attachments SET status = 'committed'
      WHERE status = 'pending'
        AND operation_id = ${operationId}
        AND id::text IN (SELECT jsonb_array_elements_text(${JSON.stringify(fileIds)}::jsonb))
        AND EXISTS (SELECT 1 FROM appended)
    ), messages_flip AS (
      UPDATE messages SET status = 'ready'
      WHERE status = 'pending'
        AND operation_id = ${operationId}
        AND id::text IN (SELECT jsonb_array_elements_text(${JSON.stringify(messageIds)}::jsonb))
        AND EXISTS (SELECT 1 FROM appended)
    )
    SELECT count(*)::int AS appended FROM appended
  `);
  return Number((result as unknown as { rows: { appended: number }[] }).rows[0]?.appended ?? 0);
}

/** A held record's fields, changed in place: whoever holds the record sees them. */
function replaceFields(record: RecordInstance, fields: Record<string, unknown>): void {
  for (const key of Object.keys(record.customFields)) delete record.customFields[key];
  Object.assign(record.customFields, fields);
}

/** Postgres's division_by_zero, however the driver wraps it. */
function isDivisionByZero(err: unknown): boolean {
  for (let e = err as { code?: unknown; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
    if (e.code === '22012') return true;
  }
  return false;
}

/** A jsonb column from a raw statement — parsed already by node-postgres and PGlite, text on some paths. */
function parseJson(value: unknown): Record<string, unknown> {
  return (typeof value === 'string' ? JSON.parse(value) : value) as Record<string, unknown>;
}

// ── Reporting rows (moved from host.ts with write-back) ──────────────────────

/** rpt author for entries recorded before entries carried one (pre-auth data). */
const LEGACY_AUTHOR = 'demo';

function attributeValue(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/**
 * Reporting rows for one committed history entry (ARCHITECTURE.md "fully
 * normalized"): one rpt_activities row per run; one rpt_attributes row per
 * attribute. A waived attribute is the SAME row with value null and
 * waive_desc set; system-produced attributes (system_log, system_warnings)
 * are ordinary rows. Plain-object values (composite attributes: attr → item →
 * column; and file/photo descriptors: attr → field) flatten to one row per
 * leaf, keyed by the dotted path (`prelim_activities.access_permission.ok`,
 * `before_photo.hash`). Arrays (multi attributes) flatten with positional
 * segments (`site_photos.0.hash`, `tags.0`) — '.' is reserved in keys for
 * this, so queries stay uniform on the single text value column.
 */
function projectionAttributeRows(entry: ActivityHistoryEntry): { key: string; value: string | null; waiveDesc: string | null }[] {
  const waived = entry.waived ?? {};
  const rows: { key: string; value: string | null; waiveDesc: string | null }[] = [];
  const push = (key: string, value: unknown) => {
    if (key in waived) return; // emitted below as the waived row
    if (Array.isArray(value)) {
      value.forEach((item, i) => push(`${key}.${i}`, item));
      return;
    }
    if (value !== null && typeof value === 'object') {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) push(`${key}.${k}`, v);
      return;
    }
    rows.push({ key, value: attributeValue(value), waiveDesc: null });
  };
  for (const [key, value] of Object.entries(entry.capturedAttributes)) {
    push(key, value);
  }
  for (const [key, reason] of Object.entries(waived)) {
    rows.push({ key, value: null, waiveDesc: reason });
  }
  if (entry.warnings && entry.warnings.length > 0) {
    rows.push({ key: 'system_warnings', value: JSON.stringify(entry.warnings), waiveDesc: null });
  }
  return rows;
}
