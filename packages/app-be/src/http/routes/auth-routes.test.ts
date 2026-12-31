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

describe("POST /account/password", () => {
  const NEW_PASSWORD = "a-much-better-secret";

  async function change(app: Parameters<typeof request>[0], authHeader: string, body: object) {
    return request(app).post("/account/password").set("Authorization", authHeader).send(body);
  }

  it("replaces the password: the new one signs in and the old one no longer does", async () => {
    const { app, members } = await routeTest({ members: { player: "PLAYER" } as const });

    const response = await change(app, members.player.authHeader, {
      currentPassword: "test-password",
      newPassword: NEW_PASSWORD,
    });

    expect(response.status).toBe(200);
    const withNew = await request(app).post("/auth/login").send({ email: "player@example.com", password: NEW_PASSWORD });
    const withOld = await request(app).post("/auth/login").send({ email: "player@example.com", password: "test-password" });
    expect(withNew.status).toBe(200);
    expect(withOld.status).toBe(401);
  });

  it("ends the user's other sessions and returns a fresh one", async () => {
    const { app, members } = await routeTest({ members: { player: "PLAYER" } as const });
    const elsewhere = await request(app).post("/auth/login").send({ email: "player@example.com", password: "test-password" });

    const response = await change(app, members.player.authHeader, {
      currentPassword: "test-password",
      newPassword: NEW_PASSWORD,
    });

    const fresh = `Bearer ${response.body.sessionId as string}`;
    expect((await request(app).get("/me").set("Authorization", fresh)).status).toBe(200);
    expect((await request(app).get("/me").set("Authorization", members.player.authHeader)).status).toBe(401);
    expect((await request(app).get("/me").set("Authorization", `Bearer ${elsewhere.body.sessionId as string}`)).status).toBe(401);
  });

  it("refuses a wrong current password and changes nothing", async () => {
    const { app, members } = await routeTest({ members: { player: "PLAYER" } as const });

    const response = await change(app, members.player.authHeader, {
      currentPassword: "not-my-password",
      newPassword: NEW_PASSWORD,
    });

    expect(response.status).toBe(401);
    expect(response.body.code).toBe("INVALID_CREDENTIALS");
    const withOld = await request(app).post("/auth/login").send({ email: "player@example.com", password: "test-password" });
    expect(withOld.status).toBe(200);
    expect((await request(app).get("/me").set("Authorization", members.player.authHeader)).status).toBe(200);
  });

  it("refuses a new password shorter than 12 characters", async () => {
    const { app, members } = await routeTest({ members: { player: "PLAYER" } as const });

    const response = await change(app, members.player.authHeader, {
      currentPassword: "test-password",
      newPassword: "short-pass",
    });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: "INVALID_REQUEST",
      details: { field: "newPassword", minLength: 12 },
    });
  });

  it("refuses a caller with no session", async () => {
    const { app } = await routeTest();

    const response = await request(app)
      .post("/account/password")
      .send({ currentPassword: "test-password", newPassword: NEW_PASSWORD });

    expect(response.status).toBe(401);
  });
});

describe("the shared password rule at account creation", () => {
  it("refuses an initial password shorter than 12 characters", async () => {
    const { app, members } = await routeTest({ members: { admin: "ADMINISTRATOR" } as const });

    const response = await request(app)
      .post("/accounts")
      .set("Authorization", members.admin.authHeader)
      .send({ email: "new-player@example.com", password: "elevenchars", role: "PLAYER" });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: "INVALID_REQUEST", details: { field: "password", minLength: 12 } });
  });
});

describe("POST /members/:userId/password", () => {
  const RESET = "a-fresh-start-password";

  async function reset(app: Parameters<typeof request>[0], authHeader: string, userId: string, newPassword = RESET) {
    return request(app)
      .post(`/members/${userId}/password`)
      .set("Authorization", authHeader)
      .send({ newPassword });
  }

  it("lets an Administrator set a member's password, ending the member's sessions", async () => {
    const { app, members } = await routeTest({ members: { admin: "ADMINISTRATOR", player: "PLAYER" } as const });

    const response = await reset(app, members.admin.authHeader, members.player.userId);

    expect(response.status).toBe(204);
    const withNew = await request(app).post("/auth/login").send({ email: "player@example.com", password: RESET });
    const withOld = await request(app).post("/auth/login").send({ email: "player@example.com", password: "test-password" });
    expect(withNew.status).toBe(200);
    expect(withOld.status).toBe(401);
    expect((await request(app).get("/me").set("Authorization", members.player.authHeader)).status).toBe(401);
    expect((await request(app).get("/me").set("Authorization", members.admin.authHeader)).status).toBe(200);
  });

  it("refuses a GM and a Player", async () => {
    const { app, members } = await routeTest({ members: { gm: "GM", player: "PLAYER" } as const });

    const asGm = await reset(app, members.gm.authHeader, members.player.userId);
    const asPlayer = await reset(app, members.player.authHeader, members.gm.userId);

    expect(asGm.status).toBe(403);
    expect(asPlayer.status).toBe(403);
  });

  it("refuses a password shorter than 12 characters", async () => {
    const { app, members } = await routeTest({ members: { admin: "ADMINISTRATOR", player: "PLAYER" } as const });

    const response = await reset(app, members.admin.authHeader, members.player.userId, "short-pass");

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: "INVALID_REQUEST", details: { field: "newPassword", minLength: 12 } });
  });

  it("answers NOT_FOUND for someone who is not a member", async () => {
    const { app, members } = await routeTest({ members: { admin: "ADMINISTRATOR" } as const });

    const response = await reset(app, members.admin.authHeader, "no-such-user");

    expect(response.status).toBe(404);
    expect(response.body.code).toBe("NOT_FOUND");
  });

  it("sends an Administrator to Change password for their own", async () => {
    const { app, members } = await routeTest({ members: { admin: "ADMINISTRATOR" } as const });

    const response = await reset(app, members.admin.authHeader, members.admin.userId);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: "INVALID_REQUEST", details: { field: "userId" } });
  });
});
