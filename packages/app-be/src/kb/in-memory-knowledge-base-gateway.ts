import {
  applyMergePatch,
  type Actor,
  type EntryId,
  type FactType,
  type HistoryEntry,
  type Reference,
  type Source,
  type VisibilityLevel,
} from "@west-wiki/contract";

import { DomainError } from "../domain/domain-error.js";
import {
  canSeeDetail,
  DEFAULT_DETAIL_VISIBILITY,
  type SeedLocation,
  visibleLocations,
} from "./stand-in-seed.js";
import type {
  CampaignView,
  CharacterCommandResult,
  CharacterDetail,
  CharacterId,
  CharacterSummary,
  EventId,
  LocationSummary,
  RegionSummary,
  UserId,
} from "../index.js";
import type {
  ActivateCharacterEventInput,
  TravelCharacterEventInput,
  ActorContext,
  CreateCharacterEventInput,
  EditCharacterEventInput,
  KnowledgeBaseGateway,
  LifecycleOverrideEventInput,
  RetireCharacterEventInput,
  ViewerContext,
} from "./knowledge-base-gateway.js";

export interface InMemoryKnowledgeBaseSeed {
  campaign: CampaignView;
  characters?: CharacterDetail[];
  locations?: SeedLocation[];
  regions?: RegionSummary[];
}

/**
 * Test adapter that mimics the KB contract using in-memory projections.
 * It is not intended to model KB internals; it only provides deterministic
 * behavior for application-service tests until the real KB adapter exists.
 */
/**
 * Who may see that a character exists.
 *
 * The file stand-in derives this from an `entity.discoverability` fact; this
 * one keeps current projections rather than a log, so it derives the same
 * answer from the lifecycle. Both must agree, which is what the shared contract
 * suite is for - they did not, and nothing caught it: this gateway used to hand
 * any character, with its full gameData, to any viewer at all.
 *
 * A draft is the owner's alone, a GM included. An activated character is
 * campaign-wide but never public: redacting gameData does not make it harmless
 * to publish, since a viewer still learns where the character is and who owns
 * it.
 */
function canDiscover(character: CharacterDetail, context: ViewerContext): boolean {
  if (context.viewerRole === "SYSTEM") return true;
  if (context.viewerRole === "ANONYMOUS") return false;
  if (character.lifecycleStatus === "DRAFT") {
    return context.userId === character.ownerUserId;
  }
  return true;
}

/**
 * What a viewer sees of a character they may discover. The second axis of
 * ADR 004's hybrid rule: the effect is visible, the detail may not be. Another
 * player sees that a character exists and where it is, not its sheet.
 */
function toViewerDetail(
  character: CharacterDetail,
  context: ViewerContext,
  visible: readonly LocationSummary[],
): CharacterDetail {
  const seesOwnerData =
    context.viewerRole === "SYSTEM" ||
    context.viewerRole === "ADMINISTRATOR" ||
    context.viewerRole === "GM" ||
    (context.viewerRole !== "ANONYMOUS" && context.userId === character.ownerUserId);

  return structuredClone({
    ...character,
    gameData: seesOwnerData ? character.gameData : {},
    currentLocation: locationFor(character.currentLocation, visible),
  });
}

/**
 * Where the character is, as this viewer may know it.
 *
 * Nowhere stays nowhere. Somewhere the viewer cannot discover becomes
 * `{ disclosed: false }` - they learn there is a place, not which (ADR 006
 * Amendments). Returning nothing would say the character is nowhere at all.
 */
function locationFor(
  current: Reference<LocationSummary> | undefined,
  visible: readonly LocationSummary[],
): Reference<LocationSummary> | undefined {
  if (current === undefined || !current.disclosed) return current;
  return visible.some((location) => location.id === current.entity.id)
    ? current
    : { disclosed: false };
}

/**
 * One recorded entry, in the contract's own words.
 *
 * The gateway previously kept lifecycle overrides in a bespoke audit list. ADR
 * 006 puts that on the KB: a recorded fact already carries who asserted it,
 * when, and - through supersession - what it replaced. Keeping both meant two
 * records of one event, and the application's copy was invisible to the KB.
 */
