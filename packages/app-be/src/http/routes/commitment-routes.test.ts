import { describe, expect, it } from "vitest";
import request from "supertest";

import type { MembershipRole, LocationSummary } from "../../index.js";
import { InMemoryEmailGateway } from "../../email/in-memory-email-gateway.js";
import { InMemoryKnowledgeBaseGateway } from "../../kb/in-memory-knowledge-base-gateway.js";
import { InMemoryCampaignStore } from "../../store/in-memory-campaign-store.js";
import { InMemoryCharacterCommitmentStore } from "../../store/in-memory-character-commitment-store.js";
import { createServer } from "../create-server.js";
import { InMemorySessionStore } from "../in-memory-session-store.js";
import { TEST_TODAY, campaign, character, loginAs, marinsHold, testClock } from "../test-support.js";

describe("commitment, downtime and availability routes", () => {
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

  /** An active character at Marin's Hold, with Wardenwood to travel to. */
  const wardenwood: LocationSummary = {
    id: "wardenwood",
    name: "Wardenwood",
    kind: "settlement",
    scale: "village",
    regionId: "gloaming",
  };

  async function travelSetUp() {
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
    return { app, authHeader };
  }

  it("schedules travel as downtime with a destination", async () => {
    const { app, authHeader } = await travelSetUp();

    const response = await request(app)
      .post("/characters/tordek/downtime")
      .set("Authorization", authHeader)
      .send({
        type: "TRAVEL",
        startDate: "2026-11-12",
        activityData: { destinationLocationId: wardenwood.id },
      });

    expect(response.status).toBe(201);
    expect(response.body.type).toBe("TRAVEL");
    // The campaign's two weeks, counted inclusively from the start date, not
    // anything the request asked for.
    expect(response.body.endDate).toBe("2026-11-25");
    expect(response.body.activityData).toEqual({
      destinationLocationId: wardenwood.id,
    });
  });

  it("moves the character once the journey is over, and only once", async () => {
    // The wiring test. Arrival is applied lazily on read, so a unit-tested
    // service that nothing calls would look perfectly healthy - this asserts
    // the real route does the calling.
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
      locations: [marinsHold, wardenwood],
    });
    const commitmentStore = new InMemoryCharacterCommitmentStore();
    // A journey that finished the day before "today".
    await commitmentStore.createCommitment({
      characterId: "tordek",
      type: "TRAVEL",
      startDate: "2026-01-01",
      endDate: "2026-01-14",
      status: "SCHEDULED",
      activityData: { destinationLocationId: wardenwood.id },
    });
    const app = createServer({
      kb,
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore,
      commitmentStore,
      clock: testClock,
    });

    const first = await request(app)
      .get("/characters/tordek")
      .set("Authorization", authHeader);
    const second = await request(app)
      .get("/characters/tordek")
      .set("Authorization", authHeader);

    expect(first.status).toBe(200);
    expect(first.body.currentLocation.id).toBe(wardenwood.id);
    expect(second.body.currentLocation.id).toBe(wardenwood.id);
    expect(kb.travelWrites).toHaveLength(1);
  });

  it("refuses travel that names its own end date", async () => {
    const { app, authHeader } = await travelSetUp();

    const response = await request(app)
      .post("/characters/tordek/downtime")
      .set("Authorization", authHeader)
      .send({
        type: "TRAVEL",
        startDate: "2026-11-12",
        endDate: "2026-11-14",
        activityData: { destinationLocationId: wardenwood.id },
      });

    expect(response.status).toBe(422);
    expect(response.body.details).toMatchObject({ durationDays: 14 });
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
