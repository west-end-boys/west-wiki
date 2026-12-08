import { DomainError } from "../domain/domain-error.js";
import type {
  CampaignView,
  CharacterCommandResult,
  CharacterDetail,
  CharacterId,
  CharacterSummary,
  EventId,
  LocationSummary,
  UserId,
} from "../index.js";
import type {
  ActivateCharacterEventInput,
  ActorContext,
  CreateCharacterEventInput,
  EditCharacterEventInput,
  KnowledgeBaseGateway,
  LifecycleOverrideAuditRecord,
  LifecycleOverrideEventInput,
  RetireCharacterEventInput,
  ViewerContext,
} from "./knowledge-base-gateway.js";

export interface InMemoryKnowledgeBaseSeed {
  campaign: CampaignView;
  characters?: CharacterDetail[];
  locations?: LocationSummary[];
  /** @deprecated Prefer locations; retained while older tests/seeds migrate. */
  startingLocations?: LocationSummary[];
}

/**
 * Test adapter that mimics the KB contract using in-memory projections.
 * It is not intended to model KB internals; it only provides deterministic
 * behavior for application-service tests until the real KB adapter exists.
 */
export class InMemoryKnowledgeBaseGateway implements KnowledgeBaseGateway {
  /**
   * Not exposed via KnowledgeBaseGateway - Campaign is application-owned
   * (doc/adr/002-application-owned-identity-and-scheduling-state.md).
   * Kept privately only to stamp campaignId/gameSystem on newly created
   * characters; sourcing that from CampaignStore instead is a follow-up.
   */
  private readonly campaign: CampaignView;
  private readonly characters = new Map<CharacterId, CharacterDetail>();
  private readonly locations: LocationSummary[];
  private eventSequence = 0;
  private characterSequence = 0;

  readonly activationWrites: ActivateCharacterEventInput[] = [];
  readonly creationWrites: CreateCharacterEventInput[] = [];
  readonly editWrites: EditCharacterEventInput[] = [];
  readonly lifecycleOverrideWrites: LifecycleOverrideAuditRecord[] = [];
  readonly retirementWrites: RetireCharacterEventInput[] = [];

  constructor(seed: InMemoryKnowledgeBaseSeed) {
    this.campaign = structuredClone(seed.campaign);
    this.locations = structuredClone(seed.locations ?? seed.startingLocations ?? []);

    for (const character of seed.characters ?? []) {
      this.characters.set(character.id, structuredClone(character));
    }
  }

  async listCharacters(
    ownerUserId: UserId,
    _context: ViewerContext,
  ): Promise<CharacterSummary[]> {
    return [...this.characters.values()]
      .filter((character) => character.ownerUserId === ownerUserId)
      .map((character) => this.toSummary(character));
  }

  async getCharacter(
    characterId: CharacterId,
    _context: ViewerContext,
  ): Promise<CharacterDetail | null> {
    const character = this.characters.get(characterId);
    return character ? structuredClone(character) : null;
  }

  async listLocations(_context: ViewerContext): Promise<LocationSummary[]> {
    return structuredClone(this.locations);
  }

  async listStartingLocations(
    _context: ViewerContext,
  ): Promise<LocationSummary[]> {
    return structuredClone(
      this.locations.filter((location) => location.allowsCharacterActivation),
    );
  }

  async recordCharacterActivated(
    input: ActivateCharacterEventInput,
    _context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const character = this.characters.get(input.characterId);
    if (!character) {
      throw new Error(`Unknown character ${input.characterId}`);
    }

    const location = this.locations.find(
      (candidate) =>
        candidate.id === input.startingLocationId &&
        candidate.allowsCharacterActivation,
    );
    if (!location) {
      throw new Error(`Unknown starting location ${input.startingLocationId}`);
    }

    this.activationWrites.push(structuredClone(input));

    const updated: CharacterDetail = {
      ...character,
      version: character.version + 1,
      lifecycleStatus: "ACTIVE",
      currentLocation: structuredClone(location),
      countsAgainstRosterLimit: true,
    };
    this.characters.set(updated.id, updated);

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

    const previousStatus = character.lifecycleStatus;
    const updated: CharacterDetail = {
      ...character,
      version: character.version + 1,
      lifecycleStatus: input.lifecycleStatus,
      countsAgainstRosterLimit: input.lifecycleStatus === "MISSING",
    };
    this.characters.set(updated.id, updated);

    this.lifecycleOverrideWrites.push({
      characterId: input.characterId,
      actorUserId: context.userId,
      occurredAt: new Date().toISOString(),
      previousStatus,
      resultingStatus: input.lifecycleStatus,
      reason: input.reason,
    });

    const eventId = `event-${++this.eventSequence}` as EventId;
    return {
      character: structuredClone(updated),
      eventIds: [eventId],
    };
  }

  async recordCharacterRetired(
    input: RetireCharacterEventInput,
    _context: ActorContext,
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
      currentLocation: structuredClone(location),
      countsAgainstRosterLimit: false,
      retiredAt: new Date().toISOString(),
    };
    this.characters.set(updated.id, updated);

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


function applyMergePatch(
  target: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const result = structuredClone(target);

  for (const [key, value] of Object.entries(patch)) {
    if (value === null) {
      delete result[key];
    } else if (
      typeof value === "object" &&
      value !== null &&
      !Array.isArray(value)
    ) {
      const current =
        typeof result[key] === "object" &&
        result[key] !== null &&
        !Array.isArray(result[key])
          ? result[key] as Record<string, unknown>
          : {};
      result[key] = applyMergePatch(current, value as Record<string, unknown>);
    } else {
      result[key] = structuredClone(value);
    }
  }

  return result;
}
