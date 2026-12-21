import { describe, expect, it } from "vitest";
import request from "supertest";

import type {
  CampaignView,
  CharacterDetail,
  LocationSummary,
  MembershipRole,
  UserId,
} from "../index.js";
import { hashPassword } from "../auth/password.js";
import { InMemoryEmailGateway } from "../email/in-memory-email-gateway.js";
import { InMemoryKnowledgeBaseGateway } from "../kb/in-memory-knowledge-base-gateway.js";
import { InMemoryCampaignStore } from "../store/in-memory-campaign-store.js";
import { InMemoryCharacterCommitmentStore } from "../store/in-memory-character-commitment-store.js";
import { createServer } from "./create-server.js";
import { InMemorySessionStore } from "./in-memory-session-store.js";

const campaign: CampaignView = {
  id: "western-reaches",
  name: "Western Reaches",
  gameSystem: "shadowdark",
  timezone: "America/Chicago",
  characterRules: {
    maxRosterSize: 3,
    activationPolicy: "AUTOMATIC",
  },
  downtimeRules: {
    maxActivitiesBetweenExpeditions: 1,
  },
};

/**
 * "Today" for every server built in these tests: before every date they use,
 * so scheduled commitments are still in the future.
 */
const TEST_TODAY = "2026-09-01";
const testClock = { today: () => TEST_TODAY };

const marinsHold: LocationSummary = {
  id: "marins-hold",
  name: "Marin's Hold",
  allowsCharacterActivation: true,
};

const validShadowdarkGameData = {
  level: 1,
  xp: 0,
  ancestry: "dwarf",
  class: "fighter",
  stats: {
    strength: 14,
    dexterity: 10,
    constitution: 13,
    intelligence: 9,
    wisdom: 11,
    charisma: 8,
  },
  hp: 8,
  background: "soldier",
  alignment: "lawful",
  talents: ["weapon mastery"],
  title: "squire",
  gear: ["longsword", "shield"],
};

function character(
  id: string,
  ownerUserId: UserId,
  lifecycleStatus: CharacterDetail["lifecycleStatus"],
): CharacterDetail {
  return {
    id,
    version: 1,
    campaignId: campaign.id,
    ownerUserId,
    name: id,
    gameSystem: "shadowdark",
    gameData: validShadowdarkGameData,
    lifecycleStatus,
    currentLocation: lifecycleStatus === "DRAFT" ? undefined : marinsHold,
    countsAgainstRosterLimit:
      lifecycleStatus === "ACTIVE" || lifecycleStatus === "MISSING",
    createdAt: "2026-08-24T00:00:00Z",
  };
}

async function loginAs(
  campaignStore: InMemoryCampaignStore,
  sessionStore: InMemorySessionStore,
  email: string,
  role: MembershipRole,
): Promise<{ userId: UserId; authHeader: string }> {
  const passwordHash = await hashPassword("test-password");
  const user = await campaignStore.createUser({ email, passwordHash });
  await campaignStore.createMembership({
    userId: user.id,
    campaignId: campaign.id,
    role,
  });
  const sessionId = await sessionStore.createSession(user.id);
  return { userId: user.id, authHeader: `Bearer ${sessionId}` };
}

