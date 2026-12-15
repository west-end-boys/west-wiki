import { describe, expect, it } from "vitest";
import { addLocations, parseHexKey, repeatedIds, terrainMismatches, toLocation } from "./hex-key.js";

const REGIONS = [
  { id: "gloaming", name: "The Gloaming" },
  { id: "djurum", name: "Djurum Desert" },
  { id: "kyzian", name: "Kyzian Steppes" },
  { id: "tal-yool", name: "Tal Yool Jungle" },
  { id: "rimespire", name: "Rimespire Mountains" },
  { id: "andrik", name: "Isles of Andrik" },
];

/** Rows as `pdftotext -raw` prints them, with the page furniture around them. */
const KEY_TEXT = [
  "80",
  "Hex Region Terrain Description",
  "4460 Djurum Desert Desert Fortress Ruins",
  "4528 Gloaming, The Swamp The Vile Well",
  "4649 Kyzian Steppes Grassland Prince Laila1",
  "4658 Djurum Desert Desert Shar Oasis*1",
  "4768 Djurum Desert Salt flat, path Scrag Flats",
  "3826 Gloaming, The Forest, lake Haldrin's Tower",
  "2662 Tal-Yool Jungle Jungle, river Giant Ants",
  "4705 Rimespire Mtns Mountain Lastwatch Keep",
  "503 Isles of Andrik Arctic sea Sea Nymphs",
  "M810 Morzomotha Deep tunnels Oracle Lair",
  "MASTER HEX KEY",
  "1Village 2Town 3City 4City-State Access to Morzomotha *Special NPC",
].join("\n");

const rowNamed = (name) => parseHexKey(KEY_TEXT, REGIONS).rows.find((r) => r.name === name);

const row = (overrides = {}) => ({
  ref: "4528",
  col: 45,
  row: 28,
  regionId: "gloaming",
  terrains: ["swamp"],
  name: "The Vile Well",
  scale: undefined,
  specialNpc: false,
  ...overrides,
});

describe("parseHexKey", () => {
  it("should read a row's hex, region, terrain and name", () => {
    expect(rowNamed("The Vile Well")).toEqual(row());
  });

  it("should read the book's inverted and abbreviated region names", () => {
    expect(rowNamed("Giant Ants").regionId).toBe("tal-yool");
    expect(rowNamed("Lastwatch Keep").regionId).toBe("rimespire");
  });

  it("should read a trailing digit as settlement scale", () => {
    expect(rowNamed("Prince Laila").scale).toBe("village");
  });

  it("should read an asterisk before the scale as a special NPC", () => {
    expect(rowNamed("Shar Oasis")).toMatchObject({ specialNpc: true, scale: "village" });
  });

  it("should read arctic sea as terrain, not as part of the name", () => {
    expect(rowNamed("Sea Nymphs")).toMatchObject({ ref: "503", col: 5, row: 3, terrains: ["arctic sea"] });
  });

  it("should read multi-word and comma-separated terrains", () => {
    expect(rowNamed("Scrag Flats").terrains).toEqual(["salt flat", "path"]);
    expect(rowNamed("Haldrin's Tower").terrains).toEqual(["forest", "lake"]);
  });

  it("should skip page furniture and underground rows", () => {
    expect(parseHexKey(KEY_TEXT, REGIONS).rows).toHaveLength(9);
  });

  it("should report a row whose region it cannot match rather than drop it", () => {
    const { rows, unparsed } = parseHexKey("1234 Nowhere Marsh Swamp Lost Hut", REGIONS);

    expect(rows).toEqual([]);
    expect(unparsed).toEqual(["1234 Nowhere Marsh Swamp Lost Hut"]);
  });
});

