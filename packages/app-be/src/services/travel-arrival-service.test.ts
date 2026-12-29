import type { Reference } from "@west-wiki/contract";
import { describe, expect, it } from "vitest";

import { DEFAULT_DOWNTIME_TYPES } from "../index.js";
import type {
  CampaignMembership,
  CampaignView,
  CharacterDetail,
  LocalDate,
  LocationSummary,
} from "../index.js";
import { InMemoryKnowledgeBaseGateway } from "../kb/in-memory-knowledge-base-gateway.js";
import type { ActorContext } from "../kb/knowledge-base-gateway.js";
import { InMemoryCampaignStore } from "../store/in-memory-campaign-store.js";
import { InMemoryCharacterCommitmentStore } from "../store/in-memory-character-commitment-store.js";
import { TravelArrivalService } from "./travel-arrival-service.js";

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

const context: ActorContext = { userId: "player-1", viewerRole: "PLAYER" };

function character(): CharacterDetail {
  return {
    id: "tordek",
    version: 1,
    campaignId: campaign.id,
    ownerUserId: context.userId,
    name: "Tordek",
    gameSystem: "shadowdark",
    gameData: {},
    lifecycleStatus: "ACTIVE",
    currentLocation: { disclosed: true, entity: marinsHold },
    countsAgainstRosterLimit: true,
    createdAt: "2026-08-24T00:00:00Z",
  };
}

/** The owner's membership, unless a test asks for something else. */
const ownerMembership: CampaignMembership = {
  userId: "player-1",
  campaignId: campaign.id,
  role: "PLAYER",
  status: "ACTIVE",
};

/** A service, its gateway and its stores, with "today" fixed. */
function setUp(
  today: LocalDate = "2026-12-01",
  memberships: CampaignMembership[] = [ownerMembership],
) {
  const kb = new InMemoryKnowledgeBaseGateway({
    campaign,
    characters: [character()],
    locations: [marinsHold, wardenwood],
  });
  const store = new InMemoryCharacterCommitmentStore();
  const campaignStore = new InMemoryCampaignStore({ campaign, memberships });
  const service = new TravelArrivalService(kb, store, campaignStore, { today: () => today });
  return { kb, store, campaignStore, service };
}

const trip = (overrides: Record<string, unknown> = {}) => ({
  characterId: "tordek" as const,
  type: "TRAVEL" as const,
  startDate: "2026-11-01" as LocalDate,
  endDate: "2026-11-14" as LocalDate,
  status: "SCHEDULED" as const,
  activityData: { destinationLocationId: "wardenwood" },
  ...overrides,
});

/** Where the character is, when the viewer may be told. */
function placeOf(character: { currentLocation?: Reference<LocationSummary> } | null | undefined) {
  return character?.currentLocation?.disclosed === true ? character.currentLocation.entity : undefined;
}

describe("TravelArrivalService.applyArrivals", () => {
  it("moves a character whose journey has finished", async () => {
    const { kb, store, service } = setUp();
    await store.createCommitment(trip());

    await service.applyArrivals("tordek", context);

    expect(placeOf(await kb.getCharacter("tordek", context))?.id).toBe("wardenwood");
  });

  it("leaves a character whose journey is still running where they are", async () => {
    const { kb, store, service } = setUp("2026-11-07");
    await store.createCommitment(trip());

    await service.applyArrivals("tordek", context);

    expect(placeOf(await kb.getCharacter("tordek", context))?.id).toBe("marins-hold");
    expect(kb.travelWrites).toHaveLength(0);
  });

  it("leaves a character whose journey has not begun where they are", async () => {
    const { kb, store, service } = setUp("2026-10-01");
    await store.createCommitment(trip());

    await service.applyArrivals("tordek", context);

    expect(kb.travelWrites).toHaveLength(0);
  });

  it("asserts the move once, however many times it runs", async () => {
    // Resolution is lazy, so it runs on every read. Without the marker a
    // character would be re-asserted to the same place on every page load.
    const { kb, store, service } = setUp();
    await store.createCommitment(trip());

    await service.applyArrivals("tordek", context);
    await service.applyArrivals("tordek", context);
    await service.applyArrivals("tordek", context);

    expect(kb.travelWrites).toHaveLength(1);
  });

  it("ignores a cancelled journey", async () => {
    const { kb, store, service } = setUp();
    await store.createCommitment(trip({ status: "CANCELLED" }));

    await service.applyArrivals("tordek", context);

    expect(kb.travelWrites).toHaveLength(0);
    expect(placeOf(await kb.getCharacter("tordek", context))?.id).toBe("marins-hold");
  });

  it("arrives at the effective end when a journey ended early", async () => {
    // The character stopped travelling, so they are there; effectiveEndDate is
    // what the rest of the system already treats as the end.
    const { kb, service, store } = setUp("2026-11-10");
    await store.createCommitment(trip({ effectiveEndDate: "2026-11-08", status: "ENDED_EARLY" }));

    await service.applyArrivals("tordek", context);

    expect(placeOf(await kb.getCharacter("tordek", context))?.id).toBe("wardenwood");
  });

  it("ends at the destination of the last journey, not the first", async () => {
    // A to B to A: the character is back where they started, which a check
    // comparing current location to destination would have got wrong.
    const { kb, store, service } = setUp();
    await store.createCommitment(trip({ startDate: "2026-11-01", endDate: "2026-11-14" }));
    await store.createCommitment(
      trip({
        startDate: "2026-11-15",
        endDate: "2026-11-28",
        activityData: { destinationLocationId: "marins-hold" },
      }),
    );

    await service.applyArrivals("tordek", context);

    expect(placeOf(await kb.getCharacter("tordek", context))?.id).toBe("marins-hold");
    expect(kb.travelWrites).toHaveLength(2);
  });

  it("does nothing for a character with no travel", async () => {
    const { kb, service } = setUp();

    await service.applyArrivals("tordek", context);

    expect(kb.travelWrites).toHaveLength(0);
  });

  it("ignores travel with no destination recorded", async () => {
    // Defensive: the destination is validated when travel is booked, so this
    // should be unreachable - but a journey with nowhere to go must not throw
    // on an ordinary page load.
    const { kb, store, service } = setUp();
    await store.createCommitment(trip({ activityData: {} }));

    await service.applyArrivals("tordek", context);

    expect(kb.travelWrites).toHaveLength(0);
  });
});

