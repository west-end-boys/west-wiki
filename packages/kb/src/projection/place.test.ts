import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EntityId, VisibilityLevel } from "@west-wiki/contract";

import {
  ADMINISTRATOR,
  ANONYMOUS,
  as,
  fact,
  GM,
  OTHER_PLAYER,
  place,
  PLAYER,
  SYSTEM,
  TestKb,
} from "../test-support.js";
import { listCharactersOwnedBy, readCharacter } from "./character.js";
import { listLocations, listRegions, readLocation } from "./place.js";

const region = (id: EntityId, name: string) => [
  place("region", id),
  fact(id, "region.name", { name }),
];
const location = (
  id: EntityId,
  { level = "PUBLIC", regionId = "gloaming" }: { level?: VisibilityLevel; regionId?: string } = {},
) => [
  place("location", id, level),
  fact(id, "location.name", { name: `The ${id}` }),
  fact(id, "location.kind", { kind: "settlement", scale: "town" }),
  fact(id, "location.position", { hex: { column: 40, row: 29 }, regionId }),
];

describe("place projections", () => {
  let kb: TestKb;

  beforeEach(async () => {
    kb = new TestKb();
    await kb.record(
      ADMINISTRATOR,
      "IMPORT",
      ...region("gloaming", "The Gloaming"),
      ...region("myre", "Myre Swamp"),
      ...location("inn"),
      ...location("camp", { level: "CAMPAIGN", regionId: "myre" }),
      ...location("lair", { level: "GM_ONLY", regionId: "myre" }),
    );
  });
  afterEach(() => kb.log.close());

  const hideRegion = (id: EntityId) =>
    kb.record(GM, "GM_ACTION", fact(id, "entity.discoverability", { level: "GM_ONLY" }));

  describe("a location", () => {
    it("has its name, kind, hex and region, each with provenance", async () => {
      const inn = await readLocation(kb.log, as(GM), "inn");

      const from = (factType: string) => ({
        redacted: false,
        factType,
        author: ADMINISTRATOR,
        source: { type: "IMPORT", ref: "test" },
      });
      expect(inn).toMatchObject({
        id: "inn",
        version: expect.any(Number),
        discoverability: "PUBLIC",
        name: { value: "The inn", provenance: from("location.name") },
        kind: { value: { kind: "settlement", scale: "town" }, provenance: from("location.kind") },
        hex: { value: { column: 40, row: 29 }, provenance: from("location.position") },
        region: {
          value: { disclosed: true, entity: { id: "gloaming", name: "The Gloaming" } },
          provenance: from("location.position"),
        },
      });
    });

    it("tells its discoverability to GMs and the system only", async () => {
      expect(await readLocation(kb.log, SYSTEM, "inn")).toHaveProperty("discoverability");
      expect(await readLocation(kb.log, as(PLAYER), "inn")).not.toHaveProperty("discoverability");
    });

    it("is not found when hidden, missing, or not a location", async () => {
      expect(await readLocation(kb.log, as(PLAYER), "lair")).toBeNull();
      expect(await readLocation(kb.log, as(GM), "nowhere")).toBeNull();
      expect(await readLocation(kb.log, as(GM), "gloaming")).toBeNull();
    });

    it("does not name a region its viewer cannot discover", async () => {
      await hideRegion("gloaming");

      const inn = await readLocation(kb.log, as(PLAYER), "inn");

      expect(inn?.region.value).toEqual({ disclosed: false });
      expect(JSON.stringify(inn)).not.toMatch(/gloaming/i);
    });
  });

  it("lists locations to those who can discover them, in the order they were recorded", async () => {
    const ids = async (context: Parameters<typeof listLocations>[1]) =>
      (await listLocations(kb.log, context)).map(({ id }) => id);

    expect(await ids(ANONYMOUS)).toEqual(["inn"]);
    expect(await ids(as(PLAYER))).toEqual(["inn", "camp"]);
    expect(await ids(as(GM))).toEqual(["inn", "camp", "lair"]);
    expect(await ids(SYSTEM)).toEqual(["inn", "camp", "lair"]);
  });

  it("lists regions, but not hidden ones", async () => {
    await hideRegion("myre");

    expect(await listRegions(kb.log, as(PLAYER))).toMatchObject([
      { id: "gloaming", version: expect.any(Number), name: { value: "The Gloaming" } },
    ]);
    expect(await listRegions(kb.log, as(GM))).toHaveLength(2);
  });

  describe("a character's location", () => {
    let tordek: EntityId;
    let moved: string | undefined;

    beforeEach(async () => {
      tordek = await kb.createCharacter();
    });

    const moveTo = async (locationId: EntityId) => {
      [moved] = await kb.record(
        GM,
        "GM_ACTION",
        fact(tordek, "character.location", { locationId }),
      );
    };
    const locationFor = async (context: Parameters<typeof readCharacter>[1]) =>
      (await readCharacter(kb.log, context, tordek))?.currentLocation;

    it("is absent until there is one", async () => {
      expect(await readCharacter(kb.log, SYSTEM, tordek)).not.toHaveProperty("currentLocation");
    });

    it("is embedded, with the provenance of the move", async () => {
      await moveTo("inn");

      expect(await locationFor(as(OTHER_PLAYER))).toMatchObject({
        value: {
          disclosed: true,
          entity: {
            id: "inn",
            name: "The inn",
            kind: "settlement",
            scale: "town",
            regionId: "gloaming",
          },
        },
        provenance: { entryId: moved },
      });
    });

    it("is undisclosed, without id or name, to a viewer who cannot discover it", async () => {
      await moveTo("lair");

      const seen = await locationFor(as(PLAYER));
      expect(seen?.value).toEqual({ disclosed: false });
      expect(JSON.stringify(seen)).not.toMatch(/lair|myre/);
      expect((await locationFor(as(GM)))?.value).toMatchObject({ entity: { id: "lair" } });
    });

    it("is undisclosed rather than give away the id of a hidden region", async () => {
      await moveTo("inn");
      await hideRegion("gloaming");

      expect((await locationFor(as(PLAYER)))?.value).toEqual({ disclosed: false });
      expect((await locationFor(as(GM)))?.value).toMatchObject({ disclosed: true });
    });
  });

  it("reads the log as often for a long listing as for a short one", async () => {
    const reads = () => {
      const entity = vi.spyOn(kb.log, "readEntity");
      const ofType = vi.spyOn(kb.log, "readEntitiesOfType");
      return () => {
        const count = entity.mock.calls.length + ofType.mock.calls.length;
        entity.mockRestore();
        ofType.mockRestore();
        return count;
      };
    };
    const addCharacterAt = async (locationId: EntityId) => {
      const id = await kb.createCharacter();
      await kb.record(GM, "GM_ACTION", fact(id, "character.location", { locationId }));
    };
    const countReads = async () => {
      const stop = reads();
      await listLocations(kb.log, SYSTEM);
      expect(await listCharactersOwnedBy(kb.log, SYSTEM, PLAYER.userId)).not.toEqual([]);
      return stop();
    };
    await addCharacterAt("inn");
    await addCharacterAt("camp");
    const few = await countReads();

    for (const id of ["a", "b", "c", "d"]) {
      await kb.record(ADMINISTRATOR, "IMPORT", ...location(id));
      await addCharacterAt(id);
    }

    expect(few).toBeGreaterThan(0);
    expect(await countReads()).toBe(few);
  });
});
