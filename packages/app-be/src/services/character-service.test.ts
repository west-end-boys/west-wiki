import type { Reference } from "@west-wiki/contract";
import { describe, expect, it } from "vitest";

import { DEFAULT_DOWNTIME_TYPES } from "../index.js";
import type {
  CharacterId,
  CampaignView,
  CharacterDetail,
  LocationSummary,
} from "../index.js";
import { DomainError } from "../domain/domain-error.js";
import { InMemoryKnowledgeBaseGateway } from "../kb/in-memory-knowledge-base-gateway.js";
import type { ActorContext } from "../kb/knowledge-base-gateway.js";
import { InMemoryCampaignStore } from "../store/in-memory-campaign-store.js";
import { CharacterService } from "./character-service.js";

const campaign: CampaignView = {
  id: "western-reaches",
  name: "Western Reaches",
  gameSystem: "shadowdark",
  timezone: "America/Chicago",
  characterRules: {
    maxRosterSize: 3,
    activationPolicy: "AUTOMATIC",
    startingLocationIds: ["marins-hold"],
  },
  downtimeRules: {
    maxActivitiesBetweenExpeditions: 1,
    types: [...DEFAULT_DOWNTIME_TYPES],
  },
  travelRules: { durationDays: 14 },
};

const marinsHold: LocationSummary = {
  id: "marins-hold",
  name: "Marin's Hold",
  kind: "settlement",
  scale: "village",
  regionId: "gloaming",
};

const context: ActorContext = {
  userId: "player-1",
  viewerRole: "PLAYER",
};

const campaignStore = new InMemoryCampaignStore({ campaign });

const validShadowdarkGameData = {
  level: 1,
  xp: 0,
  ancestry: "dwarf",
  class: "fighter",
  stats: {
    strength: 14,
    dexterity: 10,
    constitution: 13,
    intelligence: 9,
    wisdom: 11,
    charisma: 8,
  },
  hp: 8,
  background: "soldier",
  alignment: "lawful",
  talents: ["weapon mastery"],
  title: "squire",
  gear: ["longsword", "shield"],
};

function character(
  id: string,
  lifecycleStatus: CharacterDetail["lifecycleStatus"],
): CharacterDetail {
  return {
    id,
    version: 1,
    campaignId: campaign.id,
    ownerUserId: context.userId,
    name: id,
    gameSystem: "shadowdark",
    gameData: validShadowdarkGameData,
    lifecycleStatus,
    currentLocation:
      lifecycleStatus === "DRAFT"
        ? undefined
        : { disclosed: true as const, entity: marinsHold },
    countsAgainstRosterLimit:
      lifecycleStatus === "ACTIVE" || lifecycleStatus === "MISSING",
    createdAt: "2026-08-24T00:00:00Z",
  };
}

/** Where the character is, when the viewer may be told. */
function placeOf(character: { currentLocation?: Reference<LocationSummary> } | null | undefined) {
  return character?.currentLocation?.disclosed === true ? character.currentLocation.entity : undefined;
}

