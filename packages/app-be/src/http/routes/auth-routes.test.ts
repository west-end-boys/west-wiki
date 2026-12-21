import { describe, expect, it } from "vitest";
import request from "supertest";

import { hashPassword } from "../../auth/password.js";
import { InMemoryEmailGateway } from "../../email/in-memory-email-gateway.js";
import { InMemoryKnowledgeBaseGateway } from "../../kb/in-memory-knowledge-base-gateway.js";
import { InMemoryCampaignStore } from "../../store/in-memory-campaign-store.js";
import { InMemoryCharacterCommitmentStore } from "../../store/in-memory-character-commitment-store.js";
import { createServer } from "../create-server.js";
import { InMemorySessionStore } from "../in-memory-session-store.js";
import { campaign, loginAs, marinsHold, testClock } from "../test-support.js";

describe("sessions and accounts", () => {
  it("rejects requests with no session", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      startingLocations: [marinsHold],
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
      startingLocations: [marinsHold],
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
    const passwordHash = await hashPassword("hunter2");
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
      startingLocations: [marinsHold],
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
      .send({ email: "gm@example.com", password: "hunter2" });

    expect(loginResponse.status).toBe(200);

    const campaignResponse = await request(app)
      .get("/campaign")
      .set("Authorization", `Bearer ${loginResponse.body.sessionId}`);

    expect(campaignResponse.status).toBe(200);
    expect(campaignResponse.body).toMatchObject({ id: campaign.id });
  });

  it("creates an account when called by an Administrator", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const { authHeader } = await loginAs(
      campaignStore,
      sessionStore,
      "admin@example.com",
      "ADMINISTRATOR",
    );
    const kb = new InMemoryKnowledgeBaseGateway({ campaign });
    const app = createServer({
      kb,
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore,
      commitmentStore: new InMemoryCharacterCommitmentStore(),
      clock: testClock,
    });

    const response = await request(app)
      .post("/accounts")
      .set("Authorization", authHeader)
      .send({ email: "new-player@example.com", password: "hunter2", role: "PLAYER" });

    expect(response.status).toBe(201);
    expect(response.body.user.email).toBe("new-player@example.com");
    expect(response.body.membership.role).toBe("PLAYER");
  });

  it("rejects account creation by a GM via the shared role guard", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const { authHeader } = await loginAs(
      campaignStore,
      sessionStore,
      "gm@example.com",
      "GM",
    );
    const kb = new InMemoryKnowledgeBaseGateway({ campaign });
    const app = createServer({
      kb,
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore,
      commitmentStore: new InMemoryCharacterCommitmentStore(),
      clock: testClock,
    });

    const response = await request(app)
      .post("/accounts")
      .set("Authorization", authHeader)
      .send({
        email: "new-player@example.com",
        password: "hunter2",
        role: "PLAYER",
      });

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("FORBIDDEN");
  });

  it("rejects account creation by a non-Administrator over HTTP", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const { authHeader } = await loginAs(
      campaignStore,
      sessionStore,
      "player@example.com",
      "PLAYER",
    );
    const kb = new InMemoryKnowledgeBaseGateway({ campaign });
    const app = createServer({
      kb,
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore,
      commitmentStore: new InMemoryCharacterCommitmentStore(),
      clock: testClock,
    });

    const response = await request(app)
      .post("/accounts")
      .set("Authorization", authHeader)
      .send({ email: "new-player@example.com", password: "hunter2", role: "PLAYER" });

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("FORBIDDEN");
  });
});
