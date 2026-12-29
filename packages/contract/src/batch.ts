import type { Actor } from "./context.js";
import type {
  AssertableLifecycleStatus,
  EntityId,
  EntryId,
  HexCoordinates,
  LocationId,
  LocationKind,
  RegionId,
  UserId,
  Veracity,
  VisibilityLevel,
} from "./vocabulary.js";

/** The channel a write came through. `ref` names the workflow, report or import. */
export type Source =
  | { type: "APP_WORKFLOW" | "EXPEDITION_REPORT" | "IMPORT"; ref: string }
  | { type: "GM_ACTION" | "PLAYER_SUBMISSION" };
export type SourceType = Source["type"];

/** An existing entity, or one created earlier in the same batch. */
export type Subject = { id: EntityId } | { localRef: string };

/** What each fact type carries. Types without a detail take none. */
export interface FactPayloads {
  "entity.discoverability": { effect: { level: VisibilityLevel } };
  "character.name": { effect: { name: string } };
  /** `patch` is a JSON Merge Patch (RFC 7386); see applyMergePatch. */
  "character.gameData": { effect: { patch: Record<string, unknown> } };
  "character.lifecycle": {
    effect: { status: AssertableLifecycleStatus };
    detail: { reason?: string; narrative?: string };
  };
  "character.location": { effect: { locationId: LocationId } };
  "character.note": { effect: { text: string } };
  "location.name": { effect: { name: string } };
  "location.kind": { effect: LocationKind };
  "location.position": { effect: { hex: HexCoordinates; regionId: RegionId } };
  "region.name": { effect: { name: string } };
}
export type FactType = keyof FactPayloads;

interface EntityCreatedBase {
  kind: "EntityCreated";
  /** Names the new entity for later entries in this batch. */
  localRef?: string;
  discoverability: VisibilityLevel;
}

export interface CharacterCreated extends EntityCreatedBase {
  entityType: "character";
  ownerUserId: UserId;
  campaignId: string;
  gameSystem: string;
}

export interface PlaceCreated extends EntityCreatedBase {
  entityType: "location" | "region";
  /** Imported places keep the ids the application's settings already use. */
  entityId: EntityId;
}

export type EntityCreated = CharacterCreated | PlaceCreated;

interface FactAssertedBase {
  kind: "FactAsserted";
  subject: Subject;
  factTypeVersion: number;
  /** Omitted visibility and veracity take the fact type's defaults. */
  effectVisibility?: VisibilityLevel;
  detailVisibility?: VisibilityLevel;
  veracity?: Veracity;
  llmInvolved?: boolean;
  /** A future campaign date, YYYY-MM-DD (ADR 007). Rejected until the KB implements it (#160). */
  effectiveFrom?: string;
}

/** One assertion, its payload matched to its fact type. */
export type FactAsserted<T extends FactType = FactType> = {
  [K in T]: FactAssertedBase & {
    factType: K;
    effect: FactPayloads[K]["effect"];
  } & (FactPayloads[K] extends { detail: infer D } ? { detail?: D } : { detail?: never });
}[T];

/** Its visibility is derived from the entries it supersedes, so none is given. */
export interface FactRetracted {
  kind: "FactRetracted";
  subject: Subject;
  supersedes: EntryId[];
}

export type Entry = EntityCreated | FactAsserted | FactRetracted;

export interface AppendBatchRequest {
  /** Repeating a key returns the first result; reusing it for other content is rejected. */
  idempotencyKey: string;
  actor: Actor;
  source: Source;
  /** By entity id: the version the change was made against. */
  expectedVersions?: Record<EntityId, number>;
  entries: Entry[];
}

export interface AppendBatchResult {
  /** In the order the entries were sent. */
  entries: { entryId: EntryId; position: number }[];
  /** Each touched entity's new version, as the actor sees it. */
  versions: Record<EntityId, number>;
  /** The id given to each batch-local reference. */
  created: Record<string, EntityId>;
}

/** Why a batch was refused, and the HTTP status that says so. */
export const REJECTION_STATUS = {
  INVALID_ENTRY: 422,
  NOT_AUTHORIZED: 403,
  UNKNOWN_ENTITY: 404,
  VERSION_CONFLICT: 409,
  IDEMPOTENCY_MISMATCH: 409,
} as const;
export type RejectionReason = keyof typeof REJECTION_STATUS;

export type Rejection =
  | {
      reason: "VERSION_CONFLICT";
      message: string;
      /** `actualVersion` is the actor's, so it cannot reveal a hidden entry. */
      details: { entityId: EntityId; expectedVersion: number; actualVersion: number };
    }
  | {
      reason: Exclude<RejectionReason, "VERSION_CONFLICT">;
      message: string;
      /** Which entry was at fault, counted from 0. */
      entryIndex?: number;
    };
