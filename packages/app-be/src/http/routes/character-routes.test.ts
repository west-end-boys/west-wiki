import { describe, expect, it } from "vitest";
import request from "supertest";

import { InMemoryEmailGateway } from "../../email/in-memory-email-gateway.js";
import { InMemoryKnowledgeBaseGateway } from "../../kb/in-memory-knowledge-base-gateway.js";
import { InMemoryCampaignStore } from "../../store/in-memory-campaign-store.js";
import { InMemoryCharacterCommitmentStore } from "../../store/in-memory-character-commitment-store.js";
import { createServer } from "../create-server.js";
import { InMemorySessionStore } from "../in-memory-session-store.js";
import { campaign, character, loginAs, marinsHold, testClock, validShadowdarkGameData } from "../test-support.js";

describe("character routes", () => {
  it("lists only the authenticated player's character projections", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const player = await loginAs(
      campaignStore,
      sessionStore,
      "player@example.com",
      "PLAYER",
    );
    const other = await loginAs(
      campaignStore,
      sessionStore,
      "other@example.com",
      "PLAYER",
    );
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [
        character("tordek", player.userId, "DRAFT"),
        character("brenna", player.userId, "ACTIVE"),
        character("osric", other.userId, "ACTIVE"),
      ],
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

    const response = await request(app)
      .get("/characters")
      .set("Authorization", player.authHeader);

    expect(response.status).toBe(200);
    expect(response.body).toHaveLength(2);
    expect(response.body.map((item: { id: string }) => item.id)).toEqual([
      "tordek",
      "brenna",
    ]);
    expect(response.body[0]).not.toHaveProperty("gameData");
    expect(response.body[0]).not.toHaveProperty("ownerUserId");
  });

  it("returns a viewer-safe character projection by id", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const { userId, authHeader } = await loginAs(
      campaignStore,
      sessionStore,
      "player@example.com",
      "PLAYER",
    );
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", userId, "ACTIVE")],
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

    const response = await request(app)
      .get("/characters/tordek")
      .set("Authorization", authHeader);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: "tordek",
      ownerUserId: userId,
      lifecycleStatus: "ACTIVE",
    });
  });

  it("returns 404 for an unknown character id", async () => {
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
      .get("/characters/unknown-character")
      .set("Authorization", authHeader);

    expect(response.status).toBe(404);
    expect(response.body.code).toBe("NOT_FOUND");
  });

  it("activates an eligible draft character over HTTP", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const { userId, authHeader } = await loginAs(
      campaignStore,
      sessionStore,
      "player@example.com",
      "PLAYER",
    );
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", userId, "DRAFT")],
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

    const response = await request(app)
      .post("/characters/tordek/activate")
      .set("Authorization", authHeader)
      .send({ startingLocationId: marinsHold.id });

    expect(response.status).toBe(200);
    expect(response.body.character.lifecycleStatus).toBe("ACTIVE");
  });

  it("maps a roster-limit rejection to 409 over HTTP", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const { userId, authHeader } = await loginAs(
      campaignStore,
      sessionStore,
      "player@example.com",
      "PLAYER",
    );
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [
        character("tordek", userId, "DRAFT"),
        character("brenna", userId, "ACTIVE"),
        character("osric", userId, "ACTIVE"),
        character("kell", userId, "MISSING"),
      ],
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

    const response = await request(app)
      .post("/characters/tordek/activate")
      .set("Authorization", authHeader)
      .send({ startingLocationId: marinsHold.id });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("ROSTER_LIMIT_REACHED");
  });

  it("creates a draft character over HTTP", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const { userId, authHeader } = await loginAs(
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
      .post("/characters")
      .set("Authorization", authHeader)
      .send({ name: "Tordek" });

    expect(response.status).toBe(201);
    expect(response.body.character.lifecycleStatus).toBe("DRAFT");
    expect(response.body.character.ownerUserId).toBe(userId);
  });

  it("edits an owned draft character over HTTP", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const { userId, authHeader } = await loginAs(
      campaignStore,
      sessionStore,
      "player@example.com",
      "PLAYER",
    );
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", userId, "DRAFT")],
    });
    const app = createServer({
      kb,
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore,
      commitmentStore: new InMemoryCharacterCommitmentStore(),
      clock: testClock,
    });

    const response = await request(app)
      .post("/characters/tordek/edit")
      .set("Authorization", authHeader)
      .send({
        expectedVersion: 1,
        name: "Tordek Ironhand",
        gameData: { ancestry: "dwarf" },
      });

    expect(response.status).toBe(200);
    expect(response.body.character.name).toBe("Tordek Ironhand");
    expect(response.body.character.gameData).toEqual({
      ...validShadowdarkGameData,
      ancestry: "dwarf",
    });
    expect(kb.editWrites).toHaveLength(1);
  });

  it("removes a gameData key whose merge-patch value is null", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const { userId, authHeader } = await loginAs(
      campaignStore,
      sessionStore,
      "player@example.com",
      "PLAYER",
    );
    const app = createServer({
      kb: new InMemoryKnowledgeBaseGateway({
        campaign,
        characters: [character("tordek", userId, "DRAFT")],
      }),
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore,
      commitmentStore: new InMemoryCharacterCommitmentStore(),
      clock: testClock,
    });

    const response = await request(app)
      .post("/characters/tordek/edit")
      .set("Authorization", authHeader)
      .send({ expectedVersion: 1, gameData: { title: null } });

    // JSON Merge Patch (RFC 7386): null removes the member; the rest is kept.
    const withoutTitle: Record<string, unknown> = structuredClone(validShadowdarkGameData);
    delete withoutTitle.title;
    expect(response.status).toBe(200);
    expect(response.body.character.gameData).toEqual(withoutTitle);
  });

  it("rejects an edit with a stale expected version and changes nothing", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const { userId, authHeader } = await loginAs(
      campaignStore,
      sessionStore,
      "player@example.com",
      "PLAYER",
    );
    const app = createServer({
      kb: new InMemoryKnowledgeBaseGateway({
        campaign,
        characters: [character("tordek", userId, "DRAFT")],
      }),
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore,
      commitmentStore: new InMemoryCharacterCommitmentStore(),
      clock: testClock,
    });
    const STALE_VERSION = 0;

    const response = await request(app)
      .post("/characters/tordek/edit")
      .set("Authorization", authHeader)
      .send({ expectedVersion: STALE_VERSION, name: "Overwritten", gameData: { hp: 1 } });
    const after = await request(app).get("/characters/tordek").set("Authorization", authHeader);

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("KB_CONFLICT");
    expect(after.body).toMatchObject({
      name: "tordek",
      version: 1,
      gameData: validShadowdarkGameData,
    });
  });

  it("rejects editing another player's character over HTTP", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const { authHeader } = await loginAs(
      campaignStore,
      sessionStore,
      "player@example.com",
      "PLAYER",
    );
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      // ACTIVE, so the caller can discover it and ownership is what refuses.
      // A draft would 404 instead, which is covered below.
      characters: [character("tordek", "someone-else", "ACTIVE")],
    });
    const app = createServer({
      kb,
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore,
      commitmentStore: new InMemoryCharacterCommitmentStore(),
      clock: testClock,
    });

    const response = await request(app)
      .post("/characters/tordek/edit")
      .set("Authorization", authHeader)
      .send({ expectedVersion: 1, name: "Stolen Name" });

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("FORBIDDEN");
    expect(kb.editWrites).toHaveLength(0);
  });

  it("does not reveal another player's draft over HTTP", async () => {
    // 404, not 403: a draft is discoverable only by its owner, so the response
    // must not confirm that it exists. The distinction is worth a test of its
    // own - 403 here would leak exactly what owner-scoping is for.
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const { authHeader } = await loginAs(
      campaignStore,
      sessionStore,
      "player@example.com",
      "PLAYER",
    );
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", "someone-else", "DRAFT")],
    });
    const app = createServer({
      kb,
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore,
      commitmentStore: new InMemoryCharacterCommitmentStore(),
      clock: testClock,
    });

    const response = await request(app)
      .post("/characters/tordek/edit")
      .set("Authorization", authHeader)
      .send({ expectedVersion: 1, name: "Stolen Name" });

    expect(response.status).toBe(404);
    expect(response.body.code).toBe("NOT_FOUND");
    expect(kb.editWrites).toHaveLength(0);
  });

  it("allows a GM to override a character lifecycle over HTTP", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const owner = await loginAs(
      campaignStore,
      sessionStore,
      "owner@example.com",
      "PLAYER",
    );
    const gm = await loginAs(
      campaignStore,
      sessionStore,
      "gm@example.com",
      "GM",
    );
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", owner.userId, "ACTIVE")],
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

    const response = await request(app)
      .post("/characters/tordek/lifecycle-override")
      .set("Authorization", gm.authHeader)
      .send({
        lifecycleStatus: "MISSING",
        reason: "Fate unknown after expedition",
      });

    expect(response.status).toBe(200);
    expect(response.body.character.lifecycleStatus).toBe("MISSING");
    expect(response.body.character.countsAgainstRosterLimit).toBe(true);
    expect(kb.lifecycleOverrideWrites[0]).toMatchObject({
      actorUserId: gm.userId,
      previousStatus: "ACTIVE",
      resultingStatus: "MISSING",
    });
  });

  it("allows an Administrator to override a character lifecycle over HTTP", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const owner = await loginAs(
      campaignStore,
      sessionStore,
      "owner@example.com",
      "PLAYER",
    );
    const admin = await loginAs(
      campaignStore,
      sessionStore,
      "admin@example.com",
      "ADMINISTRATOR",
    );
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", owner.userId, "ACTIVE")],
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

    const response = await request(app)
      .post("/characters/tordek/lifecycle-override")
      .set("Authorization", admin.authHeader)
      .send({ lifecycleStatus: "DEAD" });

    expect(response.status).toBe(200);
    expect(response.body.character.lifecycleStatus).toBe("DEAD");
    expect(response.body.character.countsAgainstRosterLimit).toBe(false);
  });

  it("rejects lifecycle override by a Player before any KB write", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const owner = await loginAs(
      campaignStore,
      sessionStore,
      "owner@example.com",
      "PLAYER",
    );
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", owner.userId, "ACTIVE")],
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

    const response = await request(app)
      .post("/characters/tordek/lifecycle-override")
      .set("Authorization", owner.authHeader)
      .send({ lifecycleStatus: "DEAD" });

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("FORBIDDEN");
    expect(kb.lifecycleOverrideWrites).toHaveLength(0);
  });

  it("retires an eligible character over HTTP", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const { userId, authHeader } = await loginAs(
      campaignStore,
      sessionStore,
      "player@example.com",
      "PLAYER",
    );
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", userId, "ACTIVE")],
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

    const response = await request(app)
      .post("/characters/tordek/retire")
      .set("Authorization", authHeader)
      .send({ locationId: marinsHold.id });

    expect(response.status).toBe(200);
    expect(response.body.character.lifecycleStatus).toBe("RETIRED");
  });
});
