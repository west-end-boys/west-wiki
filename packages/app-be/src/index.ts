import type { Reference } from "@west-wiki/contract";

export type CampaignId = string;
export type UserId = string;
export type CharacterId = string;
export type LocationId = string;
export type RegionId = string;
export type CommitmentId = string;
export type EventId = string;

/** ISO local date in YYYY-MM-DD form. */
export type LocalDate = string;

export type CharacterLifecycleStatus =
  | "DRAFT"
  | "ACTIVE"
  | "MISSING"
  | "RETIRED"
  | "DEAD"
  | "ARCHIVED";

export type ActivationPolicy = "AUTOMATIC" | "GM_APPROVAL";

/** What a player must supply when scheduling an activity (app ADR 007). */
export interface DowntimeTypeField {
  key: string;
  label: string;
  required: boolean;
}

/**
 * One downtime activity a campaign offers.
 *
 * Withdrawn, never deleted: an existing commitment keeps its type, and a read
 * never fails because configuration moved underneath it.
 */
export interface DowntimeType {
  id: string;
  name: string;
  description: string;
  /** Whether it consumes the campaign's between-expedition allowance. */
  usesAllowance: boolean;
  /** Out of the scheduling picker; existing commitments are unaffected. */
  withdrawn: boolean;
  fields: DowntimeTypeField[];
}

/** Ids configuration may not define, because code hangs off them. */
export const RESERVED_COMMITMENT_TYPES = ["TRAVEL", "EXPEDITION"] as const;

/**
 * The activities a Shadowdark campaign starts with (app ADR 003).
 *
 * Every field is optional, because the code these replace required nothing:
 * seeding a requirement would start refusing requests that used to work.
 * Requiring one is an Administrator's choice.
 */
export const DEFAULT_DOWNTIME_TYPES: readonly DowntimeType[] = [
  { id: "CAROUSING", name: "Carousing", description: "Spending treasure in town for experience.", usesAllowance: true, withdrawn: false, fields: [] },
  { id: "CRAFTING", name: "Crafting", description: "Making something over several days.", usesAllowance: true, withdrawn: false, fields: [{ key: "what", label: "What is being made", required: false }] },
  { id: "TRAINING", name: "Training", description: "Practising a skill or craft.", usesAllowance: true, withdrawn: false, fields: [{ key: "what", label: "What is being trained", required: false }] },
  { id: "RECOVERY", name: "Recovery", description: "Resting to recover from injury.", usesAllowance: true, withdrawn: false, fields: [] },
  { id: "OTHER", name: "Other", description: "Anything the campaign has not configured yet.", usesAllowance: true, withdrawn: false, fields: [{ key: "what", label: "What the character is doing", required: false }] },
];

/**
 * `TRAVEL` and `EXPEDITION` are reserved: code hangs off them, so they are
 * named here. Every other value is a downtime type id the campaign configures
 * (app ADR 007), which is why this is not a closed union. A request's type is
 * checked against the campaign's configuration when it is scheduled, never
 * when it is read.
 */
export type CharacterCommitmentType = ReservedCommitmentType | (string & {});

export type ReservedCommitmentType = (typeof RESERVED_COMMITMENT_TYPES)[number];

export type CharacterCommitmentStatus =
  | "SCHEDULED"
  | "ACTIVE"
  | "COMPLETED"
  | "CANCELLED"
  | "ENDED_EARLY";

export interface CharacterCommitment {
  id: CommitmentId;
  characterId: CharacterId;
  type: CharacterCommitmentType;
  startDate: LocalDate;
  endDate: LocalDate;
  effectiveEndDate?: LocalDate;
  status: CharacterCommitmentStatus;
  locationId?: LocationId;
  description?: string;
  sourceType?: string;
  sourceId?: string;
  activityData?: Record<string, unknown>;
}

/**
 * Never "ANONYMOUS" - per doc/app-be/adr/004-role-based-permission-tiers.md,
 * that tier is the absence of a membership record, not a stored value.
 */
export type MembershipRole = "PLAYER" | "GM" | "ADMINISTRATOR";

/**
 * Every tier a read can be resolved for, in ascending rank. ANONYMOUS covers
 * viewers who are not members of the campaign; it is never a stored
 * membership role. See doc/app-be/adr/004-role-based-permission-tiers.md.
 */