interface RecordedEntry {
  entryId: EntryId;
  subjectId: CharacterId;
  factType: FactType;
  effect: Record<string, unknown>;
  detail?: Record<string, unknown>;
  detailVisibility: VisibilityLevel;
  recordedAt: string;
  author: Actor;
  source: Source;
}

export class InMemoryKnowledgeBaseGateway implements KnowledgeBaseGateway {
  /**
   * Not exposed via KnowledgeBaseGateway - Campaign is application-owned
   * (doc/adr/002-application-owned-identity-and-scheduling-state.md).
   * Kept privately only to stamp campaignId/gameSystem on newly created
   * characters; sourcing that from CampaignStore instead is a follow-up.
   */
  private readonly campaign: CampaignView;
  private readonly characters = new Map<CharacterId, CharacterDetail>();
  private readonly locations: SeedLocation[];
  private readonly regions: RegionSummary[];
  private eventSequence = 0;
  private entrySequence = 0;
  private readonly entryLog: RecordedEntry[] = [];
  private characterSequence = 0;

  readonly activationWrites: ActivateCharacterEventInput[] = [];
  readonly creationWrites: CreateCharacterEventInput[] = [];
  readonly editWrites: EditCharacterEventInput[] = [];
  readonly retirementWrites: RetireCharacterEventInput[] = [];
  readonly travelWrites: TravelCharacterEventInput[] = [];
  /** Who each travel write ran on behalf of, so tests can check attribution. */
  readonly travelActors: ActorContext[] = [];

  constructor(seed: InMemoryKnowledgeBaseSeed) {
    this.campaign = structuredClone(seed.campaign);
    this.locations = structuredClone(seed.locations ?? []);
    this.regions = structuredClone(seed.regions ?? []);

    for (const character of seed.characters ?? []) {
      this.characters.set(character.id, structuredClone(character));
    }
  }

  async listCharacters(
    ownerUserId: UserId,
    context: ViewerContext,
  ): Promise<CharacterSummary[]> {
    return [...this.characters.values()]
      .filter(
        (character) =>
          character.ownerUserId === ownerUserId && canDiscover(character, context),
      )
      .map((character) => this.toSummary(character));
  }

  async getCharacter(
    characterId: CharacterId,
    context: ViewerContext,
  ): Promise<CharacterDetail | null> {
    const character = this.characters.get(characterId);
    if (!character || !canDiscover(character, context)) {
      return null;
    }
    return toViewerDetail(character, context, visibleLocations(this.locations, context));
  }

  async getCharacterHistory(
    characterId: CharacterId,
    context: ViewerContext,
  ): Promise<HistoryEntry[] | null> {
    const character = this.characters.get(characterId);
    if (!character || !canDiscover(character, context)) {
      return null;
    }

    const entries = this.entryLog.filter((entry) => entry.subjectId === characterId);
    const lastOfType = new Map(entries.map((entry, index) => [entry.factType, index]));
    return entries.map((entry, index) => {
      // One gate for both, matching the KB's EntityView.provenanceOf: a viewer
      // who may not read an entry's detail is told that it happened and when,
      // not who recorded it or why.
      const mayReadDetail = canSeeDetail(entry.detailVisibility, context, character.ownerUserId);
      return {
        kind: "FactAsserted" as const,
        factType: entry.factType,
        effect: structuredClone(entry.effect),
        ...(mayReadDetail &&
          entry.detail !== undefined && { detail: structuredClone(entry.detail) }),
        // A fact holds until the same fact type is asserted again. The KB stores
        // this as `supersededBy`; here the log order carries it.
        superseded: lastOfType.get(entry.factType) !== index,
        provenance: mayReadDetail
          ? {
              redacted: false as const,
              entryId: entry.entryId,
              factType: entry.factType,
              author: structuredClone(entry.author),
              llmInvolved: false,
              recordedAt: entry.recordedAt,
              veracity: "CANON" as const,
              source: structuredClone(entry.source),
            }
          : {
              redacted: true as const,
              entryId: entry.entryId,
              recordedAt: entry.recordedAt,
              veracity: "CANON" as const,
            },
      };
    });
  }

