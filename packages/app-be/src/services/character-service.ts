import type {
  ActivateCharacterRequest,
  CharacterCommandResult,
  CharacterId,
  CharacterLifecycleStatus,
  CreateCharacterRequest,
  EditCharacterRequest,
  LifecycleOverrideRequest,
  RetireCharacterRequest,
} from "../index.js";
import { DomainError } from "../domain/domain-error.js";
import {
  shadowdarkCharacterOptions,
  type CharacterOptions,
} from "../game-system/character-options.js";
import { validateGameSystemCharacterData } from "./game-system-character-validator.js";
import type {
  KnowledgeBaseGateway,
  ActorContext,
} from "../kb/knowledge-base-gateway.js";
import type { CampaignStore } from "../store/campaign-store.js";

const RETIREMENT_ELIGIBLE_STATUSES: ReadonlySet<CharacterLifecycleStatus> =
  new Set(["ACTIVE", "MISSING"]);

export class CharacterService {
  constructor(
    private readonly kb: KnowledgeBaseGateway,
    private readonly campaignStore: CampaignStore,
    /** What activation checks ancestry, class and alignment against (#211). */
    private readonly characterOptions: CharacterOptions = shadowdarkCharacterOptions(),
  ) {}

  async activateCharacter(
    characterId: CharacterId,
    request: ActivateCharacterRequest,
    context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const [character, ownedCharacters, locations] = await Promise.all(
      [
        this.kb.getCharacter(characterId, context),
        this.kb.listCharacters(context.userId, context),
        this.kb.listLocations(context),
      ],
    );

    if (!character) {
      throw new DomainError("NOT_FOUND", "Character was not found.");
    }

    if (character.ownerUserId !== context.userId) {
      throw new DomainError(
        "FORBIDDEN",
        "Only the character owner may activate this character.",
      );
    }

    if (character.lifecycleStatus !== "DRAFT") {
      throw new DomainError(
        "CHARACTER_NOT_DRAFT",
        "Only draft characters may be activated.",
        { lifecycleStatus: character.lifecycleStatus },
      );
    }

    const campaign = await this.campaignStore.getCampaign();
    if (!campaign) {
      throw new DomainError("NOT_FOUND", "Campaign was not found.");
    }

    validateGameSystemCharacterData(
      character.gameSystem,
      character.gameData,
      this.characterOptions,
    );

    const rosterCount = ownedCharacters.filter(
      (candidate) =>
        candidate.lifecycleStatus === "ACTIVE" ||
        candidate.lifecycleStatus === "MISSING",
    ).length;

    if (rosterCount >= campaign.characterRules.maxRosterSize) {
      throw new DomainError(
        "ROSTER_LIMIT_REACHED",
        "The player has no available character roster slots.",
        {
          current: rosterCount,
          maximum: campaign.characterRules.maxRosterSize,
        },
      );
    }

    // Where a character may start is campaign configuration (ADR 005); the
    // location must also be one the KB knows.
    const isStartingLocation = campaign.characterRules.startingLocationIds.includes(
      request.startingLocationId,
    );
    const isKnownLocation = locations.some((location) => location.id === request.startingLocationId);

    if (!isStartingLocation || !isKnownLocation) {
      throw new DomainError(
        "INVALID_STARTING_LOCATION",
        "The requested location is not a valid character starting location.",
        { startingLocationId: request.startingLocationId },
      );
    }

    if (campaign.characterRules.activationPolicy !== "AUTOMATIC") {
      throw new DomainError(
        "DOMAIN_VALIDATION_FAILED",
        "This campaign requires GM approval before character activation.",
        { activationPolicy: campaign.characterRules.activationPolicy },
      );
    }

    return this.kb.recordCharacterActivated(
      {
        characterId,
        startingLocationId: request.startingLocationId,
      },
      context,
    );
  }

  async createDraftCharacter(
    request: CreateCharacterRequest,
    context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const name = request.name?.trim();
    if (!name) {
      throw new DomainError(
        "INVALID_REQUEST",
        "Character name is required.",
      );
    }

    return this.kb.recordCharacterCreated(
      {
        name,
        gameData: request.gameData ?? {},
        ownerUserId: context.userId,
      },
      context,
    );
  }

