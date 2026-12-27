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
import type {
  ActorContext,
  KnowledgeBaseGateway,
  ViewerContext,
} from "./knowledge-base-gateway.js";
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
  gameData: { strength: 16, gear: ["backpack"] },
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

const otherPlayer: ActorContext = { userId: "player-2", viewerRole: "PLAYER" };
const anonymous: ViewerContext = { viewerRole: "ANONYMOUS" };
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

    // Reads resolve on two independent axes (ADR 004): discoverability decides
    // whether a viewer sees the character at all, detail decides whether they
    // see its gameData. A GM reaches a sheet through the second, never the
    // first - which is why a draft stays private from one.
    describe("character reads", () => {
      const activate = async (kb: KnowledgeBaseGateway) =>
        kb.recordCharacterActivated(
          { characterId: "tordek", startingLocationId: "marins-hold" },
          actor,
        );

      it("shows an owner their own draft", async () => {
        const kb = await gatewayFrom(SEED);

        expect((await kb.getCharacter("tordek", actor))?.name).toBe("Tordek");
      });

      it("hides a draft from another player", async () => {
        const kb = await gatewayFrom(SEED);

        expect(await kb.getCharacter("tordek", otherPlayer)).toBeNull();
      });

      it("hides a draft from a GM and an Administrator", async () => {
        // Deliberate, and the reason REQUIREMENTS' OWNER definition was
        // amended: an unfinished draft is nobody else's business, and a GM has
        // no action to take on one - lifecycle overrides target MISSING, DEAD
        // and ARCHIVED, which only happen to a character in play.
        const kb = await gatewayFrom(SEED);

        expect(await kb.getCharacter("tordek", gm)).toBeNull();
        expect(await kb.getCharacter("tordek", admin)).toBeNull();
      });

      it("hides a draft from an anonymous viewer", async () => {
        const kb = await gatewayFrom(SEED);

        expect(await kb.getCharacter("tordek", anonymous)).toBeNull();
      });

      it("shows an activated character to every campaign member", async () => {
        const kb = await gatewayFrom(SEED);
        await activate(kb);

        expect((await kb.getCharacter("tordek", otherPlayer))?.name).toBe("Tordek");
        expect((await kb.getCharacter("tordek", gm))?.name).toBe("Tordek");
        expect((await kb.getCharacter("tordek", admin))?.name).toBe("Tordek");
      });

      it("still hides an activated character from an anonymous viewer", async () => {
        // Activation makes a character CAMPAIGN-discoverable, not PUBLIC. With
        // gameData redacted an anonymous viewer would still learn the
        // character's current location and its owner's id, which is live play
        // information in a West Marches campaign.
        const kb = await gatewayFrom(SEED);
        await activate(kb);

        expect(await kb.getCharacter("tordek", anonymous)).toBeNull();
      });

      it("gives gameData to the owner, a GM and an Administrator", async () => {
        const kb = await gatewayFrom(SEED);
        await activate(kb);

        for (const viewer of [actor, gm, admin]) {
          expect((await kb.getCharacter("tordek", viewer))?.gameData, viewer.viewerRole).toEqual(
            draft.gameData,
          );
        }
      });

      it("redacts gameData from another player who can see the character", async () => {
        // The hybrid rule: the effect is visible, the detail is not. Another
        // player sees that Tordek exists and where he is, not his sheet.
        const kb = await gatewayFrom(SEED);
        await activate(kb);

        const seen = await kb.getCharacter("tordek", otherPlayer);

        expect(seen?.gameData).toEqual({});
        expect(seen?.currentLocation).toEqual(marinsHold);
      });

      it("returns null for a character that does not exist", async () => {
        const kb = await gatewayFrom(SEED);

        expect(await kb.getCharacter("nobody", actor)).toBeNull();
      });

      it("lists only the owner's characters, and resolves them for the viewer", async () => {
        const kb = await gatewayFrom(SEED);
        await activate(kb);

        const own = await kb.listCharacters(actor.userId, actor);
        expect(own.map((character) => character.id)).toEqual(["tordek"]);

        // A summary carries no gameData, so listing is safe for a member; what
        // must hold is that the owner filter is not mistaken for authorization.
        expect((await kb.listCharacters(actor.userId, otherPlayer)).map((c) => c.id)).toEqual([
          "tordek",
        ]);
      });

      it("lists nothing for an owner with no characters", async () => {
        const kb = await gatewayFrom(SEED);

        expect(await kb.listCharacters("player-2", actor)).toEqual([]);
      });

      it("hides a draft from another player's listing", async () => {
        const kb = await gatewayFrom(SEED);

        expect(await kb.listCharacters(actor.userId, otherPlayer)).toEqual([]);
      });
    });
  });
}
