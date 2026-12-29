import { describe, expect, it } from "vitest";

import { DEFAULT_DOWNTIME_TYPES } from "../index.js";
import type { CampaignView, LocationSummary } from "../index.js";
import { InMemoryKnowledgeBaseGateway } from "../kb/in-memory-knowledge-base-gateway.js";
import type { ActorContext } from "../kb/knowledge-base-gateway.js";
import { InMemoryCampaignStore } from "../store/in-memory-campaign-store.js";
import { CampaignService } from "./campaign-service.js";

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

const village = (id: string, name: string): LocationSummary => ({
  id,
  name,
  kind: "settlement",
  scale: "village",
  regionId: "gloaming",
});
const locations = [village("marins-hold", "Marin's Hold"), village("wardenwood", "Wardenwood")];

const admin: ActorContext = { userId: "admin-1", viewerRole: "ADMINISTRATOR" };

function setUp() {
  const store = new InMemoryCampaignStore({ campaign });
  const kb = new InMemoryKnowledgeBaseGateway({ campaign, locations });
  return { store, service: new CampaignService(store, kb) };
}

/** Run `edit` and expect it refused with `code`, leaving the campaign as it was. */
async function expectRefused(request: unknown, code: string, context: ActorContext = admin) {
  const { store, service } = setUp();

  await expect(service.editCampaign(request, context)).rejects.toMatchObject({ code });
  expect(await store.getCampaign()).toEqual(campaign);
}

describe("CampaignService.editCampaign", () => {
  it("changes how long travel takes", async () => {
    const { store, service } = setUp();

    const result = await service.editCampaign({ travelRules: { durationDays: 7 } }, admin);

    expect(result.travelRules.durationDays).toBe(7);
    expect((await store.getCampaign())?.travelRules.durationDays).toBe(7);
  });

  it("refuses a travel duration that is not at least one whole day", async () => {
    // A zero-day trip would end before it began, and the commitment it creates
    // is what stops the character joining an expedition meanwhile.
    await expectRefused({ travelRules: { durationDays: 0 } }, "DOMAIN_VALIDATION_FAILED");
    await expectRefused({ travelRules: { durationDays: 2.5 } }, "DOMAIN_VALIDATION_FAILED");
  });

  it("refuses an unknown field inside travelRules", async () => {
    await expectRefused({ travelRules: { speed: "fast" } }, "DOMAIN_VALIDATION_FAILED");
  });

  it("changes the settings given and keeps the rest", async () => {
    const { store, service } = setUp();

    const result = await service.editCampaign(
      { characterRules: { maxRosterSize: 5 }, downtimeRules: { maxActivitiesBetweenExpeditions: 2 } },
      admin,
    );

    const expected: CampaignView = {
      ...campaign,
      characterRules: { ...campaign.characterRules, maxRosterSize: 5 },
      downtimeRules: {
    maxActivitiesBetweenExpeditions: 2,
    types: [...DEFAULT_DOWNTIME_TYPES],
  },
    };
    expect(result).toEqual(expected);
    expect(await store.getCampaign()).toEqual(expected);
  });

  it("renames the campaign and changes its activation policy", async () => {
    const { service } = setUp();

    const result = await service.editCampaign(
      { name: "The Western Reaches", characterRules: { activationPolicy: "GM_APPROVAL" } },
      admin,
    );

    expect(result.name).toBe("The Western Reaches");
    expect(result.characterRules.activationPolicy).toBe("GM_APPROVAL");
  });

  it("replaces the starting locations, in the order given", async () => {
    const { service } = setUp();

    const result = await service.editCampaign(
      { characterRules: { startingLocationIds: ["wardenwood", "marins-hold"] } },
      admin,
    );

    expect(result.characterRules.startingLocationIds).toEqual(["wardenwood", "marins-hold"]);
  });

  it("allows a downtime allowance of zero", async () => {
    const { service } = setUp();

    const result = await service.editCampaign(
      { downtimeRules: { maxActivitiesBetweenExpeditions: 0 } },
      admin,
    );

    expect(result.downtimeRules.maxActivitiesBetweenExpeditions).toBe(0);
  });

  it("refuses a starting location the KB does not know", async () => {
    await expectRefused({ characterRules: { startingLocationIds: ["ghost-town"] } }, "INVALID_STARTING_LOCATION");
  });

  it("refuses a starting location listed twice", async () => {
    await expectRefused(
      { characterRules: { startingLocationIds: ["marins-hold", "marins-hold"] } },
      "INVALID_STARTING_LOCATION",
    );
  });

  it("refuses a roster limit below one or not a whole number", async () => {
    await expectRefused({ characterRules: { maxRosterSize: 0 } }, "DOMAIN_VALIDATION_FAILED");
    await expectRefused({ characterRules: { maxRosterSize: 2.5 } }, "DOMAIN_VALIDATION_FAILED");
  });

  it("refuses a negative downtime allowance", async () => {
    await expectRefused({ downtimeRules: { maxActivitiesBetweenExpeditions: -1 } }, "DOMAIN_VALIDATION_FAILED");
  });

  it("refuses an activation policy it does not know", async () => {
    await expectRefused({ characterRules: { activationPolicy: "LOTTERY" } }, "DOMAIN_VALIDATION_FAILED");
  });

  it("refuses an empty name", async () => {
    await expectRefused({ name: "  " }, "DOMAIN_VALIDATION_FAILED");
  });

  it("refuses to change the timezone, which fixes the campaign's day boundaries", async () => {
    await expectRefused({ timezone: "Asia/Tokyo" }, "DOMAIN_VALIDATION_FAILED");
  });

  it("refuses a setting it does not know", async () => {
    await expectRefused({ characterRules: { maxRosterSizee: 4 } }, "DOMAIN_VALIDATION_FAILED");
  });

  it("refuses anyone below Administrator", async () => {
    await expectRefused(
      { characterRules: { maxRosterSize: 5 } },
      "FORBIDDEN",
      { userId: "gm-1", viewerRole: "GM" },
    );
  });
});
