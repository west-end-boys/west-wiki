import { describe, expect, it } from "vitest";
import request from "supertest";

import { hashPassword } from "../../auth/password.js";
import { InMemoryEmailGateway } from "../../email/in-memory-email-gateway.js";
import { InMemoryKnowledgeBaseGateway } from "../../kb/in-memory-knowledge-base-gateway.js";
import { InMemoryCampaignStore } from "../../store/in-memory-campaign-store.js";
import { InMemoryCharacterCommitmentStore } from "../../store/in-memory-character-commitment-store.js";
import { createServer } from "../create-server.js";
import { InMemorySessionStore } from "../in-memory-session-store.js";
import { campaign, marinsHold, routeTest, testClock } from "../test-support.js";

describe("sessions and accounts", () => {
  it("rejects requests with no session", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      locations: [marinsHold],
    });
    const app = createServer({
      kb,
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore: new InMemorySessionStore(),
      commitmentStore: new InMemoryCharacterCommitmentStore(),
      clock: testClock,
    });

    const response = await request(app).get("/campaign");

    expect(response.status).toBe(401);
    expect(response.body.code).toBe("UNAUTHENTICATED");
  });

  it("rejects requests with an invalid or expired session", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      locations: [marinsHold],
    });
    const app = createServer({
      kb,
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore: new InMemorySessionStore(),
      commitmentStore: new InMemoryCharacterCommitmentStore(),
      clock: testClock,
    });

    const response = await request(app)
      .get("/campaign")
      .set("Authorization", "Bearer not-a-real-session");

    expect(response.status).toBe(401);
    expect(response.body.code).toBe("UNAUTHENTICATED");
  });

  it("logs in via HTTP and uses the returned session to authenticate a follow-up request", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const passwordHash = await hashPassword("correct-horse-battery");
    const user = await campaignStore.createUser({
      email: "gm@example.com",
      passwordHash,
    });
    await campaignStore.createMembership({
      userId: user.id,
      campaignId: campaign.id,
      role: "GM",
    });
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      locations: [marinsHold],
    });
    const app = createServer({
      kb,
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore,
      commitmentStore: new InMemoryCharacterCommitmentStore(),
      clock: testClock,
    });

    const loginResponse = await request(app)
      .post("/auth/login")
      .send({ email: "gm@example.com", password: "correct-horse-battery" });

    expect(loginResponse.status).toBe(200);

    const campaignResponse = await request(app)
      .get("/campaign")
      .set("Authorization", `Bearer ${loginResponse.body.sessionId}`);

    expect(campaignResponse.status).toBe(200);
    expect(campaignResponse.body).toMatchObject({ id: campaign.id });
  });

  it("creates an account when called by an Administrator", async () => {
    const { app, members } = await routeTest({
      members: { admin: "ADMINISTRATOR" } as const,
    });
    const { authHeader } = members.admin;

    const response = await request(app)
      .post("/accounts")
      .set("Authorization", authHeader)
      .send({ email: "new-player@example.com", password: "correct-horse-battery", role: "PLAYER" });

    expect(response.status).toBe(201);
    expect(response.body.user.email).toBe("new-player@example.com");
    expect(response.body.membership.role).toBe("PLAYER");
  });

  it("rejects account creation by a GM via the shared role guard", async () => {
    const { app, members } = await routeTest({
      members: { gm: "GM" } as const,
    });
    const { authHeader } = members.gm;

    const response = await request(app)
      .post("/accounts")
      .set("Authorization", authHeader)
      .send({
        email: "new-player@example.com",
        password: "correct-horse-battery",
        role: "PLAYER",
      });

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("FORBIDDEN");
  });

  it("rejects account creation by a non-Administrator over HTTP", async () => {
    const { app, members } = await routeTest({
      members: { player: "PLAYER" } as const,
    });
    const { authHeader } = members.player;

    const response = await request(app)
      .post("/accounts")
      .set("Authorization", authHeader)
      .send({ email: "new-player@example.com", password: "correct-horse-battery", role: "PLAYER" });

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("FORBIDDEN");
  });
});

describe("GET /me", () => {
  it("tells a caller who they are and what tier they hold", async () => {
    // The front end cannot gate an Administrator-only page without this (#167).
    const { app, members } = await routeTest({ members: { admin: "ADMINISTRATOR" } as const });

    const response = await request(app).get("/me").set("Authorization", members.admin.authHeader);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ userId: members.admin.userId, role: "ADMINISTRATOR" });
  });

  it("reports a player's own tier, not a flattering one", async () => {
    const { app, members } = await routeTest({ members: { player: "PLAYER" } as const });

    const response = await request(app).get("/me").set("Authorization", members.player.authHeader);

    expect(response.body.role).toBe("PLAYER");
  });

  it("refuses a caller with no session", async () => {
    const { app } = await routeTest();

    const response = await request(app).get("/me");

    expect(response.status).toBe(401);
  });
});

describe("GET /members", () => {
  it("lists every member's email, role and status for an Administrator, Administrators first", async () => {
    const { app, members, campaignStore } = await routeTest({
      members: { player: "PLAYER", admin: "ADMINISTRATOR", gm: "GM" } as const,
    });
    await campaignStore.setMembershipStatus(members.player.userId, campaign.id, "SUSPENDED");

    const response = await request(app).get("/members").set("Authorization", members.admin.authHeader);

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      { userId: members.admin.userId, email: "admin@example.com", role: "ADMINISTRATOR", status: "ACTIVE" },
      { userId: members.gm.userId, email: "gm@example.com", role: "GM", status: "ACTIVE" },
      { userId: members.player.userId, email: "player@example.com", role: "PLAYER", status: "SUSPENDED" },
    ]);
  });

  it("never includes a password hash", async () => {
    const { app, members } = await routeTest({ members: { admin: "ADMINISTRATOR" } as const });

    const response = await request(app).get("/members").set("Authorization", members.admin.authHeader);

    expect(JSON.stringify(response.body)).not.toMatch(/password|hash/i);
  });

  it("refuses a GM and a Player", async () => {
    const { app, members } = await routeTest({ members: { gm: "GM", player: "PLAYER" } as const });

    const asGm = await request(app).get("/members").set("Authorization", members.gm.authHeader);
    const asPlayer = await request(app).get("/members").set("Authorization", members.player.authHeader);

    expect(asGm.status).toBe(403);
    expect(asPlayer.status).toBe(403);
  });
});

describe("POST /accounts input", () => {
  it("refuses a role that is not one of the campaign's tiers", async () => {
    const { app, members } = await routeTest({ members: { admin: "ADMINISTRATOR" } as const });

    const response = await request(app)
      .post("/accounts")
      .set("Authorization", members.admin.authHeader)
      .send({ email: "new-player@example.com", password: "correct-horse-battery", role: "OVERLORD" });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: "INVALID_REQUEST", details: { field: "role" } });
  });

  it("refuses an email address without an @", async () => {
    const { app, members } = await routeTest({ members: { admin: "ADMINISTRATOR" } as const });

    const response = await request(app)
      .post("/accounts")
      .set("Authorization", members.admin.authHeader)
      .send({ email: "not-an-address", password: "correct-horse-battery", role: "PLAYER" });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: "INVALID_REQUEST", details: { field: "email" } });
  });
});