describe("CharacterService", () => {
  it("activates an eligible draft character and records the KB write", async () => {
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", "DRAFT")],
      locations: [marinsHold],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = await service.activateCharacter(
      "tordek",
      { startingLocationId: marinsHold.id },
      context,
    );

    expect(result.character.lifecycleStatus).toBe("ACTIVE");
    expect(placeOf(result.character)?.id).toBe(marinsHold.id);
    expect(result.character.countsAgainstRosterLimit).toBe(true);
    expect(result.eventIds).toHaveLength(1);
    expect(kb.activationWrites).toEqual([
      { characterId: "tordek", startingLocationId: marinsHold.id },
    ]);
  });

  it("rejects activation when required game-system data is missing without writing to the KB", async () => {
    const draft = {
      ...character("tordek", "DRAFT"),
      gameData: {},
    };
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [draft],
      locations: [marinsHold],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = service.activateCharacter(
      "tordek",
      { startingLocationId: marinsHold.id },
      context,
    );

    await expect(result).rejects.toBeInstanceOf(DomainError);
    await expect(result).rejects.toMatchObject({
      code: "INVALID_GAME_DATA",
      details: {
        gameSystem: "shadowdark",
        missingFields: expect.arrayContaining([
          "level",
          "xp",
          "ancestry",
          "stats",
          "hp",
          "background",
          "alignment",
          "gear",
        ]),
      },
    });
    expect(kb.activationWrites).toHaveLength(0);
  });

  it("accepts a complete 0-level Shadowdark character without class-only fields", async () => {
    const zeroLevel = {
      ...character("tordek", "DRAFT"),
      gameData: {
        level: 0,
        xp: 0,
        ancestry: "human",
        stats: {
          strength: 10,
          dexterity: 10,
          constitution: 10,
          intelligence: 10,
          wisdom: 10,
          charisma: 10,
        },
        hp: 1,
        background: "urchin",
        alignment: "neutral",
        gear: ["torch"],
      },
    };
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [zeroLevel],
      locations: [marinsHold],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = await service.activateCharacter(
      "tordek",
      { startingLocationId: marinsHold.id },
      context,
    );

    expect(result.character.lifecycleStatus).toBe("ACTIVE");
    expect(kb.activationWrites).toHaveLength(1);
  });

  it("rejects a 1st-level Shadowdark character missing class readiness fields", async () => {
    const incomplete = {
      ...character("tordek", "DRAFT"),
      gameData: {
        level: 1,
        xp: 0,
        ancestry: "dwarf",
        stats: {},
        hp: 8,
        background: "soldier",
        alignment: "lawful",
        gear: [],
      },
    };
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [incomplete],
      locations: [marinsHold],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = service.activateCharacter(
      "tordek",
      { startingLocationId: marinsHold.id },
      context,
    );

    await expect(result).rejects.toMatchObject({
      code: "INVALID_GAME_DATA",
      details: {
        gameSystem: "shadowdark",
        missingFields: ["class", "talents", "title"],
      },
    });
    expect(kb.activationWrites).toHaveLength(0);
  });

  describe("options the rules close off", () => {
    /** Activate Tordek with some of his game data replaced. */
    function activateWith(
      changes: Record<string, unknown>,
      service?: (kb: InMemoryKnowledgeBaseGateway) => CharacterService,
    ) {
      const draft = {
        ...character("tordek", "DRAFT"),
        gameData: { ...validShadowdarkGameData, ...changes },
      };
      const kb = new InMemoryKnowledgeBaseGateway({
        campaign,
        characters: [draft],
        locations: [marinsHold],
      });
      const build = service ?? ((gateway) => new CharacterService(gateway, campaignStore));
      const result = build(kb).activateCharacter(
        "tordek",
        { startingLocationId: marinsHold.id },
        context,
      );
      return { kb, result };
    }

    it("refuses a class that is not one of the game's, naming it", async () => {
      const { kb, result } = activateWith({ class: "Sea Wolf" });

      await expect(result).rejects.toMatchObject({
        code: "INVALID_GAME_DATA",
        details: { gameSystem: "shadowdark", unlistedFields: [{ field: "class", value: "Sea Wolf" }] },
      });
      expect(kb.activationWrites).toHaveLength(0);
    });

    it("names every field that is not one of the game's options", async () => {
      const { result } = activateWith({ ancestry: "Gnome", class: "Sea Wolf", alignment: "Lawful Good" });

      await expect(result).rejects.toMatchObject({
        details: {
          unlistedFields: [
            { field: "ancestry", value: "Gnome" },
            { field: "class", value: "Sea Wolf" },
            { field: "alignment", value: "Lawful Good" },
          ],
        },
      });
    });

    it("accepts an option that differs only in case or spacing", async () => {
      const { result } = activateWith({ ancestry: " DWARF ", class: "Fighter", alignment: "Lawful" });

      await expect(result).resolves.toMatchObject({ character: { lifecycleStatus: "ACTIVE" } });
    });

    it("checks against the options it is given", async () => {
      const options = {
        gameSystem: "shadowdark",
        source: "test",
        alignments: [{ id: "lawful", name: "Lawful" }],
        ancestries: [{ id: "dwarf", name: "Dwarf" }],
        classes: [{ id: "sea-wolf", name: "Sea Wolf" }],
      };
      const { result } = activateWith(
        { class: "Sea Wolf" },
        (gateway) => new CharacterService(gateway, campaignStore, options),
      );

      await expect(result).resolves.toMatchObject({ character: { lifecycleStatus: "ACTIVE" } });
    });
  });

  it("rejects activation when the roster is full without writing to the KB", async () => {
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [
        character("tordek", "DRAFT"),
        character("brenna", "ACTIVE"),
        character("osric", "ACTIVE"),
        character("kell", "MISSING"),
      ],
      locations: [marinsHold],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = service.activateCharacter(
      "tordek",
      { startingLocationId: marinsHold.id },
      context,
    );

    await expect(result).rejects.toBeInstanceOf(DomainError);
    await expect(result).rejects.toMatchObject({
      code: "ROSTER_LIMIT_REACHED",
      details: { current: 3, maximum: 3 },
    });
    expect(kb.activationWrites).toHaveLength(0);
  });

  it("rejects activation of a character that does not exist", async () => {
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", "DRAFT")],
      locations: [marinsHold],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = service.activateCharacter(
      "unknown-character",
      { startingLocationId: marinsHold.id },
      context,
    );

    await expect(result).rejects.toBeInstanceOf(DomainError);
    await expect(result).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(kb.activationWrites).toHaveLength(0);
  });

  it("rejects activation when the requester does not own the character", async () => {
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [
        { ...character("tordek", "DRAFT"), ownerUserId: "someone-else" },
      ],
      locations: [marinsHold],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = service.activateCharacter(
      "tordek",
      { startingLocationId: marinsHold.id },
      context,
    );

    // Not FORBIDDEN: a draft is discoverable only by its owner, so the KB
    // answers "no such character" before ownership is considered. That is the
    // better answer - FORBIDDEN would confirm the draft exists. The service's
    // own ownership check stays as defence in depth for a gateway that hands
    // back more than this one does.
    await expect(result).rejects.toBeInstanceOf(DomainError);
    await expect(result).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(kb.activationWrites).toHaveLength(0);
  });

  it("rejects activation of a character that is not a draft", async () => {
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", "ACTIVE")],
      locations: [marinsHold],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = service.activateCharacter(
      "tordek",
      { startingLocationId: marinsHold.id },
      context,
    );

    await expect(result).rejects.toBeInstanceOf(DomainError);
    await expect(result).rejects.toMatchObject({
      code: "CHARACTER_NOT_DRAFT",
      details: { lifecycleStatus: "ACTIVE" },
    });
    expect(kb.activationWrites).toHaveLength(0);
  });

  it("rejects activation at a location the campaign does not list, even one the KB has", async () => {
    // Starting locations are campaign configuration (ADR 005). Wardenwood
    // exists in the KB, but this campaign lists only Marin's Hold.
    const wardenwood: LocationSummary = {
      id: "wardenwood",
      name: "Wardenwood",
      kind: "settlement",
      scale: "village",
      regionId: "gloaming",
    };
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", "DRAFT")],
      locations: [marinsHold, wardenwood],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = service.activateCharacter(
      "tordek",
      { startingLocationId: wardenwood.id },
      context,
    );

    await expect(result).rejects.toBeInstanceOf(DomainError);
    await expect(result).rejects.toMatchObject({
      code: "INVALID_STARTING_LOCATION",
      details: { startingLocationId: wardenwood.id },
    });
    expect(kb.activationWrites).toHaveLength(0);
  });

  it("rejects activation at a listed starting location the KB does not have", async () => {
    const ghostTownCampaign: CampaignView = {
      ...campaign,
      characterRules: { ...campaign.characterRules, startingLocationIds: ["ghost-town"] },
    };
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign: ghostTownCampaign,
      characters: [character("tordek", "DRAFT")],
      locations: [marinsHold],
    });
    const service = new CharacterService(
      kb,
      new InMemoryCampaignStore({ campaign: ghostTownCampaign }),
    );

    const result = service.activateCharacter("tordek", { startingLocationId: "ghost-town" }, context);

    await expect(result).rejects.toMatchObject({
      code: "INVALID_STARTING_LOCATION",
      details: { startingLocationId: "ghost-town" },
    });
    expect(kb.activationWrites).toHaveLength(0);
  });

  it("rejects standard activation when the campaign requires GM approval", async () => {
    const gmApprovalCampaign: CampaignView = {
      ...campaign,
      characterRules: { ...campaign.characterRules, activationPolicy: "GM_APPROVAL" },
    };
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign: gmApprovalCampaign,
      characters: [character("tordek", "DRAFT")],
      locations: [marinsHold],
    });
    const service = new CharacterService(
      kb,
      new InMemoryCampaignStore({ campaign: gmApprovalCampaign }),
    );

    const result = service.activateCharacter(
      "tordek",
      { startingLocationId: marinsHold.id },
      context,
    );

    await expect(result).rejects.toBeInstanceOf(DomainError);
    await expect(result).rejects.toMatchObject({
      code: "DOMAIN_VALIDATION_FAILED",
      details: { activationPolicy: "GM_APPROVAL" },
    });
    expect(kb.activationWrites).toHaveLength(0);
  });
});

