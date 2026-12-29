import type {
  AppendBatchRequest,
  Entry,
  FactAsserted,
  FactPayloads,
  FactType,
  RegionId,
  VisibilityLevel,
} from "@west-wiki/contract";

import { InvalidFactError } from "../registry/invalid-fact-error.js";
import { type Fields, parseObject, parseOneOf, parseText } from "../registry/parse.js";
import { findFactType } from "../registry/registry.js";

const FACT_VERSION = 1;
const X_PER_COLUMN = 100;

/** ADMINISTRATOR is left out: the KB has no level that hides a place from GMs. */
const DISCOVERABILITY = {
  ANONYMOUS: "PUBLIC",
  PLAYER: "CAMPAIGN",
  GM: "GM_ONLY",
} as const satisfies Record<string, VisibilityLevel>;
const FLOORS = Object.keys(DISCOVERABILITY) as (keyof typeof DISCOVERABILITY)[];

export interface MapBatch {
  mapId: string;
  regions: number;
  locations: number;
  request: AppendBatchRequest;
}

/**
 * The batch that records a map transcription's regions and locations
 * (doc/kb/SPECS.md, Map import). Throws if anything in it cannot be recorded
 * faithfully, naming the place at fault. data/maps/README.md describes the file.
 */
export function buildMapBatch(input: unknown): MapBatch {
  const map = parseObject(input, "the map file");
  const mapId = parseText(parseObject(map.map, "map").id, "map id");
  const regions = parseList(map.regions, "regions");
  const locations = parseList(map.locations, "locations");
  const regionByHex = indexHexes(parseList(map.hexes, "hexes"));
  const regionIds = new Set(regions.map(({ id }) => id));
  return {
    mapId,
    regions: regions.length,
    locations: locations.length,
    request: {
      idempotencyKey: `map-import:${mapId}`,
      actor: { userId: "map-import", tier: "ADMINISTRATOR" },
      source: { type: "IMPORT", ref: mapId },
      entries: [
        ...regions.flatMap((region) => naming("region", region, () => regionEntries(region))),
        ...locations.flatMap((location) =>
          naming("location", location, () => {
            const regionId = regionOf(location, regionByHex);
            if (!regionIds.has(regionId)) {
              throw new InvalidFactError(`the map does not declare its region, ${regionId}`);
            }
            return locationEntries(location, regionId);
          }),
        ),
      ],
    },
  };
}

function regionEntries(region: Fields): Entry[] {
  const id = parseText(region.id, "id");
  return [
    { kind: "EntityCreated", entityType: "region", entityId: id, discoverability: "PUBLIC" },
    fact(id, "region.name", { name: region.name }),
  ];
}

function locationEntries(location: Fields, regionId: RegionId): Entry[] {
  const id = parseText(location.id, "id");
  const { name, kind, scale } = location;
  const { x, y } = parseObject(location.hex, "hex");
  const visibleTo = parseOneOf(location.visibleTo, "visibleTo", FLOORS);
  return [
    {
      kind: "EntityCreated",
      entityType: "location",
      entityId: id,
      discoverability: DISCOVERABILITY[visibleTo],
    },
    fact(id, "location.name", { name }),
    fact(id, "location.kind", scale === undefined ? { kind } : { kind, scale }),
    fact(id, "location.position", {
      hex: { column: Number(x) / X_PER_COLUMN, row: y },
      regionId,
    }),
  ];
}

/** A fact whose payload is checked here, while the place it came from can still be named. */
function fact<T extends FactType>(id: string, factType: T, effect: Fields): FactAsserted {
  return {
    kind: "FactAsserted",
    subject: { id },
    factType,
    factTypeVersion: FACT_VERSION,
    effect: findFactType(factType, FACT_VERSION).parseEffect(effect) as FactPayloads[T]["effect"],
  } as FactAsserted;
}

function regionOf(location: Fields, regionByHex: ReadonlyMap<string, unknown>): RegionId {
  const hex = parseObject(location.hex, "hex");
  const regionId = regionByHex.get(hexKey(hex));
  if (regionId === undefined) throw new InvalidFactError(`hex ${hexKey(hex)} is not on the map`);
  return parseText(regionId, "regionId");
}

const indexHexes = (hexes: Fields[]): ReadonlyMap<string, unknown> =>
  new Map(hexes.map((hex) => [hexKey(hex), hex.regionId]));

const hexKey = ({ x, y }: Fields): string => `${String(x)},${String(y)}`;

function parseList(input: unknown, what: string): Fields[] {
  if (!Array.isArray(input)) throw new InvalidFactError(`${what} must be a list`);
  return input.map((item) => parseObject(item, `each of ${what}`));
}

/** Say which place a complaint is about: the file has hundreds. */
function naming<T>(what: string, { id }: Fields, build: () => T): T {
  try {
    return build();
  } catch (error) {
    if (!(error instanceof InvalidFactError)) throw error;
    throw new InvalidFactError(`${what} ${String(id)}: ${error.message}`, { cause: error });
  }
}
