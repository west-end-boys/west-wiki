/**
 * The viewer server's /import route, exercised against the real server.
 *
 * Preview and Apply hand corrections to tools/map-import.ts in a child process.
 * How that child is launched is the thing most likely to break: it used to be
 * node_modules/.bin/tsx, a POSIX shell shim that Windows cannot spawn, so both
 * buttons failed there while every unit test stayed green. Only a test that
 * starts the server and goes through the route catches that.
 */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SERVER_START_TIMEOUT_MS = 10_000;
const PORT_RANGE_START = 40_000;
const PORT_RANGE_SIZE = 10_000;

let dir;
let mapPath;
let server;
let baseUrl;

const terrainAt = (x, y) =>
  JSON.parse(readFileSync(mapPath, "utf8")).hexes.find((h) => h.x === x && h.y === y).terrain;

const startServer = (port, mapRel) =>
  new Promise((ready, fail) => {
    const child = spawn(
      process.execPath,
      ["tools/map-viewer/serve.mjs", "--port", String(port), "--map", mapRel],
      { cwd: ROOT },
    );
    const timer = setTimeout(
      () => fail(new Error("viewer server did not start")),
      SERVER_START_TIMEOUT_MS,
    );
    child.stdout.on("data", (chunk) => {
      if (String(chunk).includes("map-viewer")) {
        clearTimeout(timer);
        ready(child);
      }
    });
    child.on("error", fail);
  });

const postImport = async (body, { apply }) => {
  const res = await fetch(`${baseUrl}/import${apply ? "?apply=1" : ""}`, { method: "POST", body });
  return res.json();
};

beforeAll(async () => {
  // --map must point inside the repository, so the scratch map lives under
  // node_modules/.cache: inside the repo, and ignored by git if it is ever left behind.
  const cache = join(ROOT, "node_modules", ".cache");
  mkdirSync(cache, { recursive: true });
  dir = mkdtempSync(join(cache, "map-viewer-serve-test-"));
  mapPath = join(dir, "map.json");
  writeFileSync(
    mapPath,
    JSON.stringify({
      map: { id: "test", name: "Test" },
      regions: [{ id: "testland", name: "Testland" }],
      hexes: [
        { x: 300, y: 23, regionId: "testland", terrain: "forest" },
        { x: 300, y: 24, regionId: "testland", terrain: "forest" },
      ],
      connections: [],
      locations: [],
    }),
  );
  const port = PORT_RANGE_START + Math.floor(Math.random() * PORT_RANGE_SIZE);
  baseUrl = `http://127.0.0.1:${port}`;
  server = await startServer(port, relative(ROOT, mapPath));
});

afterAll(() => {
  server?.kill();
  rmSync(dir, { recursive: true, force: true });
});

describe("map-viewer /import", () => {
  it("should run a dry run through map-import without writing the map", async () => {
    const result = await postImport("[terrain]\nswamp: 323\n", { apply: false });

    expect(result).toMatchObject({ ok: true, applied: false });
    expect(result.stdout).toContain("forest -> swamp");
    expect(terrainAt(300, 23)).toBe("forest");
  });

  it("should apply corrections through map-import and write the map", async () => {
    const result = await postImport("[terrain]\nswamp: 324\n", { apply: true });

    expect(result).toMatchObject({ ok: true, applied: true });
    expect(terrainAt(300, 24)).toBe("swamp");
  });
});