describe("CharacterService.createDraftCharacter", () => {
  it("creates a draft character owned by the requesting player", async () => {
    const kb = new InMemoryKnowledgeBaseGateway({ campaign });
    const service = new CharacterService(kb, campaignStore);

    const result = await service.createDraftCharacter(
      { name: "Tordek", gameData: { class: "fighter" } },
      context,
    );

    expect(result.character.name).toBe("Tordek");
    expect(result.character.ownerUserId).toBe(context.userId);
    expect(result.character.lifecycleStatus).toBe("DRAFT");
    expect(result.character.currentLocation).toBeUndefined();
    expect(result.character.countsAgainstRosterLimit).toBe(false);
    expect(result.character.gameData).toEqual({ class: "fighter" });
    expect(result.eventIds).toHaveLength(1);
    expect(kb.creationWrites).toEqual([
      { name: "Tordek", gameData: { class: "fighter" }, ownerUserId: context.userId },
    ]);
  });

  it("rejects creation with a blank name without writing to the KB", async () => {
    const kb = new InMemoryKnowledgeBaseGateway({ campaign });
    const service = new CharacterService(kb, campaignStore);

    const result = service.createDraftCharacter({ name: "   " }, context);

    await expect(result).rejects.toBeInstanceOf(DomainError);
    await expect(result).rejects.toMatchObject({ code: "INVALID_REQUEST" });
    expect(kb.creationWrites).toHaveLength(0);
  });
});