export type ViewerRole = "ANONYMOUS" | MembershipRole;

export type MembershipStatus = "ACTIVE" | "SUSPENDED";

/** Application-owned per doc/adr/002-application-owned-identity-and-scheduling-state.md. */
export interface User {
  id: UserId;
  email: string;
  createdAt: string;
}

/** Application-owned per doc/adr/002-application-owned-identity-and-scheduling-state.md. */
export interface CampaignMembership {
  userId: UserId;
  campaignId: CampaignId;
  role: MembershipRole;
  status: MembershipStatus;
}

/**
 * Command input: an Administrator changes campaign settings. Partial; the
 * nested rule groups merge field by field. id, gameSystem and timezone are not
 * editable - the campaign clock is built from the timezone, so changing it
 * would move every date boundary.
 */
export interface EditCampaignRequest {
  name?: string;
  characterRules?: Partial<CampaignView["characterRules"]>;
  downtimeRules?: Partial<CampaignView["downtimeRules"]>;
  travelRules?: Partial<CampaignView["travelRules"]>;
}

/**
 * Who an announcement goes to. Only every active member for now; the
 * requirements' "some or all campaign members" will add more.
 */
export type AnnouncementAudience = "ALL";

/** Command input: a GM or Administrator emails campaign members. */
export interface AnnouncementRequest {
  subject: string;
  body: string;
  audience: AnnouncementAudience;
}

/** How an announcement went: how many were sent, and to whom delivery failed. */
export interface AnnouncementResult {
  sent: number;
  failed: string[];
}

/** Command input: GM/Administrator-assisted account creation (ADR 005's MVP interim path). */
export interface CreateAccountRequest {
  email: string;
  password: string;
  role: MembershipRole;
}

export interface CreateAccountResult {
  user: User;
  membership: CampaignMembership;
}

/** Command input: the signed-in user replaces their own password (#109). */
export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}

/** Every earlier session has ended; this is the caller's new one. */
export interface ChangePasswordResult {
  sessionId: string;
}

