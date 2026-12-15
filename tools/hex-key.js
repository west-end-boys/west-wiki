/**
 * The GM Guide's Master Hex Key, turned into map locations.
 *
 * The key (Game Master's Guide to the Western Reaches, PDF pages 73-83) lists
 * every keyed surface location as one row: hex, region, terrain, name. A
 * trailing digit on the name is the settlement size, and an asterisk marks a
 * special NPC. Rows are read from `pdftotext -raw` output; `-layout` scrambles
 * the key's two-column table.
 *
 * The book's size marker does not decide a location's kind. ADR 005 splits the
 * kinds by affordance: Stilt Orc Village is marked as a village and is a point
 * of interest. So which rows are settlements, and which places players know
 * from the start, are operator decisions passed in, never inferred here.
 *
 * Plain JS with no dependencies, like the map-viewer modules, so it can be
 * tested directly and run by tools/hex-key-import.mjs.
 */

/** The book's settlement-size superscripts. */
const SCALE_BY_DIGIT = { 1: "village", 2: "town", 3: "city", 4: "city-state" };

/**
 * Terrain words as the book prints them, longest first so "Salt flat" wins
 * over a shorter prefix. Includes edge features (path, coast, river) that the
 * map records as connections or neighbouring hexes rather than hex terrain.
 */
const BOOK_TERRAINS = [
  "arctic sea", "salt flat", "grassland", "mountain", "volcano", "forest", "jungle", "swamp",
  "desert", "canyon", "ocean", "coast", "river", "lava", "lake", "path",
];

/** Book terrains that usually describe a hex's edges or surroundings, not the hex itself. */
const EDGE_TERRAINS = new Set(["path", "coast", "river"]);

/**
 * The book has no volcano terrain; it writes "Lava, mountain". The map's
 * `volcano` type is that combination, so either word describes a volcano hex.
 */
const BOOK_TERMS_FOR_VOLCANO = new Set(["lava", "mountain"]);

/** A Master Hex Key row: four digits, a space, then region, terrain and name. */
const ROW = /^(\d{3,4}) (.+)$/;

const DEFAULT_VISIBLE_TO = "GM";
const PUBLIC_VISIBLE_TO = "ANONYMOUS";

/** Book spellings that follow no rule, mapped to the map's region name. */
const BOOK_REGION_ALIASES = { "Tal-Yool Jungle": "Tal Yool Jungle" };

/**
 * The spellings the book uses for each region: "Gloaming, The" for "The
 * Gloaming", "Mtns" for "Mountains", plus BOOK_REGION_ALIASES. Longest first,
 * so a region name that prefixes another cannot match early.
 */
function bookRegionNames(regions) {
  const idByName = new Map(regions.map(({ id, name }) => [name, id]));
  const byBookName = new Map();
  for (const { id, name } of regions) {
    const spellings = [name, name.replace(/ Mountains$/, " Mtns")];
    if (name.startsWith("The ")) spellings.push(`${name.slice("The ".length)}, The`);
    for (const spelling of spellings) byBookName.set(spelling, id);
  }
  for (const [alias, name] of Object.entries(BOOK_REGION_ALIASES)) {
    if (idByName.has(name)) byBookName.set(alias, idByName.get(name));
  }
  return [...byBookName].sort(([a], [b]) => b.length - a.length);
}

/** Leading comma-separated terrain words, and whatever follows them. */
function splitTerrains(text) {
  const terrains = [];
  let rest = text;
  for (;;) {
    const terrain = BOOK_TERRAINS.find((t) => rest.toLowerCase().startsWith(t));
    if (terrain === undefined) return { terrains, rest };
    terrains.push(terrain);
    rest = rest.slice(terrain.length);
    if (!rest.startsWith(", ")) return { terrains, rest: rest.trimStart() };
    rest = rest.slice(", ".length);
  }
}

/** "Shar Oasis*1" -> name "Shar Oasis", specialNpc, scale "village". */
function splitName(text) {
  const match = text.match(/^(.*?)(\*?)([1-4]?)$/);
  return {
    name: match[1].trim(),
    specialNpc: match[2] === "*",
    scale: SCALE_BY_DIGIT[match[3]],
  };
}

/**
 * Parse `pdftotext -raw` output of the Master Hex Key.
 *
 * @param text - the extracted pages
 * @param regions - the map's `regions`, to resolve the book's region names
 * @returns `rows`, one per surface location, and `unparsed`, every row-shaped
 *   line whose region could not be matched. Underground (`M`-prefixed) rows and
 *   page furniture are not row-shaped and appear in neither.
 */
