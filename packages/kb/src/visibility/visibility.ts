/** Who sees what. doc/kb/SPECS.md, Visibility, has the tables these implement. */
import {
  type ReadContext,
  type Tier,
  TIERS,
  type UserId,
  VISIBILITY_LEVELS,
  type VisibilityLevel,
} from "@west-wiki/contract";

import type { StoredEntry } from "../log/event-log.js";

/**
 * Whether an entity at this level can be discovered. OWNER means the owner
 * alone, so a draft is private even from a GM.
 */
export function canDiscover(
  context: ReadContext,
  level: VisibilityLevel,
  owner: UserId | undefined,
): boolean {
  if (context.kind === "system") return true;
  if (effectiveLevel(level, owner) === "OWNER") return isOwner(context, owner);
  return canSee(context, level, owner);
}

/** Whether an effect or detail at this level can be seen. OWNER includes GMs. */
export function canSee(
  context: ReadContext,
  level: VisibilityLevel,
  owner: UserId | undefined,
): boolean {
  if (context.kind === "system") return true;
  switch (effectiveLevel(level, owner)) {
    case "PUBLIC":
      return true;
    case "CAMPAIGN":
      return context.tier !== "ANONYMOUS";
    case "OWNER":
      return isOwner(context, owner) || isGm(context);
    case "GM_ONLY":
      return isGm(context);
  }
}

export function isWider(
  a: VisibilityLevel,
  b: VisibilityLevel,
  owner: UserId | undefined,
): boolean {
  const rank = (level: VisibilityLevel) => VISIBILITY_LEVELS.indexOf(effectiveLevel(level, owner));
  return rank(a) < rank(b);
}

export function isAtLeast(tier: Tier, minimum: Tier): boolean {
  return TIERS.indexOf(tier) >= TIERS.indexOf(minimum);
}

/** Who owns the entity these entries are about, if its type has owners. */
export function ownerOf(entries: readonly StoredEntry[]): UserId | undefined {
  const creation = entries.find((entry) => entry.kind === "EntityCreated");
  return creation?.effect.ownerUserId as UserId | undefined;
}

/**
 * The entity's current level. `entries` must be all of its entries, never those
 * one viewer may see: this decides whether they may see any.
 */
export function discoverabilityOf(entries: readonly StoredEntry[]): VisibilityLevel {
  const latest = entries
    .filter(
      (entry) =>
        entry.kind === "FactAsserted" &&
        entry.factType === "entity.discoverability" &&
        entry.supersededBy === null,
    )
    .at(-1);
  if (latest !== undefined) return latest.effect.level as VisibilityLevel;
  const creation = entries.find((entry) => entry.kind === "EntityCreated");
  if (creation === undefined) throw new Error("An entity's entries must include its creation");
  return creation.effect.discoverability as VisibilityLevel;
}

/** With no owner to mean, OWNER is read as GM_ONLY. */
function effectiveLevel(level: VisibilityLevel, owner: UserId | undefined): VisibilityLevel {
  return level === "OWNER" && owner === undefined ? "GM_ONLY" : level;
}

type Viewer = Extract<ReadContext, { kind: "viewer" }>;

function isOwner(viewer: Viewer, owner: UserId | undefined): boolean {
  return viewer.tier !== "ANONYMOUS" && viewer.userId === owner;
}

function isGm(viewer: Viewer): boolean {
  return viewer.tier !== "ANONYMOUS" && isAtLeast(viewer.tier, "GM");
}
