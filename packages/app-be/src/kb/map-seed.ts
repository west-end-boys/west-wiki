import { readFileSync } from "node:fs";

import type { LocationId, RegionSummary, SettlementScale, ViewerRole } from "../index.js";
import type { SeedLocation } from "./stand-in-seed.js";

/**
 * What the stand-in KB and a new campaign are seeded with, read from a map
 * transcription such as data/maps/western-reaches-surface.json - the KB's
 * seed (ADR 005).
 */
export interface MapSeed {
  regions: RegionSummary[];
  locations: SeedLocation[];
  /**
   * The map's allowsCharacterActivation flags, in map order. Campaign
   * configuration (ADR 005), so it seeds the campaign, not the KB location.
   */
  startingLocationIds: LocationId[];
}

const VIEWER_ROLES: ReadonlySet<string> = new Set<ViewerRole>([
  "ANONYMOUS",
  "PLAYER",
  "GM",
  "ADMINISTRATOR",
]);
const SETTLEMENT_SCALES: ReadonlySet<string> = new Set<SettlementScale>([
  "city-state",
  "city",
  "town",
  "village",
]);

interface MapHex {
  x: number;
  y: number;
  regionId: string;
}

interface MapLocation {
  id: string;
  name: string;
  kind: string;
  scale?: string;
  hex: { x: number; y: number };
  visibleTo?: string;
  allowsCharacterActivation?: boolean;
}

interface MapFile {
  regions: RegionSummary[];
  hexes: MapHex[];
  locations: MapLocation[];
}

/** Read and convert a map file; see mapSeedFrom. */
export function readMapSeed(path: string): MapSeed {
  return mapSeedFrom(JSON.parse(readFileSync(path, "utf8")));
}

/**
 * Convert a parsed map file into a seed. Each location takes the region of the
 * hex it sits on. Bad data fails loudly rather than seeding a broken world: a
 * location on a missing hex, without a known visibility floor (the map README:
 * "There is no default"), of an unknown kind, or a settlement without a scale,
 * and a hex in an undeclared region.
 *
 * isSafe and allowsCharacterActivation are app affordances (ADR 005), so they
 * are not part of the KB location; the activation flags become
 * startingLocationIds.
 */
export function mapSeedFrom(map: unknown): MapSeed {
  const file = map as MapFile;
  const regions = file.regions.map(({ id, name }) => ({ id, name }));
  const declared = new Set(regions.map((region) => region.id));
  const regionOfHex = new Map<string, string>();
  for (const hex of file.hexes) {
    if (!declared.has(hex.regionId)) {
      throw new Error(`Map hex ${hex.x}/${hex.y} is in undeclared region "${hex.regionId}"`);
    }
    regionOfHex.set(`${hex.x}/${hex.y}`, hex.regionId);
  }

  const locations = file.locations.map((location) => toSeedLocation(location, regionOfHex));
  const startingLocationIds = file.locations
    .filter((location) => location.allowsCharacterActivation === true)
    .map((location) => location.id);
  return { regions, locations, startingLocationIds };
}

function toSeedLocation(location: MapLocation, regionOfHex: Map<string, string>): SeedLocation {
  const where = `Map location "${location.id}"`;
  const regionId = regionOfHex.get(`${location.hex.x}/${location.hex.y}`);
  if (regionId === undefined) {
    throw new Error(`${where} sits on hex ${location.hex.x}/${location.hex.y}, which the map does not have`);
  }
  if (location.visibleTo === undefined || !VIEWER_ROLES.has(location.visibleTo)) {
    throw new Error(`${where} has visibleTo "${location.visibleTo}"; it must be a viewer tier`);
  }
  const visibleTo = location.visibleTo as ViewerRole;
  const base = { id: location.id, name: location.name, regionId, visibleTo };

  if (location.kind === "point-of-interest") {
    return { ...base, kind: "point-of-interest" };
  }
  if (location.kind !== "settlement") {
    throw new Error(`${where} has kind "${location.kind}"; it must be settlement or point-of-interest`);
  }
  if (location.scale === undefined || !SETTLEMENT_SCALES.has(location.scale)) {
    throw new Error(`${where} is a settlement with scale "${location.scale}"; it needs a settlement scale`);
  }
  return { ...base, kind: "settlement", scale: location.scale as SettlementScale };
}