describe("createServer", () => {
  it("returns the campaign projection for an authenticated caller", async () => {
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

    const response = await request(app)
      .get("/campaign")
      .set("Authorization", authHeader);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: campaign.id });
  });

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

  it("lists viewer-safe location projections", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const { authHeader } = await loginAs(
      campaignStore,
      sessionStore,
      "player@example.com",
      "PLAYER",
    );
    const hauntedMire: LocationSummary = {
      id: "haunted-mire",
      name: "Haunted Mire",
      allowsCharacterActivation: false,
    };
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      locations: [marinsHold, hauntedMire],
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
      .get("/locations")
      .set("Authorization", authHeader);

    expect(response.status).toBe(200);
    expect(response.body).toEqual([marinsHold, hauntedMire]);
  });

  it("filters locations to valid starting locations when requested", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const { authHeader } = await loginAs(
      campaignStore,
      sessionStore,
      "player@example.com",
      "PLAYER",
    );
    const hauntedMire: LocationSummary = {
      id: "haunted-mire",
      name: "Haunted Mire",
      allowsCharacterActivation: false,
    };
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      locations: [marinsHold, hauntedMire],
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
      .get("/locations?startingLocation=true")
      .set("Authorization", authHeader);

    expect(response.status).toBe(200);
    expect(response.body).toEqual([marinsHold]);
  });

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

  it("returns derived character availability over HTTP", async () => {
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
    const commitmentStore = new InMemoryCharacterCommitmentStore({
      commitments: [
        {
          id: "commitment-1",
          characterId: "tordek",
          type: "CRAFTING",
          startDate: "2026-09-15",
          endDate: "2026-09-21",
          status: "SCHEDULED",
        },
      ],
    });
    const app = createServer({
      kb,
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore,
      commitmentStore,
      clock: testClock,
    });

    const blocked = await request(app)
      .get("/characters/tordek/availability?date=2026-09-21")
      .set("Authorization", authHeader);
    const free = await request(app)
      .get("/characters/tordek/availability?date=2026-09-22")
      .set("Authorization", authHeader);

    expect(blocked.status).toBe(200);
    expect(blocked.body).toEqual({
      characterId: "tordek",
      date: "2026-09-21",
      available: false,
      reasons: [
        { code: "BLOCKING_COMMITMENT", commitmentId: "commitment-1" },
      ],
    });
    expect(free.status).toBe(200);
    expect(free.body.available).toBe(true);
  });

  it("rejects availability requests without a date", async () => {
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
      .get("/characters/tordek/availability")
      .set("Authorization", authHeader);

    expect(response.status).toBe(400);
    expect(response.body.code).toBe("INVALID_REQUEST");
  });

  it("schedules downtime over HTTP and blocks availability", async () => {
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
    const commitmentStore = new InMemoryCharacterCommitmentStore();
    const app = createServer({
      kb,
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore,
      commitmentStore,
      clock: testClock,
    });

    const scheduleResponse = await request(app)
      .post("/characters/tordek/downtime")
      .set("Authorization", authHeader)
      .send({
        type: "CRAFTING",
        startDate: "2026-11-12",
        endDate: "2026-11-18",
      });

    expect(scheduleResponse.status).toBe(201);
    expect(scheduleResponse.body).toMatchObject({
      characterId: "tordek",
      type: "CRAFTING",
      status: "SCHEDULED",
    });

    const availabilityResponse = await request(app)
      .get("/characters/tordek/availability?date=2026-11-12")
      .set("Authorization", authHeader);

    expect(availabilityResponse.status).toBe(200);
    expect(availabilityResponse.body.available).toBe(false);
    expect(availabilityResponse.body.reasons[0]).toMatchObject({
      code: "BLOCKING_COMMITMENT",
      commitmentId: scheduleResponse.body.id,
    });
  });

  it("schedules travel as downtime with a destination", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const { userId, authHeader } = await loginAs(
      campaignStore,
      sessionStore,
      "player@example.com",
      "PLAYER",
    );
    const wardenwood: LocationSummary = {
      id: "wardenwood",
      name: "Wardenwood",
      allowsCharacterActivation: false,
    };
    const kb = new InMemoryKnowledgeBaseGateway({
      campaign,
      characters: [character("tordek", userId, "ACTIVE")],
      locations: [marinsHold, wardenwood],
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
      .post("/characters/tordek/downtime")
      .set("Authorization", authHeader)
      .send({
        type: "TRAVEL",
        startDate: "2026-11-12",
        endDate: "2026-11-14",
        activityData: { destinationLocationId: wardenwood.id },
      });

    expect(response.status).toBe(201);
    expect(response.body.type).toBe("TRAVEL");
    expect(response.body.activityData).toEqual({
      destinationLocationId: wardenwood.id,
    });
  });

  it("cancels scheduled downtime and releases the reserved dates", async () => {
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
    const commitmentStore = new InMemoryCharacterCommitmentStore();
    const app = createServer({
      kb,
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore,
      commitmentStore,
      clock: testClock,
    });

    const scheduled = await request(app)
      .post("/characters/tordek/downtime")
      .set("Authorization", authHeader)
      .send({
        type: "CAROUSING",
        startDate: "2026-11-12",
        endDate: "2026-11-12",
      });

    const cancelled = await request(app)
      .post(
        `/characters/tordek/commitments/${scheduled.body.id}/cancel`,
      )
      .set("Authorization", authHeader);

    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe("CANCELLED");

    const availability = await request(app)
      .get("/characters/tordek/availability?date=2026-11-12")
      .set("Authorization", authHeader);

    expect(availability.status).toBe(200);
    expect(availability.body.available).toBe(true);
  });

  it("refuses to cancel downtime once it has started", async () => {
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
    let today = TEST_TODAY;
    const app = createServer({
      kb,
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore,
      commitmentStore: new InMemoryCharacterCommitmentStore(),
      clock: { today: () => today },
    });
    const scheduled = await request(app)
      .post("/characters/tordek/downtime")
      .set("Authorization", authHeader)
      .send({ type: "CAROUSING", startDate: "2026-11-12", endDate: "2026-11-14" });

    today = "2026-11-13";
    const cancelled = await request(app)
      .post(`/characters/tordek/commitments/${scheduled.body.id}/cancel`)
      .set("Authorization", authHeader);

    expect(cancelled.status).toBe(422);
    expect(cancelled.body.code).toBe("DOMAIN_VALIDATION_FAILED");
  });

  it("refuses downtime beyond the campaign's allowance", async () => {
    // The test campaign allows one activity between expeditions.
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
        characters: [character("tordek", userId, "ACTIVE")],
        locations: [marinsHold],
      }),
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore,
      commitmentStore: new InMemoryCharacterCommitmentStore(),
      clock: testClock,
    });
    const schedule = (date: string) =>
      request(app)
        .post("/characters/tordek/downtime")
        .set("Authorization", authHeader)
        .send({ type: "CAROUSING", startDate: date, endDate: date });

    expect((await schedule("2026-11-12")).status).toBe(201);
    const second = await schedule("2026-11-20");

    expect(second.status).toBe(409);
    expect(second.body.code).toBe("DOWNTIME_LIMIT_REACHED");
  });

  it("ends active downtime early without refunding the allowance", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const { userId, authHeader } = await loginAs(
      campaignStore,
      sessionStore,
      "player@example.com",
      "PLAYER",
    );
    let today = TEST_TODAY;
    const app = createServer({
      kb: new InMemoryKnowledgeBaseGateway({
        campaign,
        characters: [character("tordek", userId, "ACTIVE")],
        locations: [marinsHold],
      }),
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore,
      commitmentStore: new InMemoryCharacterCommitmentStore(),
      clock: { today: () => today },
    });
    const scheduled = await request(app)
      .post("/characters/tordek/downtime")
      .set("Authorization", authHeader)
      .send({ type: "CAROUSING", startDate: "2026-11-12", endDate: "2026-11-16" });

    today = "2026-11-13";
    const ended = await request(app)
      .post(`/characters/tordek/commitments/${scheduled.body.id}/end-early`)
      .set("Authorization", authHeader);
    const nextDay = await request(app)
      .get("/characters/tordek/availability?date=2026-11-14")
      .set("Authorization", authHeader);
    const another = await request(app)
      .post("/characters/tordek/downtime")
      .set("Authorization", authHeader)
      .send({ type: "CRAFTING", startDate: "2026-11-20", endDate: "2026-11-21" });

    expect(ended.status).toBe(200);
    expect(ended.body).toMatchObject({ status: "ENDED_EARLY", effectiveEndDate: "2026-11-13" });
    expect(nextDay.body.available).toBe(true);
    expect(another.body.code).toBe("DOWNTIME_LIMIT_REACHED");
  });

  it("rejects EXPEDITION through the downtime endpoint", async () => {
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
      .post("/characters/tordek/downtime")
      .set("Authorization", authHeader)
      .send({
        type: "EXPEDITION",
        startDate: "2026-11-12",
        endDate: "2026-11-12",
      });

    expect(response.status).toBe(400);
    expect(response.body.code).toBe("INVALID_REQUEST");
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

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("FORBIDDEN");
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

    const response = await request(app)
      .post("/characters/tordek/retire")
      .set("Authorization", authHeader)
      .send({ locationId: marinsHold.id });

    expect(response.status).toBe(200);
    expect(response.body.character.lifecycleStatus).toBe("RETIRED");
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

describe("GET /characters/:characterId/commitments", () => {
  /**
   * A server whose clock reads `clock.today`, with Tordek owned by a player and
   * one carousing commitment from 2026-11-12 to 2026-11-14.
   */
  async function setUp(viewerRole: MembershipRole = "PLAYER") {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const owner = await loginAs(campaignStore, sessionStore, "owner@example.com", "PLAYER");
    const viewer =
      viewerRole === "PLAYER"
        ? owner
        : await loginAs(campaignStore, sessionStore, "viewer@example.com", viewerRole);
    const clock = { today: TEST_TODAY };
    const app = createServer({
      kb: new InMemoryKnowledgeBaseGateway({
        campaign,
        characters: [character("tordek", owner.userId, "ACTIVE")],
        locations: [marinsHold],
      }),
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore,
      commitmentStore: new InMemoryCharacterCommitmentStore({
        commitments: [
          {
            id: "carousing-1",
            characterId: "tordek",
            type: "CAROUSING",
            startDate: "2026-11-12",
            endDate: "2026-11-14",
            status: "SCHEDULED",
          },
        ],
      }),
      clock: { today: () => clock.today },
    });
    const statusOn = async (today: string) => {
      clock.today = today;
      const response = await request(app)
        .get("/characters/tordek/commitments")
        .set("Authorization", viewer.authHeader);
      return response.body[0]?.status;
    };
    return { app, viewer, clock, statusOn };
  }

  it("derives each commitment's status for today in the campaign", async () => {
    const { statusOn } = await setUp();

    expect(await statusOn("2026-11-11")).toBe("SCHEDULED");
    expect(await statusOn("2026-11-12")).toBe("ACTIVE");
    expect(await statusOn("2026-11-14")).toBe("ACTIVE");
    expect(await statusOn("2026-11-15")).toBe("COMPLETED");
  });

  it("derives status for another date when one is given", async () => {
    const { app, viewer } = await setUp();

    const response = await request(app)
      .get("/characters/tordek/commitments?date=2026-11-13")
      .set("Authorization", viewer.authHeader);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject([{ id: "carousing-1", status: "ACTIVE" }]);
  });

  it("refuses another player", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const owner = await loginAs(campaignStore, sessionStore, "owner@example.com", "PLAYER");
    const other = await loginAs(campaignStore, sessionStore, "other@example.com", "PLAYER");
    const app = createServer({
      kb: new InMemoryKnowledgeBaseGateway({
        campaign,
        characters: [character("tordek", owner.userId, "ACTIVE")],
      }),
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore,
      commitmentStore: new InMemoryCharacterCommitmentStore(),
      clock: testClock,
    });

    const response = await request(app)
      .get("/characters/tordek/commitments")
      .set("Authorization", other.authHeader);

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("FORBIDDEN");
  });

  it("lets a GM read another player's character's commitments", async () => {
    const { statusOn } = await setUp("GM");

    expect(await statusOn("2026-11-12")).toBe("ACTIVE");
  });

  it("returns 404 for an unknown character", async () => {
    const { app, viewer } = await setUp();

    const response = await request(app)
      .get("/characters/nobody/commitments")
      .set("Authorization", viewer.authHeader);

    // The code, not only the status: Express answers 404 for a missing route too.
    expect(response.status).toBe(404);
    expect(response.body.code).toBe("NOT_FOUND");
  });

  it("rejects a malformed date", async () => {
    const { app, viewer } = await setUp();

    const response = await request(app)
      .get("/characters/tordek/commitments?date=13-11-2026")
      .set("Authorization", viewer.authHeader);

    expect(response.status).toBe(400);
    expect(response.body.code).toBe("INVALID_REQUEST");
  });
});