describe("terrainMismatches", () => {
  const map = {
    hexes: [
      { x: 4500, y: 28, regionId: "gloaming", terrain: "forest" },
      { x: 3800, y: 26, regionId: "gloaming", terrain: "lake" },
      { x: 4700, y: 68, regionId: "djurum", terrain: "salt flat" },
      { x: 1100, y: 66, regionId: "tal-yool", terrain: "volcano" },
      { x: 2300, y: 54, regionId: "tal-yool", terrain: "river" },
    ],
  };

  it("should accept the map's volcano for the book's lava and mountain", () => {
    const peak = row({ ref: "1166", col: 11, row: 66, regionId: "tal-yool", terrains: ["lava", "mountain"] });

    expect(terrainMismatches([peak], map)).toEqual([]);
  });

  it("should accept a river hex for a row that names river", () => {
    // River is usually an edge feature in the key, but a major river fills
    // the hex on the map, and then it is the hex's terrain.
    const confluence = row({ ref: "2354", col: 23, row: 54, regionId: "tal-yool", terrains: ["river", "lava"] });

    expect(terrainMismatches([confluence], map)).toEqual([]);
  });

  it("should flag a row whose terrain the map hex does not have", () => {
    expect(terrainMismatches([row()], map)).toEqual([
      { row: row(), mapTerrain: "forest", mapRegionId: "gloaming" },
    ]);
  });

  it("should accept a row when any of its terrains matches the hex", () => {
    const tower = row({ ref: "3826", col: 38, row: 26, terrains: ["forest", "lake"] });

    expect(terrainMismatches([tower], map)).toEqual([]);
  });

  it("should ignore path, coast and river, which describe edges rather than the hex", () => {
    const flats = row({ ref: "4768", col: 47, row: 68, regionId: "djurum", terrains: ["salt flat", "path"] });

    expect(terrainMismatches([flats], map)).toEqual([]);
  });

  it("should flag a row whose region disagrees with the map", () => {
    const misplaced = row({ ref: "4768", col: 47, row: 68, terrains: ["salt flat"] });

    expect(terrainMismatches([misplaced], map)).toEqual([
      { row: misplaced, mapTerrain: "salt flat", mapRegionId: "djurum" },
    ]);
  });

  it("should flag a row whose hex is not on the map", () => {
    const offGrid = row({ ref: "9999", col: 99, row: 99 });

    expect(terrainMismatches([offGrid], map)).toEqual([
      { row: offGrid, mapTerrain: undefined, mapRegionId: undefined },
    ]);
  });
});

describe("repeatedIds", () => {
  it("should name the ids that more than one row would get", () => {
    const rows = [
      row({ ref: "1246", name: "Basilisk Cult" }),
      row({ ref: "1750", name: "Basilisk Cult" }),
      row(),
    ];

    expect(repeatedIds(rows)).toEqual(new Set(["basilisk-cult"]));
  });
});

describe("toLocation", () => {
  const NONE = { settlements: [], public: [] };

  it("should add the hex to the id of a name the key repeats", () => {
    const cult = row({ ref: "1246", col: 12, row: 46, name: "Basilisk Cult" });

    const location = toLocation(cult, { ...NONE, repeated: new Set(["basilisk-cult"]) });

    expect(location).toMatchObject({ id: "basilisk-cult-1246", name: "Basilisk Cult" });
  });

  it("should make a GM-only point of interest by default", () => {
    expect(toLocation(row(), NONE)).toEqual({
      id: "the-vile-well",
      name: "The Vile Well",
      kind: "point-of-interest",
      hex: { x: 4500, y: 28 },
      visibleTo: "GM",
    });
  });

  it("should ignore the book's scale on a point of interest", () => {
    const orcs = row({ name: "Stilt Orc Village", scale: "village" });

    expect(toLocation(orcs, NONE)).not.toHaveProperty("scale");
  });

  it("should make a named settlement, safe and not a starting location", () => {
    const town = row({ name: "Wardenwood", scale: "village" });

    expect(toLocation(town, { settlements: ["wardenwood"], public: [] })).toMatchObject({
      kind: "settlement",
      scale: "village",
      isSafe: true,
      allowsCharacterActivation: false,
    });
  });

  it("should make a named place visible to everyone", () => {
    expect(toLocation(row(), { settlements: [], public: ["the-vile-well"] }).visibleTo).toBe(
      "ANONYMOUS",
    );
  });

  it("should refuse a settlement the book gives no scale", () => {
    expect(() => toLocation(row(), { settlements: ["the-vile-well"], public: [] })).toThrow(
      "the-vile-well",
    );
  });
});

describe("addLocations", () => {
  const location = (id, x, y) => ({ id, name: id, kind: "point-of-interest", hex: { x, y }, visibleTo: "GM" });

  it("should add new locations in hex order", () => {
    const map = { locations: [location("b", 4000, 29)] };

    const added = addLocations(map, [location("c", 4200, 10), location("a", 3000, 50)]);

    expect(added.map((l) => l.id)).toEqual(["c", "a"]);
    expect(map.locations.map((l) => l.id)).toEqual(["a", "b", "c"]);
  });

  it("should skip a location whose id or hex is already on the map", () => {
    const map = { locations: [location("b", 4000, 29)] };

    const added = addLocations(map, [location("b", 1, 1), location("z", 4000, 29)]);

    expect(added).toEqual([]);
    expect(map.locations).toHaveLength(1);
  });
});
