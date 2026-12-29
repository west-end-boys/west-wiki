import { randomUUID } from "node:crypto";

import type { EntityId, EntityType, SourceType, Subject } from "@west-wiki/contract";

import type { LogTransaction } from "../log/event-log.js";
import { FACT_TYPES } from "../registry/registry.js";
import { reject } from "./batch-rejected-error.js";
import type { ParsedCreation } from "./parse-batch.js";

const CREATED_BY: Record<EntityType, SourceType> = {
  character: "APP_WORKFLOW",
  location: "IMPORT",
  region: "IMPORT",
};

interface NewEntity {
  id: EntityId;
  type: EntityType;
  entryIndex: number;
  factTypes: Set<string>;
}

/**
 * The entities a batch can name: those already recorded, and those its earlier
 * entries have created.
 */
export class BatchEntities {
  private readonly created = new Map<EntityId, NewEntity>();
  private readonly localRefs = new Map<string, EntityId>();

  constructor(
    private readonly tx: LogTransaction,
    private readonly source: SourceType,
  ) {}

  /** The id given to each batch-local reference. */
  get ids(): Record<string, EntityId> {
    return Object.fromEntries(this.localRefs);
  }

  async create(entry: ParsedCreation, entryIndex: number): Promise<EntityId> {
    const { entityType: type, localRef } = entry;
    if (this.source !== CREATED_BY[type]) {
      reject("NOT_AUTHORIZED", `${this.source} may not create a ${type}`, entryIndex);
    }
    if (localRef !== undefined && this.localRefs.has(localRef)) {
      reject("INVALID_ENTRY", `localRef ${localRef} is already used in this batch`, entryIndex);
    }
    const id = entry.entityId ?? `${type}-${randomUUID()}`;
    if ((await this.typeOf(id)) !== undefined) {
      reject("INVALID_ENTRY", `entityId ${id} is already in use`, entryIndex);
    }
    this.created.set(id, { id, type, entryIndex, factTypes: new Set() });
    if (localRef !== undefined) this.localRefs.set(localRef, id);
    return id;
  }

  async findSubject(
    subject: Subject,
    entryIndex: number,
  ): Promise<{ id: EntityId; type: EntityType }> {
    const id = "id" in subject ? subject.id : this.localRefs.get(subject.localRef);
    const type = id === undefined ? undefined : await this.typeOf(id);
    if (id === undefined || type === undefined) {
      const name = "id" in subject ? subject.id : subject.localRef;
      return reject("UNKNOWN_ENTITY", `There is no entity ${name}`, entryIndex);
    }
    return { id, type };
  }

  async typeOf(id: EntityId): Promise<EntityType | undefined> {
    const created = this.created.get(id);
    if (created !== undefined) return created.type;
    const [first] = await this.tx.readEntity(id);
    return first?.entityType;
  }

  noteFact(id: EntityId, factType: string): void {
    this.created.get(id)?.factTypes.add(factType);
  }

  /** Refuse the batch if an entity it creates lacks a fact every such entity must have. */
  checkRequiredFacts(): void {
    for (const { id, type, entryIndex, factTypes } of this.created.values()) {
      const missing = FACT_TYPES.find(
        ({ factType, required, subject }) =>
          required && subject === type && !factTypes.has(factType),
      );
      if (missing !== undefined) {
        reject("INVALID_ENTRY", `${id} is created without a ${missing.factType}`, entryIndex);
      }
    }
  }
}
