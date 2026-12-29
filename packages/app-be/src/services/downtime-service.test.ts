import { describe, expect, it } from "vitest";

import { DEFAULT_DOWNTIME_TYPES } from "../index.js";
import type {
  CampaignView,
  CharacterCommitment,
  CharacterDetail,
  LocalDate,
  LocationSummary,
} from "../index.js";
import { DomainError } from "../domain/domain-error.js";
import { InMemoryKnowledgeBaseGateway } from "../kb/in-memory-knowledge-base-gateway.js";
import type { ActorContext } from "../kb/knowledge-base-gateway.js";
import { InMemoryCampaignStore } from "../store/in-memory-campaign-store.js";
import { InMemoryCharacterCommitmentStore } from "../store/in-memory-character-commitment-store.js";
import { CommitmentService } from "./commitment-service.js";
import { DowntimeService } from "./downtime-service.js";

const campaign: CampaignView = {
  id: "western-reaches",
  name: "Western Reaches",
  gameSystem: "shadowdark",
  timezone: "America/Chicago",
  characterRules: { maxRosterSize: 3, activationPolicy: "AUTOMATIC", startingLocationIds: ["marins-hold"] },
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

const wardenwood: LocationSummary = {
  id: "wardenwood",
  name: "Wardenwood",
  kind: "settlement",
  scale: "village",
  regionId: "gloaming",
};

/** Somewhere to explore, not somewhere to travel to (ADR 005). */
const castleRuins: LocationSummary = {
  id: "myre-castle-ruins",
  name: "Myre Castle Ruins",
  kind: "point-of-interest",
  regionId: "gloaming",
};

const context: ActorContext = {
  userId: "player-1",
  viewerRole: "PLAYER",
};

function character(
  lifecycleStatus: CharacterDetail["lifecycleStatus"] = "ACTIVE",
): CharacterDetail {
  return {
    id: "tordek",
    version: 1,
    campaignId: campaign.id,
    ownerUserId: context.userId,
    name: "Tordek",
    gameSystem: "shadowdark",
    gameData: {},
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

/** "Today" for these tests unless one says otherwise. */
const TODAY = "2026-09-01";

function serviceFor(
  characterProjection: CharacterDetail = character(),
  commitments = new InMemoryCharacterCommitmentStore(),
  today: LocalDate = TODAY,
): DowntimeService {
  const kb = new InMemoryKnowledgeBaseGateway({
    campaign,
    characters: [characterProjection],
    locations: [marinsHold, wardenwood, castleRuins],
  });
  return new DowntimeService(
    kb,
    new CommitmentService(commitments, { today: () => today }),
    new InMemoryCampaignStore({ campaign }),
  );
}

/** A commitment Tordek already has. */
function existing(overrides: Partial<CharacterCommitment>): CharacterCommitment {
  return {
    id: "existing-1",
    characterId: "tordek",
    type: "CAROUSING",
    startDate: "2026-11-12",
    endDate: "2026-11-12",
    status: "SCHEDULED",
    ...overrides,
  };
}

const storeWith = (...commitments: CharacterCommitment[]) =>
  new InMemoryCharacterCommitmentStore({ commitments });

/** Ask for one day of carousing on `date`. */
const carouseOn = (service: DowntimeService, date: LocalDate) =>
  service.scheduleDowntime("tordek", { type: "CAROUSING", startDate: date, endDate: date }, context);

describe("endDowntimeEarly", () => {
  const active = existing({ startDate: "2026-08-30", endDate: "2026-09-05" });

  it("ends the owner's active downtime", async () => {
    const result = await serviceFor(character(), storeWith(active)).endDowntimeEarly(
      "tordek",
      "existing-1",
      context,
    );

    expect(result).toMatchObject({ status: "ENDED_EARLY", effectiveEndDate: TODAY });
  });

  it("refuses a player who does not own the character", async () => {
    const other: ActorContext = { userId: "player-2", viewerRole: "PLAYER" };

    await expect(
      serviceFor(character(), storeWith(active)).endDowntimeEarly("tordek", "existing-1", other),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("refuses an expedition, which is not downtime", async () => {
    const expedition = existing({ ...active, type: "EXPEDITION" });

    await expect(
      serviceFor(character(), storeWith(expedition)).endDowntimeEarly("tordek", "existing-1", context),
    ).rejects.toMatchObject({ code: "DOMAIN_VALIDATION_FAILED" });
  });
});

describe("downtime allowance", () => {
  // The campaign allows one activity between expeditions.

  it("refuses a second activity while one is scheduled", async () => {
    // A scheduled activity holds its slot: if both were allowed, both would
    // start and use two allowances.
    const service = serviceFor(character(), storeWith(existing({ startDate: "2026-11-12" })));

    await expect(carouseOn(service, "2026-11-20")).rejects.toMatchObject({
      code: "DOWNTIME_LIMIT_REACHED",
    });
  });

  it("refuses an activity once a started one has used the allowance", async () => {
    const done = existing({ startDate: "2026-08-20", endDate: "2026-08-25" });

    await expect(carouseOn(serviceFor(character(), storeWith(done)), "2026-11-20")).rejects.toMatchObject({
      code: "DOWNTIME_LIMIT_REACHED",
    });
  });

  it("still counts an activity that was ended early", async () => {
    const stopped = existing({
      startDate: "2026-08-20",
      endDate: "2026-08-25",
      status: "ENDED_EARLY",
      effectiveEndDate: "2026-08-21",
    });

    await expect(carouseOn(serviceFor(character(), storeWith(stopped)), "2026-11-20")).rejects.toMatchObject({
      code: "DOWNTIME_LIMIT_REACHED",
    });
  });

  it("frees the slot when the scheduled activity is cancelled", async () => {
    const cancelled = existing({ startDate: "2026-11-12", status: "CANCELLED" });

    const result = await carouseOn(serviceFor(character(), storeWith(cancelled)), "2026-11-20");

    expect(result.status).toBe("SCHEDULED");
  });

  it("restores the allowance after a completed expedition", async () => {
    const before = existing({ id: "carousing", startDate: "2026-08-01", endDate: "2026-08-02" });
    const expedition = existing({
      id: "expedition",
      type: "EXPEDITION",
      startDate: "2026-08-10",
      endDate: "2026-08-12",
    });

    const result = await carouseOn(serviceFor(character(), storeWith(before, expedition)), "2026-11-20");

    expect(result.status).toBe("SCHEDULED");
  });

  it("does not count travel", async () => {
    const trip = existing({
      type: "TRAVEL",
      startDate: "2026-08-20",
      endDate: "2026-08-25",
      activityData: { destinationLocationId: "wardenwood" },
    });

    const result = await carouseOn(serviceFor(character(), storeWith(trip)), "2026-11-20");

    expect(result.status).toBe("SCHEDULED");
  });

  it("still allows travel when the allowance is used", async () => {
    const done = existing({ startDate: "2026-08-20", endDate: "2026-08-25" });

    const result = await serviceFor(character(), storeWith(done)).scheduleDowntime(
      "tordek",
      {
        type: "TRAVEL",
        startDate: "2026-11-20",
        activityData: { destinationLocationId: "wardenwood" },
      },
      context,
    );

    expect(result.status).toBe("SCHEDULED");
  });
});

describe("DowntimeService", () => {
  it("schedules downtime as a blocking scheduled commitment", async () => {
    const result = await serviceFor().scheduleDowntime(
      "tordek",
      {
        type: "CRAFTING",
        startDate: "2026-11-12",
        endDate: "2026-11-18",
        description: "Craft silver arrows",
      },
      context,
    );

    expect(result).toMatchObject({
      characterId: "tordek",
      type: "CRAFTING",
      startDate: "2026-11-12",
      endDate: "2026-11-18",
      status: "SCHEDULED",
      sourceType: "DOWNTIME_REQUEST",
    });
  });

  it("allows TRAVEL as downtime and requires a valid destination", async () => {
    const result = await serviceFor().scheduleDowntime(
      "tordek",
      {
        type: "TRAVEL",
        startDate: "2026-11-12",
        activityData: { destinationLocationId: wardenwood.id },
      },
      context,
    );

    expect(result.type).toBe("TRAVEL");
    expect(result.activityData).toEqual({
      destinationLocationId: wardenwood.id,
    });
  });

  it("sets travel's end date from the campaign's configured duration", async () => {
    // The player chooses when to leave; the campaign decides how long it takes.
    // 14 days from the 12th is inclusive of the 12th, matching the downtime
    // example in doc/app-be/SPECS.md.
    const result = await serviceFor().scheduleDowntime(
      "tordek",
      {
        type: "TRAVEL",
        startDate: "2026-11-12",
        activityData: { destinationLocationId: wardenwood.id },
      },
      context,
    );

    expect(result.startDate).toBe("2026-11-12");
    expect(result.endDate).toBe("2026-11-25");
  });

  it("follows the configured duration rather than a fixed two weeks", async () => {
    // Without this, a hardcoded 14 would pass the test above and the setting
    // would do nothing.
    const sevenDayCampaign = { ...campaign, travelRules: { durationDays: 7 } };
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign: sevenDayCampaign,
      characters: [character()],
      locations: [marinsHold, wardenwood, castleRuins],
    });
    const service = new DowntimeService(
      kb,
      new CommitmentService(new InMemoryCharacterCommitmentStore(), { today: () => TODAY }),
      new InMemoryCampaignStore({ campaign: sevenDayCampaign }),
    );

    const result = await service.scheduleDowntime(
      "tordek",
      {
        type: "TRAVEL",
        startDate: "2026-11-12",
        activityData: { destinationLocationId: wardenwood.id },
      },
      context,
    );

    expect(result.endDate).toBe("2026-11-18");
  });

  it("refuses an end date that disagrees with the configured duration", async () => {
    // Not silently corrected: a player's screen would otherwise show dates the
    // server did not use.
    const result = serviceFor().scheduleDowntime(
      "tordek",
      {
        type: "TRAVEL",
        startDate: "2026-11-12",
        endDate: "2026-11-14",
        activityData: { destinationLocationId: wardenwood.id },
      },
      context,
    );

    await expect(result).rejects.toBeInstanceOf(DomainError);
    await expect(result).rejects.toMatchObject({
      code: "DOMAIN_VALIDATION_FAILED",
      details: expect.objectContaining({ durationDays: 14 }),
    });
  });

  it("refuses travel to a point of interest", async () => {
    // ADR 005 defines a settlement by this very affordance - somewhere a
    // character can rest, shop and travel to. A dungeon is somewhere to
    // explore, reached on an expedition rather than declared as a destination.
    const result = serviceFor().scheduleDowntime(
      "tordek",
      {
        type: "TRAVEL",
        startDate: "2026-11-12",
        endDate: "2026-11-25",
        activityData: { destinationLocationId: castleRuins.id },
      },
      context,
    );

    await expect(result).rejects.toMatchObject({ code: "INVALID_LOCATION" });
  });

  it("rejects travel without a destination", async () => {
    const result = serviceFor().scheduleDowntime(
      "tordek",
      {
        type: "TRAVEL",
        startDate: "2026-11-12",
        endDate: "2026-11-14",
      },
      context,
    );

    await expect(result).rejects.toMatchObject({ code: "INVALID_REQUEST" });
  });

  it("rejects downtime for a character the requester does not own", async () => {
    const result = serviceFor({
      ...character(),
      ownerUserId: "someone-else",
    }).scheduleDowntime(
      "tordek",
      {
        type: "CAROUSING",
        startDate: "2026-11-12",
        endDate: "2026-11-12",
      },
      context,
    );

    await expect(result).rejects.toBeInstanceOf(DomainError);
    await expect(result).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rejects downtime for a character that is not active", async () => {
    const result = serviceFor(character("MISSING")).scheduleDowntime(
      "tordek",
      {
        type: "RECOVERY",
        startDate: "2026-11-12",
        endDate: "2026-11-13",
      },
      context,
    );

    await expect(result).rejects.toMatchObject({
      code: "CHARACTER_NOT_ELIGIBLE",
      details: { lifecycleStatus: "MISSING" },
    });
  });

  it("rejects EXPEDITION through the downtime workflow", async () => {
    const result = serviceFor().scheduleDowntime(
      "tordek",
      {
        type: "EXPEDITION" as never,
        startDate: "2026-11-12",
        endDate: "2026-11-12",
      },
      context,
    );

    await expect(result).rejects.toMatchObject({ code: "INVALID_REQUEST" });
  });

  it("cancels a scheduled downtime commitment owned by the character", async () => {
    const store = new InMemoryCharacterCommitmentStore({
      commitments: [
        {
          id: "commitment-1",
          characterId: "tordek",
          type: "CAROUSING",
          startDate: "2026-11-12",
          endDate: "2026-11-12",
          status: "SCHEDULED",
        },
      ],
    });
    const service = serviceFor(character(), store);

    const result = await service.cancelScheduledDowntime(
      "tordek",
      "commitment-1",
      context,
    );

    expect(result.status).toBe("CANCELLED");
  });
});

describe("scheduling against the campaign's configured types", () => {
  /** A service whose campaign offers exactly `types`. */
  function serviceOffering(types: CampaignView["downtimeRules"]["types"]): DowntimeService {
    const configured: CampaignView = {
      ...campaign,
      downtimeRules: { ...campaign.downtimeRules, types },
    };
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign: configured,
      characters: [character()],
      locations: [marinsHold, wardenwood, castleRuins],
    });
    return new DowntimeService(
      kb,
      new CommitmentService(new InMemoryCharacterCommitmentStore(), { today: () => TODAY }),
      new InMemoryCampaignStore({ campaign: configured }),
    );
  }

  const pilgrimage = {
    id: "PILGRIMAGE",
    name: "Pilgrimage",
    description: "Walking to a shrine.",
    usesAllowance: false,
    withdrawn: false,
    fields: [{ key: "shrine", label: "Which shrine", required: true }],
  };

  const schedule = (service: DowntimeService, type: string, activityData?: Record<string, unknown>) =>
    service.scheduleDowntime(
      "tordek",
      { type, startDate: "2026-11-12", endDate: "2026-11-12", activityData },
      context,
    );

  it("schedules an activity the campaign added, with no code change", async () => {
    // The whole point of #112.
    const service = serviceOffering([...DEFAULT_DOWNTIME_TYPES, pilgrimage]);

    const commitment = await schedule(service, "PILGRIMAGE", { shrine: "Saint Terragnis" });

    expect(commitment).toMatchObject({ type: "PILGRIMAGE", status: "SCHEDULED" });
  });

  it("refuses a type the campaign does not offer", async () => {
    const service = serviceOffering([...DEFAULT_DOWNTIME_TYPES]);

    await expect(schedule(service, "PILGRIMAGE")).rejects.toMatchObject({
      code: "DOMAIN_VALIDATION_FAILED",
    });
  });

  it("refuses a withdrawn type", async () => {
    const service = serviceOffering([{ ...pilgrimage, withdrawn: true }]);

    await expect(schedule(service, "PILGRIMAGE", { shrine: "Gede" })).rejects.toMatchObject({
      code: "DOMAIN_VALIDATION_FAILED",
    });
  });

  it("refuses an activity missing a field the type requires", async () => {
    const service = serviceOffering([pilgrimage]);

    await expect(schedule(service, "PILGRIMAGE")).rejects.toMatchObject({
      code: "DOMAIN_VALIDATION_FAILED",
    });
  });

  it("accepts an activity whose optional fields are absent", async () => {
    const optional = { ...pilgrimage, fields: [{ key: "shrine", label: "Which shrine", required: false }] };
    const service = serviceOffering([optional]);

    await expect(schedule(service, "PILGRIMAGE")).resolves.toMatchObject({ type: "PILGRIMAGE" });
  });

  it("does not spend the allowance on a type configured not to use it", async () => {
    // The campaign allows one activity between expeditions. Two pilgrimages
    // must both fit, because the type says it costs nothing.
    const service = serviceOffering([pilgrimage]);

    await schedule(service, "PILGRIMAGE", { shrine: "Gede" });

    await expect(
      service.scheduleDowntime(
        "tordek",
        { type: "PILGRIMAGE", startDate: "2026-11-20", endDate: "2026-11-20", activityData: { shrine: "Ord" } },
        context,
      ),
    ).resolves.toMatchObject({ type: "PILGRIMAGE" });
  });

  it("still refuses TRAVEL as a configured type", async () => {
    // TRAVEL is reserved: configuration may add an activity that occupies
    // time, not one that changes the world (app ADR 007).
    const service = serviceOffering([
      { ...pilgrimage, id: "TRAVEL", name: "Travel", fields: [] },
    ]);

    await expect(
      service.scheduleDowntime(
        "tordek",
        { type: "TRAVEL", startDate: "2026-11-12", activityData: { destinationLocationId: "wardenwood" } },
        context,
      ),
    ).resolves.toMatchObject({ type: "TRAVEL", endDate: "2026-11-25" });
  });
});
