import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { EventLog } from "../log/event-log.js";
import { openSqliteEventLog } from "../log/sqlite-event-log.js";
import { listLocations, listRegions, readLocation } from "../projection/place.js";
import { ANONYMOUS, as, GM, PLAYER, SYSTEM } from "../test-support.js";
import { importMap } from "./import-map.js";

type Loose = Record<string, unknown>;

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
const ruins = {
  id: "ruins",
  name: "Myre Castle Ruins",
  kind: "point-of-interest",
  hex: { x: 1200, y: 50 },
  visibleTo: "GM",
};

const mapOf = (locations: Loose[], overrides: Loose = {}): Loose => ({
  map: { id: "test-map", name: "Test" },
  regions: [
    { id: "gloaming", name: "The Gloaming" },
    { id: "myre", name: "Myre Swamp" },
  ],
  hexes: [
    { x: 4000, y: 29, regionId: "gloaming", terrain: "forest" },
    { x: 1200, y: 50, regionId: "myre", terrain: "swamp" },
  ],
  connections: [],
  locations,
  ...overrides,
});

describe("importMap", () => {
  let log: EventLog;

  beforeEach(() => {
    log = openSqliteEventLog(":memory:");
  });
  afterEach(() => log.close());

  it("records each region and location, with who and what they came from", async () => {
    expect(await importMap(log, mapOf([marinsHold, ruins]))).toEqual({
      regions: 2,
      locations: 2,
      alreadyImported: false,
    });

    const provenance = {
      author: { userId: "map-import", tier: "ADMINISTRATOR" },
      source: { type: "IMPORT", ref: "test-map" },
    };
    expect(await listRegions(log, SYSTEM)).toMatchObject([
      { id: "gloaming", name: { value: "The Gloaming", provenance } },
      { id: "myre", name: { value: "Myre Swamp", provenance } },
    ]);
    expect(await listLocations(log, SYSTEM)).toMatchObject([
      {
        id: "marins-hold",
        discoverability: "PUBLIC",
        name: { value: "Marin's Hold", provenance },
        kind: { value: { kind: "settlement", scale: "village" } },
        hex: { value: { column: 40, row: 29 } },
        region: { value: { entity: { id: "gloaming" } } },
      },
      {
        id: "ruins",
        discoverability: "GM_ONLY",
        kind: { value: { kind: "point-of-interest" } },
        hex: { value: { column: 12, row: 50 } },
        region: { value: { entity: { id: "myre" } } },
      },
    ]);
  });

  it("makes a place for members discoverable in the campaign", async () => {
    await importMap(log, mapOf([{ ...ruins, visibleTo: "PLAYER" }]));

    expect(await readLocation(log, as(PLAYER), "ruins")).not.toBeNull();
    expect(await readLocation(log, ANONYMOUS, "ruins")).toBeNull();
  });

  it("does nothing the second time", async () => {
    await importMap(log, mapOf([marinsHold]));
    const before = await log.readEntitiesOfType("location");

    expect(await importMap(log, mapOf([marinsHold]))).toMatchObject({ alreadyImported: true });
    expect(await log.readEntitiesOfType("location")).toEqual(before);
  });

  it("refuses a map whose places have changed since, saying why", async () => {
    await importMap(log, mapOf([marinsHold]));

    await expect(importMap(log, mapOf([marinsHold, ruins]))).rejects.toThrow(
      /test-map.*already.*different/,
    );
    expect(await listLocations(log, SYSTEM)).toHaveLength(1);
  });

  it.each<[string, Loose, RegExp]>([
    ["no visibleTo", { visibleTo: undefined }, /visibleTo/],
    ["an unknown visibleTo", { visibleTo: "GMM" }, /visibleTo/],
    ["one that is a built-in name", { visibleTo: "constructor" }, /visibleTo/],
    ["a place only administrators may see", { visibleTo: "ADMINISTRATOR" }, /visibleTo/],
    ["a hex off the map", { hex: { x: 9900, y: 1 } }, /hex/],
    ["a settlement with no scale", { kind: "settlement" }, /scale/],
    ["an unknown kind", { kind: "dungeon" }, /kind/],
    ["no name", { name: "" }, /name/],
  ])("refuses the whole map over a location with %s, naming it", async (_, change, message) => {
    const attempt = importMap(log, mapOf([marinsHold, { ...ruins, ...change }]));

    await expect(attempt).rejects.toThrow(/ruins/);
    await expect(attempt).rejects.toThrow(message);
    expect(await listRegions(log, SYSTEM)).toEqual([]);
  });

  it("refuses a location between columns, on a hex the map does declare", async () => {
    const hexes = [{ x: 4050, y: 29, regionId: "gloaming", terrain: "forest" }];
    const adrift = { ...marinsHold, hex: { x: 4050, y: 29 } };

    await expect(importMap(log, mapOf([adrift], { hexes }))).rejects.toThrow(/marins-hold.*column/);
  });

  it("refuses a location in a region the map does not declare", async () => {
    const hexes = [{ x: 1200, y: 50, regionId: "UNKNOWN", terrain: "swamp" }];

    await expect(importMap(log, mapOf([ruins], { hexes }))).rejects.toThrow(/UNKNOWN/);
  });

  it("refuses two locations with one id", async () => {
    await expect(importMap(log, mapOf([ruins, ruins]))).rejects.toThrow(/ruins/);
  });

  it.each([null, [], {}, { map: { id: "m" }, regions: "none" }])(
    "refuses %j, which is not a map",
    async (notAMap) => {
      await expect(importMap(log, notAMap)).rejects.toThrow();
    },
  );

  describe("the Western Reaches", () => {
    const path = new URL("../../../../data/maps/western-reaches-surface.json", import.meta.url);
    const map = JSON.parse(readFileSync(path, "utf8")) as {
      regions: { id: string; name: string }[];
      locations: { id: string; visibleTo: string; hex: { x: number; y: number } }[];
    };

    it("imports whole, and keeps GM-only places from players", async () => {
      await importMap(log, map);

      const regions = await listRegions(log, as(PLAYER));
      expect(regions.map(({ id, name }) => ({ id, name: name.value }))).toEqual(map.regions);
      const locations = await listLocations(log, as(GM));
      expect(locations.map(({ id, hex }) => ({ id, ...hex.value }))).toEqual(
        map.locations.map(({ id, hex }) => ({ id, column: hex.x / 100, row: hex.y })),
      );
      const forPlayers = map.locations.filter(({ visibleTo }) => visibleTo !== "GM");
      expect(forPlayers.length).toBeLessThan(map.locations.length);
      expect((await listLocations(log, as(PLAYER))).map(({ id }) => id)).toEqual(
        forPlayers.map(({ id }) => id),
      );
    });
  });
});
