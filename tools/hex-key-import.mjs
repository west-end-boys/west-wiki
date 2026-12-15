/**
 * Add one region's locations to the surface map from the GM Guide's Master Hex
 * Key. A dry run unless passed --apply, like tools/map-import.ts.
 *
 *   node tools/hex-key-import.mjs --region myre
 *   node tools/hex-key-import.mjs --region gloaming \
 *     --settlement marins-hold --settlement wardenwood \
 *     --public marins-hold --public wardenwood --apply
 *
 * --region      map region id (required)
 * --settlement  id of a row that is a settlement; repeatable. Every other row
 *               becomes a point of interest, whatever size the book gives it.
 * --public      id visible to everyone; repeatable. Every other row is GM-only.
 * --pdf         the guide (default: DEFAULT_PDF below)
 * --map         the surface map (default: DEFAULT_MAP below)
 *
 * Needs `pdftotext` (poppler) on PATH. The dry run lists the region's rows with
 * the id each would get, the book's size marker, and every row the map
 * disagrees with on terrain or region. Terrain corrections go through
 * tools/map-import.ts, not this script. Existing locations are never changed:
 * a row whose id or hex is already on the map is skipped.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  addLocations,
  locationId,
  parseHexKey,
  repeatedIds,
  terrainMismatches,
  toLocation,
} from "./hex-key.js";
import { locationProblems } from "./map-viewer/locations.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DEFAULT_PDF = "data/reference/Game Master's Guide to the Western Reaches V1.pdf";
const DEFAULT_MAP = "data/maps/western-reaches-surface.json";
const HEX_KEY_FIRST_PAGE = 73;
const HEX_KEY_LAST_PAGE = 83;
const EXIT_USAGE = 2;

const argv = process.argv.slice(2);
const values = (name) => argv.flatMap((arg, i) => (arg === `--${name}` && argv[i + 1] ? [argv[i + 1]] : []));
const value = (name, fallback) => values(name)[0] ?? fallback;

const regionId = value("region");
const settlements = values("settlement");
const publicIds = values("public");
const apply = argv.includes("--apply");
const pdfPath = resolve(ROOT, value("pdf", DEFAULT_PDF));
const mapPath = resolve(ROOT, value("map", DEFAULT_MAP));

function fail(message) {
  console.error(message);
  process.exit(EXIT_USAGE);
}

function extractHexKey() {
  const result = spawnSync(
    "pdftotext",
    ["-raw", "-f", String(HEX_KEY_FIRST_PAGE), "-l", String(HEX_KEY_LAST_PAGE), pdfPath, "-"],
    { encoding: "utf8" },
  );
  if (result.error) fail(`could not run pdftotext (poppler) - is it on PATH? ${result.error.message}`);
  if (result.status !== 0) fail(`pdftotext failed on ${pdfPath}:\n${result.stderr}`);
  return result.stdout;
}

if (!regionId) fail("usage: node tools/hex-key-import.mjs --region <id> [--settlement <id>]... [--public <id>]... [--apply]");

const map = JSON.parse(readFileSync(mapPath, "utf8"));
if (!map.regions.some((r) => r.id === regionId)) {
  fail(`no region "${regionId}"; the map declares: ${map.regions.map((r) => r.id).join(", ")}`);
}

const { rows, unparsed } = parseHexKey(extractHexKey(), map.regions);
for (const line of unparsed) console.log(`UNPARSED (region not recognised): ${line}`);

const regionRows = rows.filter((r) => r.regionId === regionId);
// Repeated names are found across the whole key, so an id never depends on
// which region is imported first.
const repeated = repeatedIds(rows);
const regionIds = new Set(regionRows.map((r) => locationId(r, repeated)));
const unknown = [...settlements, ...publicIds].filter((id) => !regionIds.has(id));
if (unknown.length > 0) fail(`not in ${regionId}'s hex key rows: ${unknown.join(", ")}`);

const decisions = { settlements, public: publicIds, repeated };
const locations = regionRows.map((row) => toLocation(row, decisions));

console.log(`\n${regionId}: ${regionRows.length} rows in the hex key\n`);
for (const [i, row] of regionRows.entries()) {
  const l = locations[i];
  const book = [row.scale, row.specialNpc ? "special NPC" : undefined].filter(Boolean).join(", ");
  console.log(
    `  ${row.ref.padStart(4)}  ${l.id.padEnd(26)} ${l.kind.padEnd(17)} ${l.visibleTo.padEnd(9)} ${book}`,
  );
}

const mismatches = terrainMismatches(regionRows, map);
if (mismatches.length > 0) {
  console.log(`\n${mismatches.length} row(s) the map disagrees with - check the guide's Local Hexes:`);
  for (const { row, mapTerrain, mapRegionId } of mismatches) {
    console.log(
      `  ${row.ref.padStart(4)}  ${row.name}: book ${row.regionId}/${row.terrains.join(", ")}, ` +
        `map ${mapRegionId ?? "no such hex"}/${mapTerrain ?? "-"}`,
    );
  }
}

const added = addLocations(map, locations);
const problems = locationProblems(map);
if (problems.length > 0) fail(`refusing to write - the result has location problems:\n  ${problems.join("\n  ")}`);

console.log(`\n${added.length} new location(s); ${regionRows.length - added.length} already on the map`);
if (!apply) {
  console.log("dry run - pass --apply to write them");
} else if (added.length > 0) {
  writeFileSync(mapPath, `${JSON.stringify(map, null, 2)}\n`);
  console.log(`wrote ${added.length} location(s) to ${value("map", DEFAULT_MAP)}`);
}
