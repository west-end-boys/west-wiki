/**
 * Behaviour every stand-in KnowledgeBaseGateway must have, run against each
 * one so they cannot drift apart - the same idea as the app stores' shared
 * suites (doc/app-be/adr/008-sqlite-for-application-records.md). Not itself a
 * test file: each implementation's test file calls the function below.
 *
 * It covers what the stand-ins agree on today and grows with them; it is the
 * suite the real KB client will have to pass too.
 */
import { describe, expect, it } from "vitest";

import type {
  CampaignView,
  CharacterDetail,
  LocationSummary,
  RegionSummary,
  ViewerRole,
} from "../index.js";
import type { ActorContext, KnowledgeBaseGateway } from "./knowledge-base-gateway.js";
import type { SeedLocation } from "./stand-in-seed.js";

export interface GatewaySeed {
  campaign: CampaignView;
  characters: CharacterDetail[];
  locations: SeedLocation[];
  regions: RegionSummary[];
}

const actor: ActorContext = { userId: "player-1", viewerRole: "PLAYER" };

const campaign: CampaignView = {
  id: "western-reaches",
  name: "Western Reaches",
  gameSystem: "shadowdark",
  timezone: "America/Chicago",
  characterRules: { maxRosterSize: 3, activationPolicy: "AUTOMATIC", startingLocationIds: ["marins-hold"] },
  downtimeRules: { maxActivitiesBetweenExpeditions: 1 },
};

const regions: RegionSummary[] = [
  { id: "gloaming", name: "The Gloaming" },
  { id: "myre", name: "Myre Swamp" },
];

const marinsHold: LocationSummary = {
  id: "marins-hold",
  name: "Marin's Hold",
  kind: "settlement",
  scale: "village",
  regionId: "gloaming",
};

const swampSiren: LocationSummary = {
  id: "swamp-siren",
  name: "Swamp Siren",
  kind: "point-of-interest",
  regionId: "myre",
};

const draft: CharacterDetail = {
  id: "tordek",
  version: 1,
  campaignId: campaign.id,
  ownerUserId: actor.userId,
  name: "Tordek",
  gameSystem: "shadowdark",
  gameData: {},
  lifecycleStatus: "DRAFT",
  countsAgainstRosterLimit: false,
  createdAt: "2026-08-24T00:00:00Z",
};

/** Known only to GMs: the stand-ins hide it below that tier. */
const castleRuins: SeedLocation = {
  id: "myre-castle-ruins",
  name: "Myre Castle Ruins",
  kind: "point-of-interest",
  regionId: "gloaming",
  visibleTo: "GM",
};

/** A floor nobody declared: hidden from everyone, so a typo conceals. */
const mistyped: SeedLocation = {
  id: "typo-tower",
  name: "Typo Tower",
  kind: "point-of-interest",
  regionId: "gloaming",
  visibleTo: "GMM" as ViewerRole,
};

const SEED: GatewaySeed = {
  campaign,
  characters: [draft],
  locations: [marinsHold, swampSiren, castleRuins, mistyped],
  regions,
};

const gm: ActorContext = { userId: "gm-1", viewerRole: "GM" };
const admin: ActorContext = { userId: "admin-1", viewerRole: "ADMINISTRATOR" };
const ids = (locations: LocationSummary[]) => locations.map((location) => location.id);

/**
 * Declare the stand-in KnowledgeBaseGateway contract tests.
 *
 * @param name - the implementation, for test names
 * @param gatewayFrom - builds a fresh gateway holding `seed`
 */
export function describeKnowledgeBaseGatewayContract(
  name: string,
  gatewayFrom: (seed: GatewaySeed) => KnowledgeBaseGateway | Promise<KnowledgeBaseGateway>,
): void {
  describe(`${name} (KnowledgeBaseGateway contract)`, () => {
    it("lists the campaign's regions", async () => {
      const kb = await gatewayFrom(SEED);

      expect(await kb.listRegions(actor)).toEqual(regions);
    });

    it("gives every location the region it is in", async () => {
      const kb = await gatewayFrom(SEED);

      expect(await kb.listLocations(actor)).toEqual([marinsHold, swampSiren]);
    });

    it("hides a location from viewers below its visibility floor", async () => {
      const kb = await gatewayFrom(SEED);

      expect(ids(await kb.listLocations(actor))).not.toContain("myre-castle-ruins");
    });

    it("lists a location to viewers at or above its floor", async () => {
      const kb = await gatewayFrom(SEED);

      expect(ids(await kb.listLocations(gm))).toContain("myre-castle-ruins");
      expect(ids(await kb.listLocations(admin))).toContain("myre-castle-ruins");
    });

    it("never returns the visibility floor itself", async () => {
      const kb = await gatewayFrom(SEED);

      const listed = await kb.listLocations(gm);

      expect(listed.find((location) => location.id === "myre-castle-ruins")).toEqual({
        id: "myre-castle-ruins",
        name: "Myre Castle Ruins",
        kind: "point-of-interest",
        regionId: "gloaming",
      });
    });

    it("hides a location whose floor it does not recognise, even from Administrators", async () => {
      const kb = await gatewayFrom(SEED);

      expect(ids(await kb.listLocations(admin))).not.toContain("typo-tower");
    });

    it("puts the starting location, region included, on an activated character", async () => {
      const kb = await gatewayFrom(SEED);

      const result = await kb.recordCharacterActivated(
        { characterId: "tordek", startingLocationId: "marins-hold" },
        actor,
      );

      expect(result.character.currentLocation).toEqual(marinsHold);
      expect((await kb.getCharacter("tordek", actor))?.currentLocation?.regionId).toBe("gloaming");
    });
  });
}