/** One campaign member as an Administrator sees them (`GET /members`). */
export interface MemberView {
  userId: UserId;
  email: string;
  role: MembershipRole;
  status: MembershipStatus;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface LoginResult {
  sessionId: string;
  userId: UserId;
}

/** Viewer-safe current projection of campaign configuration. */
export interface CampaignView {
  id: CampaignId;
  name: string;
  gameSystem: string;
  timezone: string;
  characterRules: {
    maxRosterSize: number;
    activationPolicy: ActivationPolicy;
    /**
     * Where a new character may be activated, in the order offered. Campaign
     * configuration, not a property of the location (ADR 005).
     */
    startingLocationIds: LocationId[];
  };
  downtimeRules: {
    maxActivitiesBetweenExpeditions: number;
    /**
     * What a player may schedule, as campaign configuration rather than a
     * list in code (app ADR 007). `TRAVEL` and `EXPEDITION` are reserved and
     * never appear here: behaviour hangs off them, and configuration may add
     * an activity that occupies time, not one that changes the world.
     */
    types: DowntimeType[];
  };
  /**
   * What the rules let a character do, which ADR 005 places on the application
   * side as campaign configuration rather than world knowledge. A flat
   * per-trip duration for now: distance plays no part, so the far side of the
   * map costs what the next valley does. Duration derived from the hexes
   * crossed is where terrain difficulty eventually attaches.
   */
  travelRules: {
    /** Days a journey between settlements takes, inclusive of its start date. */
    durationDays: number;
  };
}

/** A settlement's size, largest first. Only settlements have one (ADR 005). */
export type SettlementScale = "city-state" | "city" | "town" | "village";

/**
 * Viewer-safe current projection of a location, per ADR 005 and
 * doc/contract/KB-PROJECTIONS.md (Location). The kind is decided by affordance:
 * a settlement is somewhere to rest, shop and travel from; a point of interest
 * is somewhere to explore. Scale belongs to the settlement arm only, so a
 * dungeon cannot have a population. Every location names its region. `hex`
 * follows once ADR 005's hex id format (Open Question 3) is settled.
 */
export type LocationSummary =
  | { id: LocationId; name: string; kind: "settlement"; scale: SettlementScale; regionId: RegionId }
  | { id: LocationId; name: string; kind: "point-of-interest"; regionId: RegionId };

/**
 * Viewer-safe projection of a region: the parent of locations, and KB-owned
 * (doc/contract/KB-PROJECTIONS.md, Region). Read by the app for geography such
 * as Call to Adventure notices by region (#102).
 */
export interface RegionSummary {
  id: RegionId;
  name: string;
}

/** Viewer-safe current projection of a character. */
export interface CharacterSummary {
  id: CharacterId;
  version: number;
  name: string;
  lifecycleStatus: CharacterLifecycleStatus;
  /**
   * Absent when the character is nowhere - a draft has no location yet.
   * `{ disclosed: false }` when they are somewhere the viewer may not see,
   * which is a different thing and must not read as nowhere (ADR 006
   * Amendments, 2026-12-28).
   */
  currentLocation?: Reference<LocationSummary>;
  countsAgainstRosterLimit: boolean;
}

export interface CharacterDetail extends CharacterSummary {
  campaignId: CampaignId;
  ownerUserId: UserId;
  gameSystem: string;
  gameData: Record<string, unknown>;
  createdAt: string;
  retiredAt?: string;
}

/** Command input: create a new draft character. */
export interface CreateCharacterRequest {
  name: string;
  gameData?: Record<string, unknown>;
}

/** Command input: propose player-managed character corrections/changes. */
export interface EditCharacterRequest {
  expectedVersion: number;
  name?: string;
  /** RFC 7386 JSON Merge Patch naming only the gameData fields being changed. */
  gameData?: Record<string, unknown>;
}

export interface ActivateCharacterRequest {
  startingLocationId: LocationId;
}

export type LifecycleOverrideTarget = "MISSING" | "DEAD" | "ARCHIVED";

export interface LifecycleOverrideRequest {
  lifecycleStatus: LifecycleOverrideTarget;
  reason?: string;
}

export interface RetireCharacterRequest {
  locationId: LocationId;
  narrative?: string;
}

export interface ScheduleDowntimeRequest {
  /** `TRAVEL`, or a downtime type the campaign configures. Never `EXPEDITION`. */
  type: CharacterCommitmentType;
  startDate: LocalDate;
  /**
   * Required for every downtime type except `TRAVEL`, whose length is campaign
   * configuration (`CampaignView.travelRules.durationDays`) rather than the
   * player's to choose. Supplying one for travel is refused rather than
   * ignored, so a client cannot show dates the server did not use.
   */
  endDate?: LocalDate;
  description?: string;
  activityData?: Record<string, unknown>;
}

/**
 * Successful command results return the current projection after the accepted
 * event(s) have been applied, plus the event IDs produced by the command when available.
 */
export interface CharacterCommandResult {
  character: CharacterDetail;
  eventIds?: EventId[];
}

export type CreateCharacterResult = CharacterCommandResult;
export type EditCharacterResult = CharacterCommandResult;
export type ActivateCharacterResult = CharacterCommandResult;
export type RetireCharacterResult = CharacterCommandResult;

export type AvailabilityReason =
  | { code: "AVAILABLE" }
  | { code: "NOT_ACTIVE" }
  | { code: "MISSING" }
  | { code: "BLOCKING_COMMITMENT"; commitmentId: CommitmentId };

export interface CharacterAvailability {
  characterId: CharacterId;
  date: LocalDate;
  available: boolean;
  reasons: AvailabilityReason[];
}

export type ApiErrorCode =
  | "INVALID_REQUEST"
  | "UNAUTHENTICATED"
  | "INVALID_CREDENTIALS"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "ROSTER_LIMIT_REACHED"
  | "INVALID_STARTING_LOCATION"
  | "INVALID_LOCATION"
  | "INVALID_GAME_DATA"
  | "CHARACTER_NOT_DRAFT"
  | "CHARACTER_NOT_ELIGIBLE"
  | "COMMITMENT_CONFLICT"
  | "DOWNTIME_LIMIT_REACHED"
  | "DOMAIN_VALIDATION_FAILED"
  | "KB_WRITE_REJECTED"
  | "KB_CONFLICT"
  | "KB_UNAVAILABLE"
  | "INTERNAL_ERROR";

export interface ApiError {
  code: ApiErrorCode;
  message: string;
  details?: Record<string, unknown>;
}