  /** Append one recorded fact, in the contract's words, and return its id. */
  private appendEntry(
    subjectId: CharacterId,
    factType: FactType,
    effect: Record<string, unknown>,
    context: ActorContext,
    source: Source,
    detail?: Record<string, unknown>,
    detailVisibility: VisibilityLevel = DEFAULT_DETAIL_VISIBILITY,
  ): EntryId {
    const entryId = `entry-${++this.entrySequence}` as EntryId;
    this.entryLog.push({
      entryId,
      subjectId,
      factType,
      effect: structuredClone(effect),
      ...(detail !== undefined && { detail: structuredClone(detail) }),
      detailVisibility,
      recordedAt: new Date().toISOString(),
      author: { userId: context.userId, tier: context.viewerRole },
      source,
    });
    return entryId;
  }

  async listLocations(context: ViewerContext): Promise<LocationSummary[]> {
    return visibleLocations(this.locations, context);
  }

  async listRegions(_context: ViewerContext): Promise<RegionSummary[]> {
    return structuredClone(this.regions);
  }

  async recordCharacterActivated(
    input: ActivateCharacterEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const character = this.characters.get(input.characterId);
    if (!character) {
      throw new Error(`Unknown character ${input.characterId}`);
    }

    const location = this.locations.find(
      (candidate) =>
        candidate.id === input.startingLocationId,
    );
    if (!location) {
      throw new Error(`Unknown starting location ${input.startingLocationId}`);
    }

    this.activationWrites.push(structuredClone(input));

    const updated: CharacterDetail = {
      ...character,
      version: character.version + 1,
      lifecycleStatus: "ACTIVE",
      currentLocation: { disclosed: true, entity: structuredClone(location) },
      countsAgainstRosterLimit: true,
    };
    this.characters.set(updated.id, updated);

    const activation: Source = { type: "APP_WORKFLOW", ref: "activate-character" };
    this.appendEntry(input.characterId, "character.lifecycle", { status: "ACTIVE" }, context, activation);
    this.appendEntry(
      input.characterId,
      "character.location",
      { locationId: input.startingLocationId },
      context,
      activation,
    );
    this.appendEntry(
      input.characterId,
      "entity.discoverability",
      { level: "CAMPAIGN" },
      context,
      activation,
    );

    this.eventSequence = Math.max(this.eventSequence + 1, updated.version);
    const eventId = `event-${this.eventSequence}` as EventId;
    return {
      character: structuredClone(updated),
      eventIds: [eventId],
    };
  }

  async recordCharacterCreated(
    input: CreateCharacterEventInput,
    _context: ActorContext,
  ): Promise<CharacterCommandResult> {
    this.creationWrites.push(structuredClone(input));

    const id = `character-${++this.characterSequence}` as CharacterId;
    const character: CharacterDetail = {
      id,
      version: ++this.eventSequence,
      campaignId: this.campaign.id,
      ownerUserId: input.ownerUserId,
      name: input.name,
      gameSystem: this.campaign.gameSystem,
      gameData: input.gameData,
      lifecycleStatus: "DRAFT",
      countsAgainstRosterLimit: false,
      createdAt: new Date().toISOString(),
    };
    this.characters.set(id, character);

    const eventId = `event-${this.eventSequence}` as EventId;
    return {
      character: structuredClone(character),
      eventIds: [eventId],
    };
  }

  async recordCharacterEdited(
    input: EditCharacterEventInput,
    _context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const character = this.characters.get(input.characterId);
    if (!character) {
      throw new Error(`Unknown character ${input.characterId}`);
    }

    this.editWrites.push(structuredClone(input));

    if (character.version !== input.expectedVersion) {
      throw new DomainError(
        "KB_CONFLICT",
        "The character changed after it was loaded.",
        {
          characterId: input.characterId,
          expectedVersion: input.expectedVersion,
          actualVersion: character.version,
        },
      );
    }

    const updated: CharacterDetail = {
      ...character,
      version: character.version + 1,
      name: input.name ?? character.name,
      gameData: input.gameDataPatch
        ? applyMergePatch(character.gameData, input.gameDataPatch)
        : structuredClone(character.gameData),
    };
    this.characters.set(updated.id, updated);

    const eventId = `event-${++this.eventSequence}` as EventId;
    return {
      character: structuredClone(updated),
      eventIds: [eventId],
    };
  }

