import type { VisibilityLevel } from "@west-wiki/contract";

import type { NewEntry, StoredFact } from "../log/event-log.js";
import { definitionOf } from "../registry/registry.js";
import { isWider } from "../visibility/visibility.js";
import type { BatchEntities, BatchEntity } from "./batch-entities.js";
import { reject } from "./batch-rejected-error.js";
import { checkAuthority } from "./check-permitted.js";
import type { ParsedBatch, ParsedRetraction } from "./parse-batch.js";

/** Check a retraction against its subject, and derive what it is recorded with. */
export async function resolveRetraction(
  batch: ParsedBatch,
  entry: ParsedRetraction,
  entities: BatchEntities,
  entryIndex: number,
): Promise<Omit<Extract<NewEntry, { kind: "FactRetracted" }>, "entryId">> {
  const subject = await entities.findSubject(entry.subject, entryIndex);
  const facts = entry.supersedes.map((id) => takeBack(batch, id, subject, entryIndex));
  return {
    kind: "FactRetracted",
    entityId: subject.id,
    entityType: subject.type,
    effect: { supersedes: entry.supersedes },
    ...deriveVisibility(facts, subject),
    veracity: "CANON",
    llmInvolved: false,
  };
}

/** Check that one fact may be retracted, and take it out of what is in force. */
function takeBack(
  batch: ParsedBatch,
  entryId: string,
  subject: BatchEntity,
  entryIndex: number,
): StoredFact {
  const fact = subject.visible.get(entryId);
  if (fact === undefined) {
    // Said of a hidden entry too, so that the refusal does not reveal it.
    return reject("INVALID_ENTRY", `${entryId} is not an entry about ${subject.id}`, entryIndex);
  }
  if (fact.kind !== "FactAsserted") {
    return reject("INVALID_ENTRY", `${entryId} is not a fact that was asserted`, entryIndex);
  }
  const definition = definitionOf(fact.factType);
  checkAuthority(batch, definition, subject, entryIndex);
  const position = subject.current.findIndex((current) => current.entryId === entryId);
  if (position === -1) {
    reject("INVALID_ENTRY", `${entryId} has already been retracted`, entryIndex);
  }
  subject.current.splice(position, 1);
  if (definition.required && !subject.current.some(({ factType }) => factType === fact.factType)) {
    const message = `${entryId} is the only ${fact.factType} of ${subject.id}, which must have one`;
    reject("INVALID_ENTRY", message, entryIndex);
  }
  return fact;
}

/** The widest effect, so all who saw a fact see it go; the narrowest detail, so no more is said. */
function deriveVisibility(facts: StoredFact[], { owner }: BatchEntity) {
  const widest = (a: VisibilityLevel, b: VisibilityLevel) => (isWider(b, a, owner) ? b : a);
  const narrowest = (a: VisibilityLevel, b: VisibilityLevel) => (isWider(a, b, owner) ? b : a);
  const effectVisibility = facts.map((fact) => fact.effectVisibility).reduce(widest);
  const detailVisibility = facts
    .map((fact) => fact.detailVisibility)
    .reduce(narrowest, effectVisibility);
  return { effectVisibility, detailVisibility };
}
