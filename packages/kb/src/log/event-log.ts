import type {
  Actor,
  AppendBatchResult,
  EntityId,
  EntityType,
  EntryId,
  FactType,
  Source,
  Veracity,
  VisibilityLevel,
} from "@west-wiki/contract";

/** What a batch records besides its entries. The log supplies the time. */
export interface NewBatch {
  idempotencyKey: string;
  /** Tells a repeat of the same request from a different one reusing its key. */
  requestHash: string;
  actor: Actor;
  source: Source;
}

export interface StoredBatch {
  requestHash: string;
  /** Null until `saveResult` is called. */
  result: AppendBatchResult | null;
}

interface NewEntryBase {
  entryId: EntryId;
  entityId: EntityId;
  entityType: EntityType;
  effect: Record<string, unknown>;
  detail?: Record<string, unknown>;
  effectVisibility: VisibilityLevel;
  detailVisibility: VisibilityLevel;
  veracity: Veracity;
  llmInvolved: boolean;
}

export type NewEntry =
  | (NewEntryBase & { kind: "EntityCreated" })
  | (NewEntryBase & {
      kind: "FactAsserted";
      factType: FactType;
      factTypeVersion: number;
      /** Reserved for ADR 007; nothing sets it yet (#160). */
      effectiveFrom?: string;
    })
  | (NewEntryBase & { kind: "FactRetracted"; effect: { supersedes: EntryId[] } });

export type StoredEntry = NewEntry & {
  position: number;
  actor: Actor;
  source: Source;
  /** ISO 8601, UTC. */
  recordedAt: string;
  /** The retraction that superseded this entry, if one has. */
  supersededBy: EntryId | null;
};

/**
 * The KB's storage port (KB ADR 001). doc/kb/SPECS.md, Storage port, lists what
 * an implementation must guarantee; `describeEventLogContract` checks it.
 */
export interface EventLog {
  /**
   * Run `work` in one transaction, rolling back if it rejects. Transactions
   * never interleave, and reads outside one wait for it to finish - so `work`
   * must read through `tx`. Calling the log itself from inside would wait for
   * its own transaction forever.
   */
  transact<T>(work: (tx: LogTransaction) => Promise<T>): Promise<T>;
  /** Entries about one entity, in position order. */
  readEntity(entityId: EntityId): Promise<StoredEntry[]>;
  /** Entries about every entity of a type, in position order. */
  readEntitiesOfType(entityType: EntityType): Promise<StoredEntry[]>;
  close(): Promise<void>;
}

/** Usable only until the work it was given to settles. */
export interface LogTransaction {
  findBatch(idempotencyKey: string): Promise<StoredBatch | null>;
  readEntity(entityId: EntityId): Promise<StoredEntry[]>;
  readEntry(entryId: EntryId): Promise<StoredEntry | null>;
  /** Assigns positions in the order given, and marks what a retraction supersedes. */
  append(batch: NewBatch, entries: NewEntry[]): Promise<StoredEntry[]>;
  /** Keep the result a repeat of this batch will be given. Once per batch. */
  saveResult(idempotencyKey: string, result: AppendBatchResult): Promise<void>;
}

export type StoredFact = Extract<StoredEntry, { kind: "FactAsserted" }>;

/** The assertions among these entries that nothing has superseded. */
export function factsInForce(entries: readonly StoredEntry[]): StoredFact[] {
  return entries.filter(
    (entry): entry is StoredFact => entry.kind === "FactAsserted" && entry.supersededBy === null,
  );
}
