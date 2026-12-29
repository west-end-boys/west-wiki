import type { FactType, Source } from "./batch.js";
import type { Actor } from "./context.js";
import type {
  CharacterLifecycleStatus,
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

export interface FullProvenance {
  redacted: false;
  entryId: EntryId;
  /** Absent when the value comes from the entity's creation. */
  factType?: FactType;
  author: Actor;
  llmInvolved: boolean;
  recordedAt: string;
  veracity: Veracity;
  source: Source;
}

/** The viewer may see what the entry did, but not who did it or why. */
export interface RedactedProvenance {
  redacted: true;
  entryId: EntryId;
  recordedAt: string;
  veracity: Veracity;
}

export type Provenance = FullProvenance | RedactedProvenance;

export interface Projected<T> {
  value: T;
  provenance: Provenance;
}

/** Another entity, or only the fact that there is one the viewer cannot discover. */
export type Reference<T> = { disclosed: true; entity: T } | { disclosed: false };

export interface RegionSummary {
  id: RegionId;
  name: string;
}

export type LocationSummary = { id: LocationId; name: string; regionId: RegionId } & LocationKind;

interface ProjectionBase {
  id: EntityId;
  /** The latest entry this read context may see. Send it back as an expected version. */
  version: number;
}

export interface CharacterProjection extends ProjectionBase {
  ownerUserId: UserId;
  campaignId: string;
  gameSystem: string;
  createdAt: string;
  retiredAt?: string;
  /** Given to the owner, GMs and the system context only. */
  discoverability?: VisibilityLevel;
  name: Projected<string>;
  lifecycleStatus: Projected<CharacterLifecycleStatus>;
  countsAgainstRosterLimit: boolean;
  /** Absent when the character has no location the viewer knows of. */
  currentLocation?: Projected<Reference<LocationSummary>>;
  gameData: Record<string, unknown>;
  /** By JSON Pointer: the last patch to set each value. An array is one value. */
  gameDataProvenance: Record<string, Provenance>;
  notes: Projected<string>[];
}

export interface LocationProjection extends ProjectionBase {
  /** Given to GMs and the system context only. */
  discoverability?: VisibilityLevel;
  name: Projected<string>;
  kind: Projected<LocationKind>;
  hex: Projected<HexCoordinates>;
  region: Projected<Reference<RegionSummary>>;
}

export interface RegionProjection extends ProjectionBase {
  name: Projected<string>;
}

/** One entry as a viewer may see it. Hidden entries are absent, not marked. */
export interface HistoryEntry {
  kind: "EntityCreated" | "FactAsserted" | "FactRetracted";
  factType?: FactType;
  /** A reference the viewer cannot discover is replaced by `{ disclosed: false }`. */
  effect: Record<string, unknown>;
  /** Present only when provenance is not redacted. */
  detail?: Record<string, unknown>;
  superseded: boolean;
  provenance: Provenance;
}
