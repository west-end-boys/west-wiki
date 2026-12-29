import { randomUUID } from "node:crypto";

import type {
  EntityId,
  EntityType,
  FactType,
  ReadContext,
  Subject,
  UserId,
  VisibilityLevel,
} from "@west-wiki/contract";

import type { LogTransaction, StoredEntry } from "../log/event-log.js";
import { FACT_TYPES } from "../registry/registry.js";
import {
  canDiscover,
  canSee,
  discoverabilityOf,
  isWider,
  ownerOf,
} from "../visibility/visibility.js";
import { BatchRejectedError, reject } from "./batch-rejected-error.js";
import type { ParsedCreation } from "./parse-batch.js";

/** What the checks on a batch need to know about an entity it names. */
export interface BatchEntity {
  id: EntityId;
  type: EntityType;
  owner: UserId | undefined;
  /** The widest effect visibility in force for each fact type it has. */
  widest: Map<FactType, VisibilityLevel>;
  /** Decided when the batch arrived; an entity the batch creates is known to it. */
  discoverable: boolean;
  /** The latest entry about it that the actor may see: 0 until there is one. */
  version: number;
  /** Which entry created it, if this batch did. */
  createdAt?: number;
}

/**
 * The entities a batch can name: those already recorded, and those its earlier
 * entries have created.
 */
export class BatchEntities {
  private readonly known = new Map<EntityId, BatchEntity>();
  private readonly localRefs = new Map<string, EntityId>();

  constructor(
    private readonly tx: LogTransaction,
    /** The batch's actor, as a reader: they may not learn more by writing. */
    private readonly viewer: ReadContext,
  ) {}

  /** The id given to each batch-local reference. */
  get ids(): Record<string, EntityId> {
    return Object.fromEntries(this.localRefs);
  }

  async create(entry: ParsedCreation, entryIndex: number): Promise<EntityId> {
    const { entityType: type, localRef } = entry;
    if (localRef !== undefined && this.localRefs.has(localRef)) {
      reject("INVALID_ENTRY", `localRef ${localRef} is already used in this batch`, entryIndex);
    }
    const id = entry.entityId ?? `${type}-${randomUUID()}`;
    if ((await this.find(id)) !== undefined) {
      reject("INVALID_ENTRY", `entityId ${id} is already in use`, entryIndex);
    }
    this.known.set(id, {
      id,
      type,
      owner: entry.effect.ownerUserId as UserId | undefined,
      widest: new Map(),
      discoverable: true,
      version: 0,
      createdAt: entryIndex,
    });
    if (localRef !== undefined) this.localRefs.set(localRef, id);
    return id;
  }

  /** An entity the batch names. One the actor cannot discover is as good as missing. */
  async findSubject(subject: Subject, entryIndex?: number): Promise<BatchEntity> {
    const id = "id" in subject ? subject.id : this.localRefs.get(subject.localRef);
    const entity = id === undefined ? undefined : await this.find(id);
    if (entity === undefined || !entity.discoverable) {
      const name = "id" in subject ? subject.id : subject.localRef;
      return reject("UNKNOWN_ENTITY", `There is no entity ${name}`, entryIndex);
    }
    return entity;
  }

  /** Any entity, whether or not the actor can discover it. */
  async find(id: EntityId): Promise<BatchEntity | undefined> {
    const known = this.known.get(id);
    if (known !== undefined) return known;
    const loaded = await this.load(id);
    if (loaded !== undefined) this.known.set(id, loaded);
    return loaded;
  }

  /** Take account of a fact this batch is about to record. */
  noteFact(entity: BatchEntity, factType: FactType, visibility: VisibilityLevel): void {
    const widest = entity.widest.get(factType);
    if (widest === undefined || isWider(visibility, widest, entity.owner)) {
      entity.widest.set(factType, visibility);
    }
  }

  /** Refuse the batch if an entity it creates lacks a fact every such entity must have. */
  checkRequiredFacts(): void {
    for (const { id, type, createdAt, widest } of this.known.values()) {
      if (createdAt === undefined) continue;
      const missing = FACT_TYPES.find(
        ({ factType, required, subject }) => required && subject === type && !widest.has(factType),
      );
      if (missing !== undefined) {
        reject("INVALID_ENTRY", `${id} is created without a ${missing.factType}`, createdAt);
      }
    }
  }

  /** Refuse the batch if the actor could have seen a change since a version they expect. */
  async checkVersions(expected: Record<EntityId, number>): Promise<void> {
    for (const [entityId, expectedVersion] of Object.entries(expected)) {
      const { version: actualVersion } = await this.findSubject({ id: entityId });
      if (actualVersion <= expectedVersion) continue;
      throw new BatchRejectedError({
        reason: "VERSION_CONFLICT",
        message: `${entityId} has changed since version ${expectedVersion}`,
        details: { entityId, expectedVersion, actualVersion },
      });
    }
  }

  /** Each entity's version once these entries, the batch's own, are recorded. */
  versionsAfter(stored: readonly StoredEntry[]): Record<EntityId, number> {
    const versions: Record<EntityId, number> = {};
    for (const entry of stored) {
      const entity = this.known.get(entry.entityId);
      if (entity === undefined) continue;
      this.advance(entity, [entry]);
      versions[entity.id] = entity.version;
    }
    return versions;
  }

  /** Move an entity's version on to the last of these entries the actor may see. */
  private advance(entity: BatchEntity, entries: readonly StoredEntry[]): void {
    for (const { effectVisibility, position } of entries) {
      if (canSee(this.viewer, effectVisibility, entity.owner)) entity.version = position;
    }
  }

  private async load(id: EntityId): Promise<BatchEntity | undefined> {
    const entries = await this.tx.readEntity(id);
    const [first] = entries;
    if (first === undefined) return undefined;
    const owner = ownerOf(entries);
    const entity: BatchEntity = {
      id,
      type: first.entityType,
      owner,
      widest: new Map(),
      discoverable: canDiscover(this.viewer, discoverabilityOf(entries), owner),
      version: 0,
    };
    this.advance(entity, entries);
    for (const entry of entries) {
      if (entry.kind !== "FactAsserted" || entry.supersededBy !== null) continue;
      this.noteFact(entity, entry.factType, entry.effectVisibility);
    }
    return entity;
  }
}
