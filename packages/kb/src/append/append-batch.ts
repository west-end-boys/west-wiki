import { randomUUID } from "node:crypto";

import type { AppendBatchResult, EntityId } from "@west-wiki/contract";

import type {
  EventLog,
  NewEntry,
  StoredBatch,
  StoredEntry,
} from "../log/event-log.js";
import { parseObject, parseText } from "../registry/parse.js";
import { BatchEntities } from "./batch-entities.js";
import { reject, rejectingInvalid } from "./batch-rejected-error.js";
import {
  checkAuthority,
  checkMayCreate,
  checkSource,
  checkVisibility,
} from "./check-permitted.js";
import { hashRequest } from "./hash-request.js";
import { type ParsedBatch, type ParsedCreation, type ParsedFact, parseBatch } from "./parse-batch.js";

export interface AppendOutcome {
  /** The batch had been recorded before, and this is the result it got then. */
  repeated: boolean;
  result: AppendBatchResult;
}

/**
 * Record a batch whole, or throw a BatchRejectedError and record none of it.
 * The request is untrusted. doc/kb/ARCHITECTURE.md, The append path, gives the
 * order of the checks.
 */
export async function appendBatch(log: EventLog, request: unknown): Promise<AppendOutcome> {
  const fields = rejectingInvalid(() => parseObject(request, "batch"));
  const idempotencyKey = rejectingInvalid(() => parseText(fields.idempotencyKey, "idempotencyKey"));
  const requestHash = hashRequest(fields);

  return log.transact(async (tx) => {
    const previous = await tx.findBatch(idempotencyKey);
    if (previous !== null) return repeat(previous, requestHash);

    const batch = parseBatch(fields);
    const entities = new BatchEntities(tx, batch.actor);
    checkSource(batch);
    const entries = await resolveEntries(batch, entities);
    const { actor, source } = batch;
    const stored = await tx.append({ idempotencyKey, requestHash, actor, source }, entries);
    const result = describeResult(stored, entities.ids);
    await tx.saveResult(idempotencyKey, result);
    return { repeated: false, result };
  });
}

function repeat(previous: StoredBatch, requestHash: string): AppendOutcome {
  if (previous.requestHash !== requestHash) {
    reject("IDEMPOTENCY_MISMATCH", "This idempotency key was used for a different batch");
  }
  if (previous.result === null) throw new Error("A recorded batch has no saved result");
  return { repeated: true, result: previous.result };
}

async function resolveEntries(batch: ParsedBatch, entities: BatchEntities): Promise<NewEntry[]> {
  const entries: NewEntry[] = [];
  for (const [index, entry] of batch.entries.entries()) {
    entries.push(
      entry.kind === "EntityCreated"
        ? await resolveCreation(batch, entry, entities, index)
        : await resolveFact(batch, entry, entities, index),
    );
  }
  entities.checkRequiredFacts();
  return entries;
}

async function resolveCreation(
  batch: ParsedBatch,
  entry: ParsedCreation,
  entities: BatchEntities,
  index: number,
): Promise<NewEntry> {
  checkMayCreate(batch.source, entry.entityType, index);
  return {
    kind: "EntityCreated",
    entryId: newEntryId(),
    entityId: await entities.create(entry, index),
    entityType: entry.entityType,
    effect: entry.effect,
    effectVisibility: "PUBLIC",
    detailVisibility: "OWNER",
    veracity: "CANON",
    llmInvolved: false,
  };
}

async function resolveFact(
  batch: ParsedBatch,
  entry: ParsedFact,
  entities: BatchEntities,
  index: number,
): Promise<NewEntry> {
  const { definition } = entry;
  const subject = await entities.findSubject(entry.subject, index);
  if (definition.subject !== "any" && definition.subject !== subject.type) {
    const message = `${definition.factType} is about a ${definition.subject}, not a ${subject.type}`;
    reject("INVALID_ENTRY", message, index);
  }
  checkAuthority(batch, entry, subject, index);
  await checkReferences(entry, entities, index);
  checkVisibility(entry, subject, index);
  entities.noteFact(subject, definition.factType, entry.effectVisibility);
  return {
    kind: "FactAsserted",
    entryId: newEntryId(),
    entityId: subject.id,
    entityType: subject.type,
    factType: definition.factType,
    factTypeVersion: definition.version,
    effect: entry.effect,
    ...(entry.detail !== undefined && { detail: entry.detail }),
    effectVisibility: entry.effectVisibility,
    detailVisibility: entry.detailVisibility,
    veracity: "CANON",
    llmInvolved: entry.llmInvolved,
  };
}

async function checkReferences(
  { definition, effect }: ParsedFact,
  entities: BatchEntities,
  index: number,
): Promise<void> {
  for (const [field, type] of Object.entries(definition.references)) {
    const id = effect[field] as EntityId;
    if ((await entities.find(id))?.type !== type) {
      reject("INVALID_ENTRY", `${field} ${id} is not a ${type}`, index);
    }
  }
}

const newEntryId = () => `entry-${randomUUID()}`;

function describeResult(
  stored: StoredEntry[],
  created: Record<string, EntityId>,
): AppendBatchResult {
  return {
    entries: stored.map(({ entryId, position }) => ({ entryId, position })),
    // Positions rise, so the last one about an entity is the one kept.
    versions: Object.fromEntries(stored.map(({ entityId, position }) => [entityId, position])),
    created,
  };
}
