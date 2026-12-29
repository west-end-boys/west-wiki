import { randomUUID } from "node:crypto";

import type { AppendBatchResult, EntityId } from "@west-wiki/contract";

import type { EventLog, NewEntry, StoredBatch } from "../log/event-log.js";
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
import {
  type ParsedBatch,
  type ParsedCreation,
  type ParsedEntry,
  type ParsedFact,
  parseBatch,
} from "./parse-batch.js";
import { resolveRetraction } from "./resolve-retraction.js";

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
    const entities = new BatchEntities(tx, { kind: "viewer", ...batch.actor });
    checkSource(batch);
    const entries = await resolveEntries(batch, entities);
    await entities.checkVersions(batch.expectedVersions);
    const { actor, source } = batch;
    const stored = await tx.append({ idempotencyKey, requestHash, actor, source }, entries);
    const result: AppendBatchResult = {
      entries: stored.map(({ entryId, position }) => ({ entryId, position })),
      versions: entities.versionsAfter(stored),
      created: entities.ids,
    };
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
    entries.push(await resolveEntry(batch, entry, entities, index));
  }
  entities.checkRequiredFacts();
  return entries;
}

async function resolveEntry(
  batch: ParsedBatch,
  entry: ParsedEntry,
  entities: BatchEntities,
  index: number,
): Promise<NewEntry> {
  switch (entry.kind) {
    case "EntityCreated":
      return resolveCreation(batch, entry, entities, index);
    case "FactAsserted":
      return resolveFact(batch, entry, entities, index);
    case "FactRetracted":
      return { entryId: newEntryId(), ...(await resolveRetraction(batch, entry, entities, index)) };
  }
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
  checkAuthority(batch, definition, subject, index);
  await checkReferences(entry, entities, index);
  checkVisibility(entry, subject, index);
  const entryId = newEntryId();
  const { effectVisibility } = entry;
  subject.current.push({ entryId, factType: definition.factType, effectVisibility });
  return {
    kind: "FactAsserted",
    entryId,
    entityId: subject.id,
    entityType: subject.type,
    factType: definition.factType,
    factTypeVersion: definition.version,
    effect: entry.effect,
    ...(entry.detail !== undefined && { detail: entry.detail }),
    effectVisibility,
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
