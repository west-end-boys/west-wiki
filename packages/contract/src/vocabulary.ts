/**
 * The words both sides of the KB/app boundary use. Lists are values as well as
 * types, so the KB can check what it receives against them.
 */

export type UserId = string;
export type EntityId = string;
export type EntryId = string;
export type LocationId = EntityId;
export type RegionId = EntityId;

/** Widest audience to narrowest. */
export const VISIBILITY_LEVELS = ["PUBLIC", "CAMPAIGN", "OWNER", "GM_ONLY"] as const;
export type VisibilityLevel = (typeof VISIBILITY_LEVELS)[number];

/** A campaign member's tier, lowest rank to highest (app ADR 004). */
export const TIERS = ["PLAYER", "GM", "ADMINISTRATOR"] as const;
export type Tier = (typeof TIERS)[number];

export const ENTITY_TYPES = ["character", "location", "region"] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

export const VERACITIES = ["CANON", "RUMOR"] as const;
export type Veracity = (typeof VERACITIES)[number];

/** What a lifecycle fact may assert. */
export const ASSERTABLE_LIFECYCLE_STATUSES = [
  "ACTIVE",
  "MISSING",
  "RETIRED",
  "DEAD",
  "ARCHIVED",
] as const;
export type AssertableLifecycleStatus = (typeof ASSERTABLE_LIFECYCLE_STATUSES)[number];

/** DRAFT is what a character is before any lifecycle fact, so it is never asserted. */
export type CharacterLifecycleStatus = "DRAFT" | AssertableLifecycleStatus;

/** A settlement's size, largest first. */
export const SETTLEMENT_SCALES = ["city-state", "city", "town", "village"] as const;
export type SettlementScale = (typeof SETTLEMENT_SCALES)[number];

/** Only a settlement has a scale (ADR 005). */
export type LocationKind =
  | { kind: "settlement"; scale: SettlementScale }
  | { kind: "point-of-interest" };

/** Whole numbers from 0,0 at the top left of the map (ADR 005, Amendments). */
export interface HexCoordinates {
  column: number;
  row: number;
}