export function parseHexKey(text, regions) {
  const regionNames = bookRegionNames(regions);
  const rows = [];
  const unparsed = [];

  for (const line of text.split(/\r?\n/)) {
    const match = line.match(ROW);
    if (!match) continue;
    const [, ref, body] = match;
    const region = regionNames.find(([bookName]) => body.startsWith(`${bookName} `));
    if (!region) {
      unparsed.push(line);
      continue;
    }
    const { terrains, rest } = splitTerrains(body.slice(region[0].length + 1));
    rows.push({
      ref,
      col: Number(ref.slice(0, -2)),
      row: Number(ref.slice(-2)),
      regionId: region[1],
      terrains,
      ...splitName(rest),
    });
  }
  return { rows, unparsed };
}

/** Does a book terrain word describe this map terrain? */
function describes(bookTerrain, mapTerrain) {
  return (
    bookTerrain === mapTerrain ||
    (mapTerrain === "volcano" && BOOK_TERMS_FOR_VOLCANO.has(bookTerrain))
  );
}

/**
 * Rows the map disagrees with: a different region, a hex terrain the row does
 * not name, or a hex the map does not have.
 *
 * Any terrain the row names may match the hex, edge terrains included: a major
 * river fills its hex. But a row naming only edge terrains ("path") is never
 * flagged, since it says nothing about the hex itself.
 *
 * A terrain mismatch is a question, not a verdict. In The Gloaming every one
 * was a hex hidden under a location symbol on the poster, and the book was
 * right; fix those with tools/map-import.ts.
 */
export function terrainMismatches(rows, map) {
  const hexAt = new Map(map.hexes.map((h) => [`${h.x}/${h.y}`, h]));
  return rows.flatMap((row) => {
    const hex = hexAt.get(`${row.col * 100}/${row.row}`);
    const saysNothingAboutHex = row.terrains.every((t) => EDGE_TERRAINS.has(t));
    const terrainAgrees = saysNothingAboutHex || row.terrains.some((t) => describes(t, hex?.terrain));
    if (hex && hex.regionId === row.regionId && terrainAgrees) return [];
    return [{ row, mapTerrain: hex?.terrain, mapRegionId: hex?.regionId }];
  });
}

/** "Haldrin's Tower" -> "haldrins-tower", matching the ids already on the map. */
export function slugOf(name) {
  return name.toLowerCase().replace(/'/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/**
 * Ids that more than one row would get from its name alone. The key repeats a
 * few names (two Basilisk Cult temples in Tal Yool), and a location id must be
 * unique. Pass every row in the key, not one region's, so an id does not change
 * depending on which region was imported first.
 */
export function repeatedIds(rows) {
  const seen = new Set();
  const repeated = new Set();
  for (const row of rows) {
    const id = slugOf(row.name);
    if (seen.has(id)) repeated.add(id);
    seen.add(id);
  }
  return repeated;
}

/** A row's location id: its name's slug, plus its hex when the key repeats the name. */
export function locationId(row, repeated = new Set()) {
  const id = slugOf(row.name);
  return repeated.has(id) ? `${id}-${row.ref}` : id;
}

/**
 * A map location for one row.
 *
 * @param decisions.settlements - ids of rows that are settlements. Everything
 *   else is a point of interest, whatever size the book gives it.
 * @param decisions.public - ids visible to everyone. Everything else is GM-only.
 * @param decisions.repeated - ids the key repeats, from repeatedIds(); those
 *   rows get their hex appended to the id.
 */
export function toLocation(row, decisions) {
  const id = locationId(row, decisions.repeated);
  const hex = { x: row.col * 100, y: row.row };
  const visibleTo = decisions.public.includes(id) ? PUBLIC_VISIBLE_TO : DEFAULT_VISIBLE_TO;

  if (!decisions.settlements.includes(id)) {
    return { id, name: row.name, kind: "point-of-interest", hex, visibleTo };
  }
  if (row.scale === undefined) {
    throw new Error(`${id} is named as a settlement, but the hex key gives it no size`);
  }
  // Affordances are app-owned campaign configuration (ADR 005) and stay on the
  // settlement arm until #62 moves them app-side. A settlement is a safe
  // harbour; starting locations are opted into by hand.
  return {
    id,
    name: row.name,
    kind: "settlement",
    scale: row.scale,
    hex,
    visibleTo,
    isSafe: true,
    allowsCharacterActivation: false,
  };
}

/**
 * Add locations to `map.locations`, skipping any whose id or hex is already
 * taken, and keep the array in hex order (column, then row).
 *
 * @returns the locations actually added
 */
export function addLocations(map, locations) {
  const ids = new Set(map.locations.map((l) => l.id));
  const hexes = new Set(map.locations.map((l) => `${l.hex.x}/${l.hex.y}`));
  const added = locations.filter((l) => !ids.has(l.id) && !hexes.has(`${l.hex.x}/${l.hex.y}`));
  map.locations.push(...added);
  map.locations.sort((a, b) => a.hex.x - b.hex.x || a.hex.y - b.hex.y);
  return added;
}
