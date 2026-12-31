import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";

import { buildDevServer, DEV_ADMIN_EMAIL, DEV_ADMIN_PASSWORD, type DevServer } from "./dev-server.js";

/** Before every date the test schedules, so the downtime stays in the future. */
const clock = { today: () => "2026-09-01" };

/** The committed map, which the dev server is seeded from. */
const MAP_PATH = fileURLToPath(
  new URL("../../../data/maps/western-reaches-surface.json", import.meta.url),
);

/** What the map itself says, so these tests follow it as locations are added. */
const committedMap = JSON.parse(readFileSync(MAP_PATH, "utf8")) as {
  locations: Array<{ id: string; visibleTo: string; allowsCharacterActivation?: boolean }>;
};
const publicIds = committedMap.locations.filter((l) => l.visibleTo === "ANONYMOUS").map((l) => l.id);
const flaggedStarts = committedMap.locations.filter((l) => l.allowsCharacterActivation).map((l) => l.id);

describe("buildDevServer", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    // Close before deleting: Windows will not remove an open database file.
    for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  });

  function tempFiles() {
    const dir = mkdtempSync(join(tmpdir(), "dev-server-test-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    return {
      appDbPath: join(dir, "app.db"),
      kb: { kind: "file" as const, filePath: join(dir, "kb-events.json") },
      mapPath: MAP_PATH,
    };
  }

  /** The dev Administrator creates a player account and both log in. */
  async function adminAndPlayer(server: DevServer) {
    const admin = await login(server, DEV_ADMIN_EMAIL, DEV_ADMIN_PASSWORD);
    await request(server.app)
      .post("/accounts")
      .set("Authorization", admin)
      .send({ email: "player@example.com", password: "correct-horse-battery", role: "PLAYER" })
      .expect(201);
    return { admin, player: await login(server, "player@example.com", "correct-horse-battery") };
  }

  const locationsFor = async (server: DevServer, auth: string, query = "") =>
    (await request(server.app).get(`/locations${query}`).set("Authorization", auth)).body as Array<{
      id: string;
      regionId: string;
    }>;

  async function start(files: ReturnType<typeof tempFiles>): Promise<DevServer> {
    const server = await buildDevServer({ ...files, clock });
    cleanups.push(() => server.close());
    return server;
  }

  async function login(server: DevServer, email: string, password: string): Promise<string> {
    const response = await request(server.app).post("/auth/login").send({ email, password });
    expect(response.status).toBe(200);
    return `Bearer ${response.body.sessionId}`;
  }

  it("keeps accounts and commitments across a restart", async () => {
    const files = tempFiles();
    const first = await start(files);
    const admin = await login(first, DEV_ADMIN_EMAIL, DEV_ADMIN_PASSWORD);
    await request(first.app)
      .post("/accounts")
      .set("Authorization", admin)
      .send({ email: "player@example.com", password: "correct-horse-battery", role: "PLAYER" })
      .expect(201);
    await request(first.app)
      .post("/characters/tordek/activate")
      .set("Authorization", admin)
      .send({ startingLocationId: "marins-hold" })
      .expect(200);
    const scheduled = await request(first.app)
      .post("/characters/tordek/downtime")
      .set("Authorization", admin)
      .send({ type: "CAROUSING", startDate: "2026-11-12", endDate: "2026-11-14" })
      .expect(201);
    first.close();
    cleanups.pop();

    const second = await start(files);
    // Sessions are not kept (app ADR 008), so log in again.
    const adminAgain = await login(second, DEV_ADMIN_EMAIL, DEV_ADMIN_PASSWORD);
    await login(second, "player@example.com", "correct-horse-battery");
    const commitments = await request(second.app)
      .get("/characters/tordek/commitments")
      .set("Authorization", adminAgain);

    expect(commitments.body).toMatchObject([{ id: scheduled.body.id, type: "CAROUSING" }]);
  });

  it("seeds the dev campaign with its fixed id", async () => {
    const server = await start(tempFiles());
    const admin = await login(server, DEV_ADMIN_EMAIL, DEV_ADMIN_PASSWORD);

    const campaign = await request(server.app).get("/campaign").set("Authorization", admin);

    expect(campaign.body.id).toBe("western-reaches");
  });

  it("lists the map's public locations, each with its region, to a player", async () => {
    const server = await start(tempFiles());
    const { player } = await adminAndPlayer(server);

    const listed = await locationsFor(server, player);

    expect(listed.map((l) => l.id).sort()).toEqual([...publicIds].sort());
    expect(listed.every((l) => typeof l.regionId === "string" && l.regionId !== "")).toBe(true);
  });

  it("never lists a GM-only place to a player, but does to the Administrator", async () => {
    const server = await start(tempFiles());
    const { admin, player } = await adminAndPlayer(server);

    expect((await locationsFor(server, player)).map((l) => l.id)).not.toContain("myre-castle-ruins");
    expect(await locationsFor(server, admin)).toHaveLength(committedMap.locations.length);
  });

  it("offers the map's flagged settlements as the campaign's starting locations", async () => {
    const server = await start(tempFiles());
    const { admin, player } = await adminAndPlayer(server);

    const campaign = await request(server.app).get("/campaign").set("Authorization", admin);
    const starting = await locationsFor(server, player, "?startingLocation=true");

    expect(campaign.body.characterRules.startingLocationIds).toEqual(flaggedStarts);
    expect(starting.map((l) => l.id)).toEqual(flaggedStarts);
  });
});