describe("who the arrival is recorded on behalf of", () => {
  const otherPlayer: ActorContext = { userId: "player-2", viewerRole: "PLAYER" };
  const gm: ActorContext = { userId: "gm-1", viewerRole: "GM" };

  it("records the character's owner, not the player who happened to read it", async () => {
    // An activated character is visible campaign-wide (#123), so anyone may
    // trigger this. The authority is the owner's travel order, not the reader.
    const { kb, store, service } = setUp();
    await store.createCommitment(trip());

    await service.applyArrivals("tordek", otherPlayer);

    expect(kb.travelWrites).toHaveLength(1);
    expect(kb.travelActors[0]).toEqual({ userId: "player-1", viewerRole: "PLAYER" });
  });

  it("records the owner when a GM reads the character", async () => {
    const { kb, store, service } = setUp();
    await store.createCommitment(trip());

    await service.applyArrivals("tordek", gm);

    expect(kb.travelActors[0]).toEqual({ userId: "player-1", viewerRole: "PLAYER" });
  });

  it("records the owner's own tier, not a flat PLAYER", async () => {
    const { kb, store, service } = setUp("2026-12-01", [
      { ...ownerMembership, role: "GM" },
    ]);
    await store.createCommitment(trip());

    await service.applyArrivals("tordek", otherPlayer);

    expect(kb.travelActors[0]).toEqual({ userId: "player-1", viewerRole: "GM" });
  });

  it("still moves a character whose owner has no membership record", async () => {
    // Orphaned owners exist in real data. The character must still arrive, and
    // PLAYER is the least privilege that lets an owner's own travel finish.
    const { kb, store, service } = setUp("2026-12-01", []);
    await store.createCommitment(trip());

    await service.applyArrivals("tordek", otherPlayer);

    expect(placeOf(await kb.getCharacter("tordek", context))?.id).toBe("wardenwood");
    expect(kb.travelActors[0]).toEqual({ userId: "player-1", viewerRole: "PLAYER" });
  });

  it("does not look the owner up when no journey has finished", async () => {
    // Almost every read has nothing to apply, so it must cost no extra
    // lookups. Counting the membership reads is the only way to see that:
    // travelActors records writes, which would be empty either way.
    const { store, campaignStore, service } = setUp("2026-11-07");
    let lookups = 0;
    const realGetMembership = campaignStore.getMembership.bind(campaignStore);
    campaignStore.getMembership = async (userId, campaignId) => {
      lookups += 1;
      return realGetMembership(userId, campaignId);
    };
    await store.createCommitment(trip());

    await service.applyArrivals("tordek", otherPlayer);

    expect(lookups).toBe(0);
  });

  it("looks the owner up once, however many journeys finished", async () => {
    const { store, campaignStore, service } = setUp();
    let lookups = 0;
    const realGetMembership = campaignStore.getMembership.bind(campaignStore);
    campaignStore.getMembership = async (userId, campaignId) => {
      lookups += 1;
      return realGetMembership(userId, campaignId);
    };
    await store.createCommitment(trip());
    await store.createCommitment(
      trip({ startDate: "2026-11-16", endDate: "2026-11-20", activityData: { destinationLocationId: "marins-hold" } }),
    );

    await service.applyArrivals("tordek", otherPlayer);

    expect(lookups).toBe(1);
  });
});
