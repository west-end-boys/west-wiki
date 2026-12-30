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

import { DEFAULT_DOWNTIME_TYPES } from "../index.js";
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
import type { HistoryEntry } from "@west-wiki/contract";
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
  downtimeRules: {
    maxActivitiesBetweenExpeditions: 1,
    types: [...DEFAULT_DOWNTIME_TYPES],
  },
  travelRules: { durationDays: 14 },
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
const system: ViewerContext = { viewerRole: "SYSTEM" };
const gm: ActorContext = { userId: "gm-1", viewerRole: "GM" };
const admin: ActorContext = { userId: "admin-1", viewerRole: "ADMINISTRATOR" };
const ids = (locations: LocationSummary[]) => locations.map((location) => location.id);

/** The location when the viewer may see it, for tests that assert its fields. */
const disclosedLocation = (character: CharacterDetail | null | undefined) =>
  character?.currentLocation?.disclosed === true ? character.currentLocation.entity : undefined;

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

      expect(result.character.currentLocation).toEqual({ disclosed: true, entity: marinsHold });
      expect(disclosedLocation(await kb.getCharacter("tordek", actor))?.regionId).toBe("gloaming");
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

      it("shows the system context a draft nobody else may see", async () => {
        // ADR 006: the system context sees every entry, hidden or not, so an
        // application workflow can validate a command against what is really
        // there. Its results must never reach a person.
        const kb = await gatewayFrom(SEED);

        expect((await kb.getCharacter("tordek", system))?.name).toBe("Tordek");
      });

      it("does not redact game data from the system context", async () => {
        const kb = await gatewayFrom(SEED);

        expect((await kb.getCharacter("tordek", system))?.gameData).toEqual(draft.gameData);
      });

      it("shows the system context a character it does not own, unredacted", async () => {
        const kb = await gatewayFrom(SEED);
        await activate(kb);

        const seen = await kb.getCharacter("tordek", system);

        expect(seen?.gameData).toEqual(draft.gameData);
        expect(seen?.ownerUserId).toBe(draft.ownerUserId);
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
        expect(seen?.currentLocation).toEqual({ disclosed: true, entity: marinsHold });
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

    // Written from doc/contract/KB-API.md's gateway-to-batch table and the
    // interface types, not from either implementation, so that neither one's
    // current behaviour is mistaken for the specification.
    describe("a location the viewer may not see", () => {
      /** Tordek, activated, then travelled to a GM-only ruin. */
      async function atTheRuins(kb: KnowledgeBaseGateway) {
        await kb.recordCharacterActivated(
          { characterId: "tordek", startingLocationId: "marins-hold" },
          actor,
        );
        await kb.recordCharacterTraveled(
          { characterId: "tordek", destinationLocationId: "myre-castle-ruins" },
          actor,
        );
      }

      it("tells a GM where the character is", async () => {
        const kb = await gatewayFrom(SEED);
        await atTheRuins(kb);

        const character = await kb.getCharacter("tordek", gm);

        expect(character?.currentLocation).toEqual({
          disclosed: true,
          entity: expect.objectContaining({ id: "myre-castle-ruins" }),
        });
      });

      it("tells another player that the character is somewhere, but not where", async () => {
        // ADR 006 Amendments, 2026-12-28: a viewer may learn that a character
        // is somewhere without learning where. Absent would be a lie - it
        // would say the character is nowhere at all.
        const kb = await gatewayFrom(SEED);
        await atTheRuins(kb);

        const character = await kb.getCharacter("tordek", otherPlayer);

        expect(character?.currentLocation).toEqual({ disclosed: false });
      });

      it("leaks nothing about the place it will not name", async () => {
        const kb = await gatewayFrom(SEED);
        await atTheRuins(kb);

        const character = await kb.getCharacter("tordek", otherPlayer);

        expect(JSON.stringify(character)).not.toContain("myre-castle-ruins");
        expect(JSON.stringify(character)).not.toContain("Myre Castle Ruins");
        expect(JSON.stringify(character)).not.toContain("gloaming");
      });

      it("says nothing at all about a character who has no location", async () => {
        // A draft is nowhere, which is different from being somewhere unseen.
        const kb = await gatewayFrom(SEED);

        expect((await kb.getCharacter("tordek", actor))?.currentLocation).toBeUndefined();
      });
    });

    describe("character writes", () => {
      const activate = async (kb: KnowledgeBaseGateway) =>
        kb.recordCharacterActivated(
          { characterId: "tordek", startingLocationId: "marins-hold" },
          actor,
        );

      it("creates a draft that does not count against the roster", async () => {
        const kb = await gatewayFrom(SEED);

        const { character, eventIds } = await kb.recordCharacterCreated(
          { name: "Rogar", gameData: { strength: 12 }, ownerUserId: actor.userId },
          actor,
        );

        expect(character.lifecycleStatus).toBe("DRAFT");
        expect(character.countsAgainstRosterLimit).toBe(false);
        expect(character.ownerUserId).toBe(actor.userId);
        expect(character.campaignId).toBe(campaign.id);
        expect(character.gameSystem).toBe(campaign.gameSystem);
        expect(character.currentLocation).toBeUndefined();
        // `eventIds` is optional by declaration - index.ts says the ids come
        // back "when available" - so the contract is that it is never an empty
        // array claiming nothing happened, not that it is always present.
        if (eventIds !== undefined) expect(eventIds.length).toBeGreaterThan(0);
      });

      it("stores a new character's gameData whole", async () => {
        const kb = await gatewayFrom(SEED);

        const { character } = await kb.recordCharacterCreated(
          { name: "Rogar", gameData: { strength: 12, gear: ["rope"] }, ownerUserId: actor.userId },
          actor,
        );

        expect(character.gameData).toEqual({ strength: 12, gear: ["rope"] });
      });

      it("gives a new character an id nothing else holds", async () => {
        const kb = await gatewayFrom(SEED);

        const first = await kb.recordCharacterCreated(
          { name: "Rogar", gameData: {}, ownerUserId: actor.userId },
          actor,
        );
        const second = await kb.recordCharacterCreated(
          { name: "Rogar", gameData: {}, ownerUserId: actor.userId },
          actor,
        );

        expect(second.character.id).not.toBe(first.character.id);
      });

      it("advances the version on an edit", async () => {
        const kb = await gatewayFrom(SEED);
        const before = (await kb.getCharacter("tordek", actor))!;

        const { character } = await kb.recordCharacterEdited(
          { characterId: "tordek", expectedVersion: before.version, name: "Tordek Ironhand" },
          actor,
        );

        expect(character.name).toBe("Tordek Ironhand");
        expect(character.version).toBeGreaterThan(before.version);
      });

      it("merges a gameData patch rather than replacing the object", async () => {
        const kb = await gatewayFrom(SEED);
        const before = (await kb.getCharacter("tordek", actor))!;

        const { character } = await kb.recordCharacterEdited(
          {
            characterId: "tordek",
            expectedVersion: before.version,
            gameDataPatch: { ancestry: "dwarf" },
          },
          actor,
        );

        expect(character.gameData).toEqual({ ...draft.gameData, ancestry: "dwarf" });
      });

      it("deletes a gameData key the patch sets to null", async () => {
        // JSON Merge Patch (RFC 7386), which doc/contract/KB-API.md names as
        // the payload for character.gameData. Without this, a player could add
        // a field and never remove it.
        const kb = await gatewayFrom(SEED);
        const before = (await kb.getCharacter("tordek", actor))!;

        const { character } = await kb.recordCharacterEdited(
          {
            characterId: "tordek",
            expectedVersion: before.version,
            gameDataPatch: { strength: null } as unknown as Record<string, unknown>,
          },
          actor,
        );

        expect(character.gameData).not.toHaveProperty("strength");
        expect(character.gameData).toHaveProperty("gear");
      });

      it("refuses a stale expected version, naming the actual one", async () => {
        const kb = await gatewayFrom(SEED);
        const before = (await kb.getCharacter("tordek", actor))!;
        await kb.recordCharacterEdited(
          { characterId: "tordek", expectedVersion: before.version, name: "First" },
          actor,
        );

        const stale = kb.recordCharacterEdited(
          { characterId: "tordek", expectedVersion: before.version, name: "Second" },
          actor,
        );

        await expect(stale).rejects.toMatchObject({
          code: "KB_CONFLICT",
          details: expect.objectContaining({ actualVersion: expect.any(Number) }),
        });
      });

      it("does not apply an edit it refused", async () => {
        const kb = await gatewayFrom(SEED);
        const before = (await kb.getCharacter("tordek", actor))!;
        await kb.recordCharacterEdited(
          { characterId: "tordek", expectedVersion: before.version, name: "First" },
          actor,
        );

        await kb
          .recordCharacterEdited(
            { characterId: "tordek", expectedVersion: before.version, name: "Second" },
            actor,
          )
          .catch(() => undefined);

        expect((await kb.getCharacter("tordek", actor))?.name).toBe("First");
      });

      it("counts an activated character against the roster", async () => {
        const kb = await gatewayFrom(SEED);

        const { character } = await activate(kb);

        expect(character.lifecycleStatus).toBe("ACTIVE");
        expect(character.countsAgainstRosterLimit).toBe(true);
      });

      it("refuses activation at a location it does not have", async () => {
        const kb = await gatewayFrom(SEED);

        await expect(
          kb.recordCharacterActivated(
            { characterId: "tordek", startingLocationId: "nowhere" },
            actor,
          ),
        ).rejects.toThrow();
      });

      it("stops a retired character counting against the roster", async () => {
        const kb = await gatewayFrom(SEED);
        await activate(kb);

        const { character } = await kb.recordCharacterRetired(
          { characterId: "tordek", locationId: "marins-hold", narrative: "Hung up the axe." },
          actor,
        );

        expect(character.lifecycleStatus).toBe("RETIRED");
        expect(character.countsAgainstRosterLimit).toBe(false);
      });

      it("applies a lifecycle override", async () => {
        const kb = await gatewayFrom(SEED);
        await activate(kb);

        const { character } = await kb.recordCharacterLifecycleOverridden(
          { characterId: "tordek", lifecycleStatus: "MISSING", reason: "Lost in the Gloaming." },
          gm,
        );

        expect(character.lifecycleStatus).toBe("MISSING");
      });

      // ADR 006 puts this on the KB: a recorded fact already carries who
      // asserted it, when, and what it replaced. An audit record the
      // application keeps alongside is a second copy that drifts, and one the
      // KB cannot see - so a GM auditing a character would miss the override.
      describe("a lifecycle override is recorded as provenance", () => {
        const REASON = "Lost in the Gloaming.";

        const overridden = async (kb: KnowledgeBaseGateway) => {
          await activate(kb);
          await kb.recordCharacterLifecycleOverridden(
            { characterId: "tordek", lifecycleStatus: "MISSING", reason: REASON },
            gm,
          );
          return (await kb.getCharacterHistory("tordek", gm)) ?? [];
        };

        const lifecycleEntries = (history: readonly HistoryEntry[]) =>
          history.filter((entry) => entry.factType === "character.lifecycle");

        it("appears in the character's history as a lifecycle fact", async () => {
          const kb = await gatewayFrom(SEED);

          const entries = lifecycleEntries(await overridden(kb));

          expect(entries.at(-1)).toMatchObject({
            kind: "FactAsserted",
            factType: "character.lifecycle",
            effect: { status: "MISSING" },
          });
        });

        it("attributes the override to the member who made it", async () => {
          const startedAt = Date.now();
          const kb = await gatewayFrom(SEED);

          const { provenance } = lifecycleEntries(await overridden(kb)).at(-1)!;

          expect(provenance.redacted).toBe(false);
          if (provenance.redacted) return;
          expect(provenance.author).toEqual({ userId: gm.userId, tier: "GM" });
          expect(provenance.source).toEqual({ type: "GM_ACTION" });
          // Not merely parseable: a fixed timestamp satisfies both "parses" and
          // "is in order", so neither caught a gateway stamping the epoch.
          expect(Date.parse(provenance.recordedAt)).toBeGreaterThanOrEqual(startedAt);
          expect(Date.parse(provenance.recordedAt)).toBeLessThanOrEqual(Date.now());
        });

        it("marks the status the override replaced as superseded", async () => {
          // This is the "what it superseded" half of provenance. Without it a
          // reader sees two lifecycle facts and cannot tell which one holds.
          const kb = await gatewayFrom(SEED);

          const entries = lifecycleEntries(await overridden(kb));

          expect(entries.length).toBeGreaterThan(1);
          expect(entries.at(-2)?.superseded).toBe(true);
          expect(entries.at(-1)?.superseded).toBe(false);
        });

        it("gives the reason to the GM who recorded it", async () => {
          const kb = await gatewayFrom(SEED);

          expect(lifecycleEntries(await overridden(kb)).at(-1)?.detail).toEqual({ reason: REASON });
        });

        it("returns entries oldest first", async () => {
          const kb = await gatewayFrom(SEED);

          const times = (await overridden(kb)).map((entry) =>
            Date.parse(entry.provenance.recordedAt),
          );

          // Asserting sortedness alone passes on an empty history, which is
          // how this test first went green against a stub returning [].
          expect(times.length).toBeGreaterThan(2);
          expect(times).toEqual([...times].sort((a, b) => a - b));
        });

        it("keeps a GM's reason for an override from the character's owner", async () => {
          // The registry's default for character.lifecycle detail is GM_ONLY
          // (packages/kb/src/registry/fact-types.ts). A GM's reason for acting
          // on someone else's character is exactly what that default is for.
          const kb = await gatewayFrom(SEED);
          await overridden(kb);

          const own = (await kb.getCharacterHistory("tordek", actor)) ?? [];
          const override = own.filter((entry) => entry.factType === "character.lifecycle").at(-1);

          expect(override?.effect).toEqual({ status: "MISSING" });
          expect(override?.detail).toBeUndefined();
          expect(override?.provenance.redacted).toBe(true);
        });
      });

      // ADR 004 defaults detail to GM-only, which is right for facts a GM
      // records about a character and wrong for facts its owner records about
      // their own. The player who wrote the send-off has to be able to read it.
      describe("a retirement narrative is readable by its author", () => {
        const NARRATIVE = "Tordek hung up his axe and opened an inn at Marin's Hold.";

        const retired = async (kb: KnowledgeBaseGateway) => {
          await activate(kb);
          await kb.recordCharacterRetired(
            { characterId: "tordek", locationId: "marins-hold", narrative: NARRATIVE },
            actor,
          );
        };

        const retirement = async (kb: KnowledgeBaseGateway, context: ViewerContext) =>
          ((await kb.getCharacterHistory("tordek", context)) ?? [])
            .filter((entry) => entry.factType === "character.lifecycle")
            .at(-1);

        it("gives the narrative back to the owner who wrote it", async () => {
          const kb = await gatewayFrom(SEED);
          await retired(kb);

          expect((await retirement(kb, actor))?.detail).toEqual({ narrative: NARRATIVE });
        });

        it("gives the narrative to a GM", async () => {
          const kb = await gatewayFrom(SEED);
          await retired(kb);

          expect((await retirement(kb, gm))?.detail).toEqual({ narrative: NARRATIVE });
        });

        it("keeps the narrative from another player", async () => {
          const kb = await gatewayFrom(SEED);
          await retired(kb);

          const seen = await retirement(kb, otherPlayer);

          expect(seen?.detail).toBeUndefined();
          expect(seen?.provenance.redacted).toBe(true);
        });

        it("leaves the retirement itself visible to everyone who can see the character", async () => {
          // Only the narrative's visibility changes. If this dropped to OWNER
          // too, an activated character would vanish from another player's view.
          const kb = await gatewayFrom(SEED);
          await retired(kb);

          expect((await retirement(kb, otherPlayer))?.effect).toEqual({ status: "RETIRED" });
          expect((await retirement(kb, actor))?.effect).toEqual({ status: "RETIRED" });
        });

        it("tells a viewer who may not read the detail when it was recorded", async () => {
          // Redacted provenance still carries entryId, recordedAt and veracity:
          // the viewer learns that something happened, not who or why.
          const kb = await gatewayFrom(SEED);
          await retired(kb);

          expect((await retirement(kb, otherPlayer))?.provenance).toMatchObject({
            redacted: true,
            veracity: "CANON",
          });
        });
      });

      describe("history visibility", () => {
        it("has no history to give for a character the viewer cannot discover", async () => {
          // A draft is private to its owner, so it is the case that tests this.
          // Activating first would make the character campaign-discoverable and
          // the assertion would be wrong rather than strict - which is how this
          // test first failed.
          const kb = await gatewayFrom(SEED);

          expect(await kb.getCharacterHistory("tordek", otherPlayer)).toBeNull();
          expect(await kb.getCharacterHistory("tordek", gm)).toBeNull();
          expect(await kb.getCharacterHistory("ghost", gm)).toBeNull();
        });
      });

      it("advances the version on every write, not only on edits", async () => {
        // Optimistic concurrency rests on this. If activation left the version
        // alone, a client holding the pre-activation number could edit straight
        // over it and `expectedVersion` would never notice.
        const kb = await gatewayFrom(SEED);
        const created = (await kb.getCharacter("tordek", actor))!.version;

        const activated = (await activate(kb)).character.version;
        expect(activated, "activation").toBeGreaterThan(created);

        const overridden = (
          await kb.recordCharacterLifecycleOverridden(
            { characterId: "tordek", lifecycleStatus: "MISSING" },
            gm,
          )
        ).character.version;
        expect(overridden, "lifecycle override").toBeGreaterThan(activated);

        const retired = (
          await kb.recordCharacterRetired(
            { characterId: "tordek", locationId: "marins-hold" },
            actor,
          )
        ).character.version;
        expect(retired, "retirement").toBeGreaterThan(overridden);
      });

      it("moves a character to where they travelled", async () => {
        const kb = await gatewayFrom(SEED);
        await activate(kb);

        const { character } = await kb.recordCharacterTraveled(
          { characterId: "tordek", destinationLocationId: "swamp-siren" },
          actor,
        );

        expect(disclosedLocation(character)?.id).toBe("swamp-siren");
        expect(disclosedLocation(character)?.regionId).toBe("myre");
      });

      it("leaves everything but the location alone when a character travels", async () => {
        const kb = await gatewayFrom(SEED);
        await activate(kb);

        const { character } = await kb.recordCharacterTraveled(
          { characterId: "tordek", destinationLocationId: "swamp-siren" },
          actor,
        );

        expect(character.lifecycleStatus).toBe("ACTIVE");
        expect(character.countsAgainstRosterLimit).toBe(true);
        expect(character.name).toBe("Tordek");
      });

      it("advances the version when a character travels", async () => {
        const kb = await gatewayFrom(SEED);
        const activated = (await activate(kb)).character.version;

        const { character } = await kb.recordCharacterTraveled(
          { characterId: "tordek", destinationLocationId: "swamp-siren" },
          actor,
        );

        expect(character.version).toBeGreaterThan(activated);
      });

      it("refuses travel to a location it does not have", async () => {
        const kb = await gatewayFrom(SEED);
        await activate(kb);

        await expect(
          kb.recordCharacterTraveled(
            { characterId: "tordek", destinationLocationId: "nowhere" },
            actor,
          ),
        ).rejects.toThrow();
      });

      it("rejects every write against a character it does not have", async () => {
        const kb = await gatewayFrom(SEED);

        await expect(
          kb.recordCharacterEdited({ characterId: "ghost", expectedVersion: 1, name: "X" }, actor),
        ).rejects.toThrow();
        await expect(
          kb.recordCharacterActivated(
            { characterId: "ghost", startingLocationId: "marins-hold" },
            actor,
          ),
        ).rejects.toThrow();
        await expect(
          kb.recordCharacterRetired({ characterId: "ghost", locationId: "marins-hold" }, actor),
        ).rejects.toThrow();
        await expect(
          kb.recordCharacterLifecycleOverridden(
            { characterId: "ghost", lifecycleStatus: "ARCHIVED" },
            gm,
          ),
        ).rejects.toThrow();
        await expect(
          kb.recordCharacterTraveled(
            { characterId: "ghost", destinationLocationId: "marins-hold" },
            actor,
          ),
        ).rejects.toThrow();
      });
    });
  });
}