describe("CharacterService.editCharacter", () => {
  it("allows an owner to freely edit a draft character", async () => {
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", "DRAFT")],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = await service.editCharacter(
      "tordek",
      {
        expectedVersion: 1,
        name: "  Tordek Ironhand  ",
        gameData: { ancestry: "dwarf" },
      },
      context,
    );

    expect(result.character.name).toBe("Tordek Ironhand");
    expect(result.character.gameData).toEqual({
      ...validShadowdarkGameData,
      ancestry: "dwarf",
    });
    expect(result.eventIds).toHaveLength(1);
    expect(kb.editWrites).toEqual([
      {
        characterId: "tordek",
        expectedVersion: 1,
        name: "Tordek Ironhand",
        gameDataPatch: { ancestry: "dwarf" },
      },
    ]);
  });

  it("rejects a non-owner without writing an edit event", async () => {
    // ACTIVE, so the viewer can discover it: this is the case where ownership
    // is what refuses the edit, and FORBIDDEN is the honest answer.
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [
        { ...character("tordek", "ACTIVE"), ownerUserId: "someone-else" },
      ],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = service.editCharacter(
      "tordek",
      { expectedVersion: 1, name: "Stolen Name" },
      context,
    );

    await expect(result).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(kb.editWrites).toHaveLength(0);
  });

  it("rejects ordinary player editing after activation", async () => {
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", "ACTIVE")],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = service.editCharacter(
      "tordek",
      { expectedVersion: 1, gameData: { level: 10 } },
      context,
    );

    await expect(result).rejects.toMatchObject({
      code: "CHARACTER_NOT_ELIGIBLE",
      details: { lifecycleStatus: "ACTIVE" },
    });
    expect(kb.editWrites).toHaveLength(0);
  });

  it("allows an incomplete draft gameData edit without activation validation", async () => {
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", "DRAFT")],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = await service.editCharacter(
      "tordek",
      { expectedVersion: 1, gameData: {} },
      context,
    );

    expect(result.character.gameData).toEqual(validShadowdarkGameData);
    expect(kb.editWrites).toHaveLength(1);
  });

  it("rejects an edit with no editable fields", async () => {
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", "DRAFT")],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = service.editCharacter("tordek", { expectedVersion: 1 }, context);

    await expect(result).rejects.toMatchObject({ code: "INVALID_REQUEST" });
    expect(kb.editWrites).toHaveLength(0);
  });
});

