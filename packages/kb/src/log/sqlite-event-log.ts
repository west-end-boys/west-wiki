import type { DatabaseSync } from "node:sqlite";

import type { AppendBatchResult, EntityId, EntityType, EntryId } from "@west-wiki/contract";

import type {
  EventLog,
  LogTransaction,
  NewBatch,
  NewEntry,
  StoredBatch,
  StoredEntry,
} from "./event-log.js";
import { openKbDatabase } from "./sqlite-database.js";

export interface SqliteEventLogOptions {
  now?: () => Date;
}

interface EntryRow {
  position: number;
  entry_id: string;
  kind: string;
  entity_id: string;
  entity_type: string;
  fact_type: string | null;
  fact_type_version: number | null;
  effect: string;
  detail: string | null;
  effect_visibility: string;
  detail_visibility: string;
  veracity: string;
  llm_involved: number;
  effective_from: string | null;
  actor_user_id: string;
  actor_tier: string;
  source_type: string;
  source_ref: string | null;
  recorded_at: string;
  superseded_by: string | null;
}

const SELECT_ENTRIES = `
  SELECT entries.*, batches.actor_user_id, batches.actor_tier, batches.source_type,
         batches.source_ref, batches.recorded_at, retractions.entry_id AS superseded_by
  FROM entries
  JOIN batches ON batches.batch_id = entries.batch_id
  LEFT JOIN supersessions ON supersessions.superseded_position = entries.position
  LEFT JOIN entries AS retractions ON retractions.position = supersessions.retraction_position`;

/** Open the log stored in the file at `path`, or ":memory:" for a throwaway one. */
export function openSqliteEventLog(path: string, options: SqliteEventLogOptions = {}): EventLog {
  return new SqliteEventLog(openKbDatabase(path), options.now ?? (() => new Date()));
}

/**
 * EventLog in SQLite (KB ADR 001). There is one connection and the port is
 * asynchronous, so everything takes its turn in a queue: otherwise a second
 * caller's statements would land inside the first one's open transaction.
 */