  async recordCharacterLifecycleOverridden(
    input: LifecycleOverrideEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const character = this.characters.get(input.characterId);
    if (!character) {
      throw new Error(`Unknown character ${input.characterId}`);
    }

    const updated: CharacterDetail = {
      ...character,
      version: character.version + 1,
      lifecycleStatus: input.lifecycleStatus,
      countsAgainstRosterLimit: input.lifecycleStatus === "MISSING",
    };
    this.characters.set(updated.id, updated);

    this.appendEntry(
      input.characterId,
      "character.lifecycle",
      { status: input.lifecycleStatus },
      context,
      { type: "GM_ACTION" },
      input.reason === undefined ? undefined : { reason: input.reason },
    );

    const eventId = `event-${++this.eventSequence}` as EventId;
    return {
      character: structuredClone(updated),
      eventIds: [eventId],
    };
  }

  async recordCharacterTraveled(
    input: TravelCharacterEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const character = this.characters.get(input.characterId);
    if (!character) {
      throw new Error(`Unknown character ${input.characterId}`);
    }

    const location = this.locations.find(
      (candidate) => candidate.id === input.destinationLocationId,
    );
    if (!location) {
      throw new Error(`Unknown location ${input.destinationLocationId}`);
    }

    this.travelWrites.push(structuredClone(input));
    this.travelActors.push(structuredClone(context));

    const updated: CharacterDetail = {
      ...character,
      version: character.version + 1,
      currentLocation: { disclosed: true, entity: structuredClone(location) },
    };
    this.characters.set(updated.id, updated);

    const eventId = `event-${++this.eventSequence}` as EventId;
    return { character: structuredClone(updated), eventIds: [eventId] };
  }

  async recordCharacterRetired(
    input: RetireCharacterEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const character = this.characters.get(input.characterId);
    if (!character) {
      throw new Error(`Unknown character ${input.characterId}`);
    }

    const location = this.locations.find(
      (candidate) => candidate.id === input.locationId,
    );
    if (!location) {
      throw new Error(`Unknown location ${input.locationId}`);
    }

    this.retirementWrites.push(structuredClone(input));

    const updated: CharacterDetail = {
      ...character,
      version: character.version + 1,
      lifecycleStatus: "RETIRED",
      currentLocation: { disclosed: true, entity: structuredClone(location) },
      countsAgainstRosterLimit: false,
      retiredAt: new Date().toISOString(),
    };
    this.characters.set(updated.id, updated);

    const retirement: Source = { type: "APP_WORKFLOW", ref: "retire-character" };
    this.appendEntry(
      input.characterId,
      "character.lifecycle",
      { status: "RETIRED" },
      context,
      retirement,
      input.narrative === undefined ? undefined : { narrative: input.narrative },
      // Detail defaults to GM-only, which would keep a player from reading the
      // send-off they wrote for their own character (#171). OWNER is the owner
      // and GMs, so only another player loses access.
      "OWNER",
    );
    this.appendEntry(
      input.characterId,
      "character.location",
      { locationId: input.locationId },
      context,
      retirement,
    );

    const eventId = `event-${++this.eventSequence}` as EventId;
    return {
      character: structuredClone(updated),
      eventIds: [eventId],
    };
  }

  private toSummary(character: CharacterDetail): CharacterSummary {
    return {
      id: character.id,
      version: character.version,
      name: character.name,
      lifecycleStatus: character.lifecycleStatus,
      currentLocation: character.currentLocation
        ? structuredClone(character.currentLocation)
        : undefined,
      countsAgainstRosterLimit: character.countsAgainstRosterLimit,
    };
  }
}