describe("CharacterService.overrideCharacterLifecycle", () => {
  const gmContext: ActorContext = {
    userId: "gm-1",
    viewerRole: "GM",
  };

  /**
   * The character's lifecycle facts as the acting GM may see them.
   *
   * Asserted through the gateway's history read rather than a side list the
   * gateway kept for tests: provenance is the record (ADR 006), and a list
   * only the tests could see proved the write happened, not that anyone could
   * read it back.
   */
  const lifecycleHistory = async (kb: InMemoryKnowledgeBaseGateway, id: CharacterId) =>
    ((await kb.getCharacterHistory(id, gmContext)) ?? []).filter(
      (entry) => entry.factType === "character.lifecycle",
    );

  it("marks an active character missing and preserves roster/location invariants", async () => {
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", "ACTIVE")],
      locations: [marinsHold],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = await service.overrideCharacterLifecycle(
      "tordek",
      { lifecycleStatus: "MISSING", reason: "Lost beyond the Barrows" },
      gmContext,
    );

    expect(result.character.lifecycleStatus).toBe("MISSING");
    expect(result.character.countsAgainstRosterLimit).toBe(true);
    expect(placeOf(result.character)?.id).toBe(marinsHold.id);
    const [override, ...rest] = await lifecycleHistory(kb, "tordek");
    expect(rest).toEqual([]);
    expect(override).toMatchObject({
      factType: "character.lifecycle",
      effect: { status: "MISSING" },
      detail: { reason: "Lost beyond the Barrows" },
      superseded: false,
    });
    expect(override?.provenance).toMatchObject({
      redacted: false,
      author: { userId: gmContext.userId, tier: "GM" },
      recordedAt: expect.any(String),
    });
  });

  it("marks a character dead and removes it from the roster", async () => {
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", "ACTIVE")],
      locations: [marinsHold],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = await service.overrideCharacterLifecycle(
      "tordek",
      { lifecycleStatus: "DEAD" },
      gmContext,
    );

    expect(result.character.lifecycleStatus).toBe("DEAD");
    expect(result.character.countsAgainstRosterLimit).toBe(false);
    expect(placeOf(result.character)?.id).toBe(marinsHold.id);
  });

  it("archives a historical character", async () => {
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", "DEAD")],
      locations: [marinsHold],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = await service.overrideCharacterLifecycle(
      "tordek",
      { lifecycleStatus: "ARCHIVED" },
      gmContext,
    );

    expect(result.character.lifecycleStatus).toBe("ARCHIVED");
    expect(result.character.countsAgainstRosterLimit).toBe(false);
  });

  it("rejects marking a character missing when it has no location", async () => {
    // Explicitly an ACTIVE character with no location, not a draft. The guard
    // is defensive against a KB that reports a character without one; a draft
    // used to stand in for that state, but a GM can no longer discover one, so
    // the subject has to say what it means.
    const located = { ...character("tordek", "ACTIVE"), currentLocation: undefined };
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [located],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = service.overrideCharacterLifecycle(
      "tordek",
      { lifecycleStatus: "MISSING" },
      gmContext,
    );

    await expect(result).rejects.toMatchObject({
      code: "DOMAIN_VALIDATION_FAILED",
    });
    expect(await lifecycleHistory(kb, "tordek")).toEqual([]);
  });

  it("rejects a no-op lifecycle override", async () => {
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", "DEAD")],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = service.overrideCharacterLifecycle(
      "tordek",
      { lifecycleStatus: "DEAD" },
      gmContext,
    );

    await expect(result).rejects.toMatchObject({
      code: "DOMAIN_VALIDATION_FAILED",
    });
    expect(await lifecycleHistory(kb, "tordek")).toEqual([]);
  });
});

