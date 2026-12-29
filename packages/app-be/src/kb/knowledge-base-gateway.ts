import type { HistoryEntry } from "@west-wiki/contract";

import type {
  CharacterCommandResult,
  CharacterDetail,
  CharacterId,
  CharacterSummary,
  LocationId,
  LocationSummary,
  RegionSummary,
  LifecycleOverrideTarget,
  MembershipRole,
  UserId,
} from "../index.js";

/** A viewer with no campaign membership (or no session). Read-only. */
export interface AnonymousViewerContext {
  viewerRole: "ANONYMOUS";
}

/** An authenticated, active campaign member. */
export interface MemberViewerContext {
  userId: UserId;
  viewerRole: MembershipRole;
}

/**
 * The application reading on its own behalf, not a person's.
 *
 * Sees every entry, hidden or not, so a workflow can validate a command
 * against what is really there (ADR 006). **Its results must never reach a
 * person** - not an HTTP response, a notification, or an LLM prompt built for
 * a player.
 */
export interface SystemViewerContext {
  viewerRole: "SYSTEM";
}

/** Who a KB read is resolved for. Every read takes one. */
export type ViewerContext =
  | AnonymousViewerContext
  | MemberViewerContext
  | SystemViewerContext;

/** Who is asserting. Writes always come from a member; anonymous viewers cannot write. */
export type ActorContext = MemberViewerContext;

export interface ActivateCharacterEventInput {
  characterId: CharacterId;
  startingLocationId: LocationId;
}

export interface CreateCharacterEventInput {
  name: string;
  gameData: Record<string, unknown>;
  ownerUserId: UserId;
}

export interface EditCharacterEventInput {
  characterId: CharacterId;
  expectedVersion: number;
  name?: string;
  gameDataPatch?: Record<string, unknown>;
}

export interface LifecycleOverrideEventInput {
  characterId: CharacterId;
  lifecycleStatus: LifecycleOverrideTarget;
  reason?: string;
}

/**
 * A character has finished travelling and is now somewhere else.
 *
 * Asserts the existing `character.location` fact type (doc/contract/KB-API.md),
 * exactly as activation and retirement do, so this needs no new fact type and
 * no KB registry decision. SPECS' Travel Workflow step 6 puts every judgement
 * on the application: it decides the duration and when the period has elapsed,
 * and the KB records what it is told.
 */
export interface TravelCharacterEventInput {
  characterId: CharacterId;
  destinationLocationId: LocationId;
}

export interface RetireCharacterEventInput {
  characterId: CharacterId;
  locationId: LocationId;
  narrative?: string;
}

/**
 * Application-facing seam to the event-sourced knowledge base.
 *
 * Reads return viewer-safe projections. Writes request accepted domain events;
 * callers never mutate KB records directly.
 */
export interface KnowledgeBaseGateway {
  listCharacters(
    ownerUserId: UserId,
    context: ViewerContext,
  ): Promise<CharacterSummary[]>;

  getCharacter(
    characterId: CharacterId,
    context: ViewerContext,
  ): Promise<CharacterDetail | null>;

  /**
   * A character's entries as the viewer may see them, oldest first. Null when
   * there is no such character, or the viewer cannot discover it.
   *
   * Deliberately the same signature and null semantics as the KB's own
   * `readHistory` (`GET /entities/:id/history`), so #181 replaces the
   * implementation without reshaping the seam. Provenance is where a lifecycle
   * override is recorded; the application keeps no audit record of its own
   * (ADR 006).
   */
  getCharacterHistory(
    characterId: CharacterId,
    context: ViewerContext,
  ): Promise<HistoryEntry[] | null>;

  listLocations(context: ViewerContext): Promise<LocationSummary[]>;

  /** The campaign's regions, the parents of its locations. */
  listRegions(context: ViewerContext): Promise<RegionSummary[]>;

  recordCharacterActivated(
    input: ActivateCharacterEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult>;

  recordCharacterCreated(
    input: CreateCharacterEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult>;

  recordCharacterEdited(
    input: EditCharacterEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult>;

  recordCharacterLifecycleOverridden(
    input: LifecycleOverrideEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult>;

  recordCharacterRetired(
    input: RetireCharacterEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult>;

  recordCharacterTraveled(
    input: TravelCharacterEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult>;
}