class SqliteEventLog implements EventLog {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => Date,
  ) {}

  transact<T>(work: (tx: LogTransaction) => Promise<T>): Promise<T> {
    return this.inTurn(async () => {
      const tx = new SqliteLogTransaction(this.db, this.now);
      this.db.exec("BEGIN IMMEDIATE");
      try {
        const result = await work(tx);
        this.db.exec("COMMIT");
        return result;
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      } finally {
        tx.end();
      }
    });
  }

  readEntity(entityId: EntityId): Promise<StoredEntry[]> {
    return this.inTurn(async () => selectEntity(this.db, entityId));
  }

  readEntitiesOfType(entityType: EntityType): Promise<StoredEntry[]> {
    return this.inTurn(async () =>
      this.db
        .prepare(`${SELECT_ENTRIES} WHERE entries.entity_type = ? ORDER BY entries.position`)
        .all(entityType)
        .map(toStoredEntry),
    );
  }

  close(): Promise<void> {
    return this.inTurn(async () => this.db.close());
  }

  /** Run `work` once everything asked for earlier has settled, however it settled. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.queue.then(work);
    this.queue = turn.catch(() => undefined);
    return turn;
  }
}

class SqliteLogTransaction implements LogTransaction {
  private over = false;

  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => Date,
  ) {}

  end(): void {
    this.over = true;
  }

  async findBatch(idempotencyKey: string): Promise<StoredBatch | null> {
    const row = this.open()
      .prepare(
        `SELECT request_hash, result FROM batches
         LEFT JOIN batch_results USING (batch_id) WHERE idempotency_key = ?`,
      )
      .get(idempotencyKey) as { request_hash: string; result: string | null } | undefined;
    if (row === undefined) return null;
    return {
      requestHash: row.request_hash,
      result: row.result === null ? null : (JSON.parse(row.result) as AppendBatchResult),
    };
  }

  async readEntity(entityId: EntityId): Promise<StoredEntry[]> {
    return selectEntity(this.open(), entityId);
  }

  async readEntry(entryId: EntryId): Promise<StoredEntry | null> {
    return selectEntry(this.open(), entryId);
  }

  async append(batch: NewBatch, entries: NewEntry[]): Promise<StoredEntry[]> {
    const db = this.open();
    const batchId = this.insertBatch(batch);
    for (const entry of entries) this.insertEntry(batchId, entry);
    return db
      .prepare(`${SELECT_ENTRIES} WHERE entries.batch_id = ? ORDER BY entries.position`)
      .all(batchId)
      .map(toStoredEntry);
  }

  async saveResult(idempotencyKey: string, result: AppendBatchResult): Promise<void> {
    const { changes } = this.open()
      .prepare(
        `INSERT INTO batch_results (batch_id, result)
         SELECT batch_id, ? FROM batches WHERE idempotency_key = ?`,
      )
      .run(JSON.stringify(result), idempotencyKey);
    if (Number(changes) === 0) throw new Error(`No batch has the idempotency key ${idempotencyKey}`);
  }

  private open(): DatabaseSync {
    if (this.over) throw new Error("This log transaction is over");
    return this.db;
  }

  private insertBatch(batch: NewBatch): number | bigint {
    const { actor, source } = batch;
    return this.db
      .prepare(
        `INSERT INTO batches (idempotency_key, request_hash, actor_user_id, actor_tier,
                              source_type, source_ref, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        batch.idempotencyKey,
        batch.requestHash,
        actor.userId,
        actor.tier,
        source.type,
        "ref" in source ? source.ref : null,
        this.recordedAt(),
      ).lastInsertRowid;
  }

  /** Now, or the last batch's time if the clock has gone back (ISO times sort as text). */
  private recordedAt(): string {
    const now = this.now().toISOString();
    const last = this.db
      .prepare("SELECT recorded_at FROM batches ORDER BY batch_id DESC LIMIT 1")
      .get() as { recorded_at: string } | undefined;
    return last !== undefined && last.recorded_at > now ? last.recorded_at : now;
  }

  private insertEntry(batchId: number | bigint, entry: NewEntry): void {
    const fact = entry.kind === "FactAsserted" ? entry : undefined;
    const position = this.db
      .prepare(
        `INSERT INTO entries (entry_id, batch_id, kind, entity_id, entity_type, fact_type,
                              fact_type_version, effect, detail, effect_visibility,
                              detail_visibility, veracity, llm_involved, effective_from)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.entryId,
        batchId,
        entry.kind,
        entry.entityId,
        entry.entityType,
        fact?.factType ?? null,
        fact?.factTypeVersion ?? null,
        JSON.stringify(entry.effect),
        entry.detail === undefined ? null : JSON.stringify(entry.detail),
        entry.effectVisibility,
        entry.detailVisibility,
        entry.veracity,
        entry.llmInvolved ? 1 : 0,
        fact?.effectiveFrom ?? null,
      ).lastInsertRowid;
    if (entry.kind !== "FactRetracted") return;
    for (const entryId of entry.effect.supersedes) this.supersede(entryId, position);
  }

  private supersede(entryId: EntryId, retractionPosition: number | bigint): void {
    const superseded = selectEntry(this.db, entryId);
    if (superseded === null) throw new Error(`No entry ${entryId} to supersede`);
    this.db
      .prepare("INSERT INTO supersessions (superseded_position, retraction_position) VALUES (?, ?)")
      .run(superseded.position, retractionPosition);
  }
}

function selectEntity(db: DatabaseSync, entityId: EntityId): StoredEntry[] {
  return db
    .prepare(`${SELECT_ENTRIES} WHERE entries.entity_id = ? ORDER BY entries.position`)
    .all(entityId)
    .map(toStoredEntry);
}

function selectEntry(db: DatabaseSync, entryId: EntryId): StoredEntry | null {
  const row = db.prepare(`${SELECT_ENTRIES} WHERE entries.entry_id = ?`).get(entryId);
  return row === undefined ? null : toStoredEntry(row);
}

/** Rows are trusted: only this file writes them, from the same types. */
function toStoredEntry(raw: unknown): StoredEntry {
  const row = raw as EntryRow;
  return {
    kind: row.kind,
    entryId: row.entry_id,
    entityId: row.entity_id,
    entityType: row.entity_type,
    ...(row.fact_type !== null && {
      factType: row.fact_type,
      factTypeVersion: row.fact_type_version,
    }),
    ...(row.effective_from !== null && { effectiveFrom: row.effective_from }),
    effect: JSON.parse(row.effect),
    ...(row.detail !== null && { detail: JSON.parse(row.detail) }),
    effectVisibility: row.effect_visibility,
    detailVisibility: row.detail_visibility,
    veracity: row.veracity,
    llmInvolved: row.llm_involved === 1,
    position: row.position,
    actor: { userId: row.actor_user_id, tier: row.actor_tier },
    source: { type: row.source_type, ...(row.source_ref !== null && { ref: row.source_ref }) },
    recordedAt: row.recorded_at,
    supersededBy: row.superseded_by,
  } as StoredEntry;
}
