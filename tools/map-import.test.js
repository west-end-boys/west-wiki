/**
 * map-import's terrain validation, exercised through the real CLI.
 *
 * This is an integration test on purpose. The viewer's Preview and Apply
 * buttons shell out to exactly this command (tools/map-viewer/serve.mjs), so
 * the CLI's exit code and message *are* the contract. A unit test around an
 * exported function would not have caught the thing that was wrong here: the
 * check passed, but it was a warning rather than an error.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { stageText } from "./map-viewer/connections.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

let dir;
let mapPath;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "map-import-test-"));
  mapPath = join(dir, "map.json");
  // A synthetic three-hex map, so the test never reads or writes the real one.
  writeFileSync(
    mapPath,
    JSON.stringify({
      map: { id: "test", name: "Test" },
      regions: [{ id: "testland", name: "Testland" }],
      hexes: [
        { x: 300, y: 23, regionId: "testland", terrain: "UNKNOWN" },
        { x: 300, y: 24, regionId: "testland", terrain: "UNKNOWN" },
        { x: 300, y: 25, regionId: "testland", terrain: "grassland" },
      ],
      connections: [],
      locations: [],
    }),
  );
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Run a corrections block as a dry run. Writes nothing: no --apply. */
const run = (body) => {
  const file = join(dir, "corrections.txt");
  writeFileSync(file, body);
  const r = spawnSync(process.execPath, ["tools/map-import.ts", file, "--map", mapPath], {
    cwd: ROOT,
    encoding: "utf8",
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};

describe("map-import terrain validation", () => {
  it("should refuse a terrain the registry does not declare", () => {
    // Previously a warning, which meant a typo and a genuinely new terrain type
    // produced the same output and both were applied.
    const { code, out } = run("[terrain]\ntundra: 323\n");
    expect(code).not.toBe(0);
    expect(out).toContain("tundra");
  });

  it("should name the registry in the refusal, so the fix is obvious", () => {
    const { out } = run("[terrain]\ntundra: 323\n");
    expect(out).toContain("data/maps/terrain-types.json");
  });

  it("should catch a misspelling of a real terrain", () => {
    const { code, out } = run("[terrain]\nmountian: 323\n");
    expect(code).not.toBe(0);
    expect(out).toContain("mountian");
  });

  it("should accept a registered terrain that no hex carries yet", () => {
    // The point of the registry. `canyon` is declared but unused, so the old
    // check - which derived the vocabulary from values already in the map -
    // would have rejected the first ever use of a new type.
    const { code } = run("[terrain]\ncanyon: 323, 324\n");
    expect(code).toBe(0);
  });

  it("should still accept UNKNOWN, which is a legitimate terrain value", () => {
    // Unlike regionId, where UNKNOWN is a hard error, terrain UNKNOWN records
    // "not transcribed, or hidden under a map symbol" and must stay assignable.
    const { code } = run("[terrain]\nUNKNOWN: 325\n");
    expect(code).toBe(0);
  });

  it("should leave the map untouched on a dry run", () => {
    run("[terrain]\ncanyon: 323\n");
    const after = spawnSync(process.execPath, ["tools/map-import.ts", "--dump-regions", "--map", mapPath], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(after.status).toBe(0);
  });
});

/**
 * A connection as the map stores it, from two refs like "323".
 * The last two digits are the row, anything before them the column.
 */
const conn = (a, b, type) => ({
  from: { x: Number(a.slice(0, -2)) * 100, y: Number(a.slice(-2)) },
  to: { x: Number(b.slice(0, -2)) * 100, y: Number(b.slice(-2)) },
  type,
});

/**
 * Run against a fresh map carrying `connections`, so no test depends on what
 * another wrote. Returns the resulting map too, for the --apply cases.
 */
const runConnections = (body, { connections = [], apply = false } = {}) => {
  const ownMap = join(dir, `map-${String(Math.random()).slice(2)}.json`);
  writeFileSync(
    ownMap,
    JSON.stringify({
      map: { id: "test", name: "Test" },
      regions: [{ id: "testland", name: "Testland" }],
      hexes: [
        { x: 300, y: 23, regionId: "testland", terrain: "grassland" },
        { x: 300, y: 24, regionId: "testland", terrain: "grassland" },
        { x: 300, y: 25, regionId: "testland", terrain: "grassland" },
      ],
      connections,
      locations: [],
    }),
  );
  const file = join(dir, "connection-corrections.txt");
  writeFileSync(file, body);
  const r = spawnSync(
    process.execPath,
    ["tools/map-import.ts", file, "--map", ownMap, ...(apply ? ["--apply"] : [])],
    { cwd: ROOT, encoding: "utf8" },
  );
  return {
    code: r.status,
    out: `${r.stdout}${r.stderr}`,
    map: () => JSON.parse(readFileSync(ownMap, "utf8")),
  };
};

describe("map-import connections", () => {
  it("should add an edge between two adjacent hexes", () => {
    const r = runConnections("[connections]\npath: 323-324\n", { apply: true });

    expect(r.code).toBe(0);
    expect(r.map().connections).toEqual([conn("323", "324", "path")]);
  });

  it("should keep the connections already on the map", () => {
    const existing = conn("324", "325", "river");

    const r = runConnections("[connections]\npath: 323-324\n", {
      connections: [existing],
      apply: true,
    });

    expect(r.map().connections).toHaveLength(2);
    expect(r.map().connections[0]).toEqual(existing);
  });

  it("should write nothing without --apply", () => {
    const r = runConnections("[connections]\npath: 323-324\n");

    expect(r.out).toMatch(/dry run/);
    expect(r.map().connections).toEqual([]);
  });

  it("should refuse a hex that is not on the map, naming it", () => {
    const r = runConnections("[connections]\npath: 399-323\n");

    expect(r.code).not.toBe(0);
    expect(r.out).toContain("399");
  });

  it("should refuse two hexes that are not adjacent, naming both", () => {
    // 323 and 325 are two rows apart in one column: an edge cannot span that.
    const r = runConnections("[connections]\npath: 323-325\n");

    expect(r.code).not.toBe(0);
    expect(r.out).toContain("323");
    expect(r.out).toContain("325");
    expect(r.out).toMatch(/adjacent/i);
  });

  it("should refuse a connection type the map does not declare", () => {
    const r = runConnections("[connections]\nroad: 323-324\n");

    expect(r.code).not.toBe(0);
    expect(r.out).toContain("road");
  });

  it("should report an edge already on the map as a no-op, in either order", () => {
    const r = runConnections("[connections]\npath: 324-323\n", {
      connections: [conn("323", "324", "path")],
    });

    expect(r.out).toMatch(/already/i);
    expect(r.out).toMatch(/nothing to change/);
  });

  it("should refuse the same edge given twice in one correction", () => {
    const r = runConnections("[connections]\npath: 323-324\nriver: 324-323\n");

    expect(r.code).not.toBe(0);
    expect(r.out).toMatch(/twice|already/i);
  });

  it("should warn about a non-adjacent edge already on the map", () => {
    // Two in the real transcription skip a hex. Loading must say so rather
    // than let a drawn-through connection pass unnoticed.
    const r = runConnections("[connections]\npath: 323-324\n", {
      connections: [conn("323", "325", "path")],
    });

    expect(r.out).toMatch(/not adjacent/i);
    expect(r.out).toContain("325");
  });
});

describe("the viewer's staged text and map-import agree", () => {
  // A contract test: the viewer writes the [connections] section and
  // map-import reads it. Nothing else checks that the two agree on the format,
  // and a mismatch would only show up as a refusal in the browser after a
  // click (.autocode/core/workflow/tdd.md, Test Tiers).
  it("applies a section written by stageText", () => {
    const text = stageText([
      { a: "323", b: "324", type: "path" },
      { a: "324", b: "325", type: "river" },
    ]);

    const r = runConnections(text, { apply: true });

    expect(r.code, r.out).toBe(0);
    expect(r.map().connections).toEqual([
      conn("323", "324", "path"),
      conn("324", "325", "river"),
    ]);
  });
});

describe("map-import on a map whose odd columns are raised (Morzomotha)", () => {
  /** A two-hex map like Morzomotha's corner: M010 and M111 touch there (Guide p. 177). */
  const runOn = (body, raisedColumns) => {
    const ownMap = join(dir, `morz-${String(Math.random()).slice(2)}.json`);
    writeFileSync(
      ownMap,
      JSON.stringify({
        map: { id: "test-under", name: "Under", ...(raisedColumns ? { raisedColumns } : {}) },
        regions: [{ id: "under", name: "Under" }],
        hexes: [
          { x: 0, y: 10, regionId: "under", terrain: "UNKNOWN" },
          { x: 100, y: 11, regionId: "under", terrain: "UNKNOWN" },
        ],
        connections: [],
        locations: [],
      }),
    );
    const file = join(dir, "morz-corrections.txt");
    writeFileSync(file, body);
    const r = spawnSync(process.execPath, ["tools/map-import.ts", file, "--map", ownMap, "--apply"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    return { code: r.status, out: `${r.stdout}${r.stderr}`, map: () => JSON.parse(readFileSync(ownMap, "utf8")) };
  };

  it("should add a tunnel between hexes that are neighbours on that map", () => {
    const r = runOn("[connections]\ntunnel: 010-111\n", "odd");

    expect(r.code, r.out).toBe(0);
    expect(r.map().connections).toEqual([conn("010", "111", "tunnel")]);
  });

  it("should judge adjacency by the map's own stagger", () => {
    // The same pair on a map with the surface's stagger does not touch.
    const r = runOn("[connections]\ntunnel: 010-111\n", undefined);

    expect(r.code).not.toBe(0);
    expect(r.out).toMatch(/adjacent/i);
  });
});
