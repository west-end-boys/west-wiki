import { describe, expect, it } from "vitest";

import { mapSeedFrom } from "./map-seed.js";

/** A two-region, three-hex map in the shape of data/maps/western-reaches-surface.json. */
function map(locations: unknown[]) {
  return {
    map: { id: "test", name: "Test" },
    regions: [
      { id: "gloaming", name: "The Gloaming" },
      { id: "myre", name: "Myre Swamp" },
    ],
    hexes: [
      { x: 4000, y: 29, regionId: "gloaming", terrain: "swamp" },
      { x: 4200, y: 29, regionId: "gloaming", terrain: "forest" },
      { x: 5000, y: 35, regionId: "myre", terrain: "swamp" },
    ],
    connections: [],
    locations,
  };
}

const marinsHold = {
  id: "marins-hold",
  name: "Marin's Hold",
  kind: "settlement",
  scale: "village",
  hex: { x: 4000, y: 29 },
  visibleTo: "ANONYMOUS",
  isSafe: true,
  allowsCharacterActivation: true,
};
const castleRuins = {
  id: "myre-castle-ruins",
  name: "Myre Castle Ruins",
  kind: "point-of-interest",
  hex: { x: 4200, y: 29 },
  visibleTo: "GM",
};
const bazagBal = {
  id: "bazag-bal",
  name: "Bazag-Bal",
  kind: "settlement",
  scale: "town",
  hex: { x: 5000, y: 35 },
  visibleTo: "ANONYMOUS",
  isSafe: true,
  allowsCharacterActivation: true,
};

describe("mapSeedFrom", () => {
  it("takes the map's regions", () => {
    expect(mapSeedFrom(map([])).regions).toEqual([
      { id: "gloaming", name: "The Gloaming" },
      { id: "myre", name: "Myre Swamp" },
    ]);
  });

  it("gives each location the region of its hex, with its kind, scale and floor", () => {
    const { locations } = mapSeedFrom(map([marinsHold, castleRuins, bazagBal]));

    expect(locations).toEqual([
      { id: "marins-hold", name: "Marin's Hold", kind: "settlement", scale: "village", regionId: "gloaming", visibleTo: "ANONYMOUS" },
      { id: "myre-castle-ruins", name: "Myre Castle Ruins", kind: "point-of-interest", regionId: "gloaming", visibleTo: "GM" },
      { id: "bazag-bal", name: "Bazag-Bal", kind: "settlement", scale: "town", regionId: "myre", visibleTo: "ANONYMOUS" },
    ]);
  });

  it("takes the starting locations from the map's activation flags, in map order", () => {
    // Campaign configuration, not part of the KB's location (ADR 005).
    expect(mapSeedFrom(map([bazagBal, castleRuins, marinsHold])).startingLocationIds).toEqual([
      "bazag-bal",
      "marins-hold",
    ]);
  });

  it.each([
    ["a hex the map does not have", { ...castleRuins, hex: { x: 9900, y: 1 } }, "myre-castle-ruins"],
    ["no visibility floor", { ...castleRuins, visibleTo: undefined }, "visibleTo"],
    ["an unknown visibility floor", { ...castleRuins, visibleTo: "GMM" }, "GMM"],
    ["a settlement without a scale", { ...marinsHold, scale: undefined }, "scale"],
    ["an unknown kind", { ...castleRuins, kind: "dungeon" }, "dungeon"],
  ])("refuses a location with %s", (_case, location, mentioned) => {
    expect(() => mapSeedFrom(map([location]))).toThrow(mentioned);
  });

  it("refuses a hex whose region the map does not declare", () => {
    const broken = map([castleRuins]);
    broken.hexes[1] = { x: 4200, y: 29, regionId: "nowhere", terrain: "forest" };

    expect(() => mapSeedFrom(broken)).toThrow("nowhere");
  });
});
