import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { startKb, type RunningKb } from "./kb/kb-service.harness.js";
import { buildProductionServer, MIN_ADMIN_PASSWORD_LENGTH } from "./production-server.js";

const MAP_PATH = fileURLToPath(
  new URL("../../../data/maps/western-reaches-surface.json", import.meta.url),
);
const ADMIN = { APP_ADMIN_EMAIL: "keeper@example.com", APP_ADMIN_PASSWORD: "a-long-enough-secret" };

describe("buildProductionServer", () => {
  const cleanups: Array<() => void> = [];
  let kb: RunningKb;

  beforeEach(async () => {
    // The production server reads the world from the KB service, so one has to
    // be running, with the map imported, for a character to be placed at all.
    kb = await startKb(JSON.parse(readFileSync(MAP_PATH, "utf8")));
  });

  afterEach(async () => {
    // Close before deleting: Windows will not remove an open database file.
    for (const cleanup of cleanups.splice(0).reverse()) cleanup();
    await kb.close();
    expect(kb.faults).toEqual([]);
  });

  function tempFiles() {
    const dir = mkdtempSync(join(tmpdir(), "production-server-test-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    return { appDbPath: join(dir, "app.db"), mapPath: MAP_PATH };
  }

  async function start(files: ReturnType<typeof tempFiles>, env: Record<string, string | undefined>) {
    const server = await buildProductionServer({ ...files, env: { KB_URL: kb.baseUrl, ...env } });
    cleanups.push(() => server.close());
    return server;
  }

  async function login(app: Parameters<typeof request>[0], email: string, password: string) {
    const response = await request(app).post("/auth/login").send({ email, password });
    return response.status === 200 ? `Bearer ${response.body.sessionId}` : undefined;
  }

  it("seeds the Administrator from the environment, and no character", async () => {
    const { app } = await start(tempFiles(), ADMIN);

    const admin = await login(app, ADMIN.APP_ADMIN_EMAIL, ADMIN.APP_ADMIN_PASSWORD);
    const characters = await request(app).get("/characters").set("Authorization", admin ?? "");

    expect(admin).toBeDefined();
    expect(characters.body).toEqual([]);
  });

  it("does not have the dev Administrator", async () => {
    const { app } = await start(tempFiles(), ADMIN);

    expect(await login(app, "gm@example.com", "gm-password")).toBeUndefined();
  });

  it.each(["APP_ADMIN_EMAIL", "APP_ADMIN_PASSWORD"])(
    "refuses to start a new database without %s, naming it",
    async (missing) => {
      const env = { ...ADMIN, [missing]: undefined };

      await expect(start(tempFiles(), env)).rejects.toThrow(missing);
    },
  );

  it("refuses an Administrator password shorter than the minimum", async () => {
    const env = { ...ADMIN, APP_ADMIN_PASSWORD: "x".repeat(MIN_ADMIN_PASSWORD_LENGTH - 1) };

    await expect(start(tempFiles(), env)).rejects.toThrow(String(MIN_ADMIN_PASSWORD_LENGTH));
  });

  it("starts on an existing database without the variables, keeping its Administrator", async () => {
    const files = tempFiles();
    const first = await start(files, ADMIN);
    first.close();
    cleanups.pop();

    const { app } = await start(files, {});

    expect(await login(app, ADMIN.APP_ADMIN_EMAIL, ADMIN.APP_ADMIN_PASSWORD)).toBeDefined();
  });

  it("serves a character created through the real KB, start to finish", async () => {
    const { app } = await start(tempFiles(), ADMIN);
    const admin = (await login(app, ADMIN.APP_ADMIN_EMAIL, ADMIN.APP_ADMIN_PASSWORD)) ?? "";

    const created = await request(app)
      .post("/characters")
      .set("Authorization", admin)
      .send({ name: "Tordek", gameData: { class: "fighter" } });
    const listed = await request(app).get("/characters").set("Authorization", admin);
    const read = await request(app)
      .get(`/characters/${String(created.body.character.id)}`)
      .set("Authorization", admin);

    expect(created.status).toBe(201);
    // The KB minted the id, so it is not one the application chose.
    expect(created.body.character.id).toMatch(/^character-/);
    expect(created.body.character.lifecycleStatus).toBe("DRAFT");
    expect(listed.body).toHaveLength(1);
    expect(read.body.name).toBe("Tordek");
  });

  it("answers KB_UNAVAILABLE when the KB is not running", async () => {
    // Configured but unreachable: the application must say so plainly rather
    // than fail as though the character did not exist.
    const { app } = await start(tempFiles(), { ...ADMIN, KB_URL: "http://127.0.0.1:1" });
    const admin = (await login(app, ADMIN.APP_ADMIN_EMAIL, ADMIN.APP_ADMIN_PASSWORD)) ?? "";

    const listed = await request(app).get("/characters").set("Authorization", admin);

    expect(listed.body.code).toBe("KB_UNAVAILABLE");
  });

  it("can start after a refused attempt, once the variables are set", async () => {
    // A refusal must not leave a half-seeded database that counts as existing.
    const files = tempFiles();
    await expect(start(files, {})).rejects.toThrow("APP_ADMIN_EMAIL");

    const { app } = await start(files, ADMIN);

    expect(await login(app, ADMIN.APP_ADMIN_EMAIL, ADMIN.APP_ADMIN_PASSWORD)).toBeDefined();
  });
});
