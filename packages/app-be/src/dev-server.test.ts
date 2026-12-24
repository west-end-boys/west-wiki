import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";

import { buildDevServer, DEV_ADMIN_EMAIL, DEV_ADMIN_PASSWORD, type DevServer } from "./dev-server.js";

/** Before every date the test schedules, so the downtime stays in the future. */
const clock = { today: () => "2026-09-01" };

describe("buildDevServer", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    // Close before deleting: Windows will not remove an open database file.
    for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  });

  function tempFiles() {
    const dir = mkdtempSync(join(tmpdir(), "dev-server-test-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    return { appDbPath: join(dir, "app.db"), kbFilePath: join(dir, "kb-events.json") };
  }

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
      .send({ email: "player@example.com", password: "hunter2", role: "PLAYER" })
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
    await login(second, "player@example.com", "hunter2");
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
});