  async editCharacter(
    characterId: CharacterId,
    request: EditCharacterRequest,
    context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const character = await this.kb.getCharacter(characterId, context);

    if (!character) {
      throw new DomainError("NOT_FOUND", "Character was not found.");
    }

    if (character.ownerUserId !== context.userId) {
      throw new DomainError(
        "FORBIDDEN",
        "Only the character owner may edit this character.",
      );
    }

    if (character.lifecycleStatus !== "DRAFT") {
      throw new DomainError(
        "CHARACTER_NOT_ELIGIBLE",
        "Ordinary player editing is currently limited to draft characters.",
        { lifecycleStatus: character.lifecycleStatus },
      );
    }

    if (!Number.isInteger(request.expectedVersion) || request.expectedVersion < 0) {
      throw new DomainError(
        "INVALID_REQUEST",
        "Character expectedVersion must be a non-negative integer.",
      );
    }

    const hasName = request.name !== undefined;
    const hasGameData = request.gameData !== undefined;
    if (!hasName && !hasGameData) {
      throw new DomainError(
        "INVALID_REQUEST",
        "At least one editable field is required.",
      );
    }

    let name: string | undefined;
    if (hasName) {
      name = request.name?.trim();
      if (!name) {
        throw new DomainError(
          "INVALID_REQUEST",
          "Character name cannot be blank.",
        );
      }
    }

    if (
      hasGameData &&
      (request.gameData === null ||
        typeof request.gameData !== "object" ||
        Array.isArray(request.gameData))
    ) {
      throw new DomainError(
        "INVALID_REQUEST",
        "Character gameData must be an object.",
      );
    }

    return this.kb.recordCharacterEdited(
      {
        characterId,
        expectedVersion: request.expectedVersion,
        name,
        gameDataPatch: request.gameData,
      },
      context,
    );
  }

  async overrideCharacterLifecycle(
    characterId: CharacterId,
    request: LifecycleOverrideRequest,
    context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const character = await this.kb.getCharacter(characterId, context);

    if (!character) {
      throw new DomainError("NOT_FOUND", "Character was not found.");
    }

    const allowedTargets = new Set(["MISSING", "DEAD", "ARCHIVED"]);
    if (!allowedTargets.has(request.lifecycleStatus)) {
      throw new DomainError(
        "INVALID_REQUEST",
        "Lifecycle override must target MISSING, DEAD, or ARCHIVED.",
        { lifecycleStatus: request.lifecycleStatus },
      );
    }

    if (character.lifecycleStatus === request.lifecycleStatus) {
      throw new DomainError(
        "DOMAIN_VALIDATION_FAILED",
        "Character is already in the requested lifecycle state.",
        { lifecycleStatus: request.lifecycleStatus },
      );
    }

    if (request.lifecycleStatus === "MISSING" && !character.currentLocation) {
      throw new DomainError(
        "DOMAIN_VALIDATION_FAILED",
        "A missing character must retain a valid campaign location.",
        { lifecycleStatus: character.lifecycleStatus },
      );
    }

    const reason = request.reason?.trim();

    return this.kb.recordCharacterLifecycleOverridden(
      {
        characterId,
        lifecycleStatus: request.lifecycleStatus,
        reason: reason || undefined,
      },
      context,
    );
  }

  async retireCharacter(
    characterId: CharacterId,
    request: RetireCharacterRequest,
    context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const [character, knownLocations] = await Promise.all([
      this.kb.getCharacter(characterId, context),
      this.kb.listLocations(context),
    ]);

    if (!character) {
      throw new DomainError("NOT_FOUND", "Character was not found.");
    }

    if (character.ownerUserId !== context.userId) {
      throw new DomainError(
        "FORBIDDEN",
        "Only the character owner may retire this character.",
      );
    }

    if (!RETIREMENT_ELIGIBLE_STATUSES.has(character.lifecycleStatus)) {
      throw new DomainError(
        "CHARACTER_NOT_ELIGIBLE",
        "Only active or missing characters may be retired.",
        { lifecycleStatus: character.lifecycleStatus },
      );
    }

    const location = knownLocations.find(
      (candidate) => candidate.id === request.locationId,
    );

    if (!location) {
      throw new DomainError(
        "INVALID_LOCATION",
        "The requested retirement location was not found.",
        { locationId: request.locationId },
      );
    }

    return this.kb.recordCharacterRetired(
      {
        characterId,
        locationId: request.locationId,
        narrative: request.narrative,
      },
      context,
    );
  }
}
