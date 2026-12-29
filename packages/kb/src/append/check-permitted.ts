/** Who may write what, and at which visibility. */
import type { Actor, EntityType, Source, SourceType } from "@west-wiki/contract";

import type { AnyFactTypeDefinition } from "../registry/fact-type.js";
import { isAtLeast, isWider } from "../visibility/visibility.js";
import { type BatchEntity, widestInForce } from "./batch-entities.js";
import { reject } from "./batch-rejected-error.js";
import type { ParsedBatch, ParsedFact } from "./parse-batch.js";

const CREATED_BY: Record<EntityType, SourceType> = {
  character: "APP_WORKFLOW",
  location: "IMPORT",
  region: "IMPORT",
};

/** doc/kb/SPECS.md, Authority: what holds for a whole batch, whatever its entries are about. */
export function checkSource({ actor, source }: ParsedBatch): void {
  const refusal = refuseSource(actor, source);
  if (refusal !== undefined) reject("NOT_AUTHORIZED", refusal);
}

function refuseSource({ tier }: Actor, { type }: Source): string | undefined {
  switch (type) {
    case "APP_WORKFLOW": // The application has already validated the change.
    case "PLAYER_SUBMISSION": // Depends on each entry's subject: see checkAuthority.
      return undefined;
    case "GM_ACTION":
      return isAtLeast(tier, "GM") ? undefined : "GM_ACTION needs a GM or above";
    case "IMPORT":
      return isAtLeast(tier, "ADMINISTRATOR") ? undefined : "IMPORT needs an administrator";
    case "EXPEDITION_REPORT":
      return "EXPEDITION_REPORT is not accepted yet";
  }
}

export function checkMayCreate(source: Source, type: EntityType, entryIndex: number): void {
  if (source.type !== CREATED_BY[type]) {
    reject("NOT_AUTHORIZED", `${source.type} may not create a ${type}`, entryIndex);
  }
}

export function checkAuthority(
  { actor, source }: ParsedBatch,
  definition: AnyFactTypeDefinition,
  subject: BatchEntity,
  entryIndex: number,
): void {
  if (!definition.assertedBy.includes(source.type)) {
    const message = `${source.type} may not assert ${definition.factType}`;
    reject("NOT_AUTHORIZED", message, entryIndex);
  }
  if (source.type === "PLAYER_SUBMISSION" && subject.owner !== actor.userId) {
    reject("NOT_AUTHORIZED", `${subject.id} belongs to someone else`, entryIndex);
  }
}

/** doc/kb/SPECS.md, Bounds on a write. */
export function checkVisibility(fact: ParsedFact, subject: BatchEntity, entryIndex: number): void {
  const { definition, effectVisibility, detailVisibility } = fact;
  if (isWider(detailVisibility, effectVisibility, subject.owner)) {
    const message = `detailVisibility ${detailVisibility} is wider than effectVisibility ${effectVisibility}`;
    reject("INVALID_ENTRY", message, entryIndex);
  }
  if (definition.effectVisibility.pinned && effectVisibility !== "PUBLIC") {
    const message = `${definition.factType} cannot be restricted; hide the entity instead`;
    reject("INVALID_ENTRY", message, entryIndex);
  }
  const widest = widestInForce(subject, definition.factType);
  if (definition.fold === "append" || widest === undefined) return;
  // Otherwise whoever could see the old value would go on seeing it as current.
  if (isWider(widest, effectVisibility, subject.owner)) {
    const message = `effectVisibility ${effectVisibility} is narrower than the ${widest} value it replaces`;
    reject("INVALID_ENTRY", message, entryIndex);
  }
}