describe("CharacterService.retireCharacter", () => {
  it("retires an eligible active character and preserves the retirement location", async () => {
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", "ACTIVE")],
      locations: [marinsHold],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = await service.retireCharacter(
      "tordek",
      { locationId: marinsHold.id, narrative: "Opens a tavern." },
      context,
    );

    expect(result.character.lifecycleStatus).toBe("RETIRED");
    expect(placeOf(result.character)?.id).toBe(marinsHold.id);
    expect(result.character.countsAgainstRosterLimit).toBe(false);
    expect(result.eventIds).toHaveLength(1);
    expect(kb.retirementWrites).toEqual([
      {
        characterId: "tordek",
        locationId: marinsHold.id,
        narrative: "Opens a tavern.",
      },
    ]);
  });

  it("allows retirement at a known location that is not a character starting location", async () => {
    const hermitsRest: LocationSummary = {
      id: "hermits-rest",
      name: "Hermit's Rest",
      kind: "point-of-interest",
      regionId: "gloaming",
    };
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", "ACTIVE")],
      locations: [marinsHold, hermitsRest],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = await service.retireCharacter(
      "tordek",
      { locationId: hermitsRest.id },
      context,
    );

    expect(result.character.lifecycleStatus).toBe("RETIRED");
    expect(placeOf(result.character)?.id).toBe(hermitsRest.id);
  });

  it("retires an eligible missing character", async () => {
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("kell", "MISSING")],
      locations: [marinsHold],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = await service.retireCharacter(
      "kell",
      { locationId: marinsHold.id },
      context,
    );

    expect(result.character.lifecycleStatus).toBe("RETIRED");
  });

  it("rejects retirement of a character that does not exist", async () => {
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      locations: [marinsHold],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = service.retireCharacter(
      "unknown-character",
      { locationId: marinsHold.id },
      context,
    );

    await expect(result).rejects.toBeInstanceOf(DomainError);
    await expect(result).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(kb.retirementWrites).toHaveLength(0);
  });

  it("rejects retirement when the requester does not own the character", async () => {
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [
        { ...character("tordek", "ACTIVE"), ownerUserId: "someone-else" },
      ],
      locations: [marinsHold],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = service.retireCharacter(
      "tordek",
      { locationId: marinsHold.id },
      context,
    );

    await expect(result).rejects.toBeInstanceOf(DomainError);
    await expect(result).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(kb.retirementWrites).toHaveLength(0);
  });

  it("rejects retirement of an ineligible (draft) character", async () => {
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", "DRAFT")],
      locations: [marinsHold],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = service.retireCharacter(
      "tordek",
      { locationId: marinsHold.id },
      context,
    );

    await expect(result).rejects.toBeInstanceOf(DomainError);
    await expect(result).rejects.toMatchObject({
      code: "CHARACTER_NOT_ELIGIBLE",
      details: { lifecycleStatus: "DRAFT" },
    });
    expect(kb.retirementWrites).toHaveLength(0);
  });

  it("rejects retirement at an unknown location", async () => {
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", "ACTIVE")],
      locations: [marinsHold],
    });
    const service = new CharacterService(kb, campaignStore);

    const result = service.retireCharacter(
      "tordek",
      { locationId: "unknown-location" },
      context,
    );

    await expect(result).rejects.toBeInstanceOf(DomainError);
    await expect(result).rejects.toMatchObject({
      code: "INVALID_LOCATION",
      details: { locationId: "unknown-location" },
    });
    expect(kb.retirementWrites).toHaveLength(0);
  });
});
