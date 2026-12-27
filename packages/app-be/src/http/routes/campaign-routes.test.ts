import { describe, expect, it } from "vitest";
import request from "supertest";

import type { LocationSummary } from "../../index.js";
import { InMemoryEmailGateway } from "../../email/in-memory-email-gateway.js";
import { InMemoryKnowledgeBaseGateway } from "../../kb/in-memory-knowledge-base-gateway.js";
import { InMemoryCampaignStore } from "../../store/in-memory-campaign-store.js";
import { InMemoryCharacterCommitmentStore } from "../../store/in-memory-character-commitment-store.js";
import { createServer } from "../create-server.js";
import { InMemorySessionStore } from "../in-memory-session-store.js";
import { campaign, loginAs, marinsHold, testClock } from "../test-support.js";

describe("campaign and locations", () => {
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
      .get("/campaign")
      .set("Authorization", authHeader);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: campaign.id });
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
      kind: "point-of-interest",
      regionId: "gloaming",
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

  it("filters locations to the campaign's starting locations when requested", async () => {
    // The campaign lists only Marin's Hold; the KB's own view of the Haunted
    // Mire plays no part (ADR 005: starting locations are campaign configuration).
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
      kind: "point-of-interest",
      regionId: "gloaming",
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
});

describe("GET /regions", () => {
  it("lists the campaign's regions to a member", async () => {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const { authHeader } = await loginAs(campaignStore, sessionStore, "player@example.com", "PLAYER");
    const regions = [
      { id: "gloaming", name: "The Gloaming" },
      { id: "myre", name: "Myre Swamp" },
    ];
    const app = createServer({
      kb: new InMemoryKnowledgeBaseGateway({ campaign, locations: [marinsHold], regions }),
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore,
      commitmentStore: new InMemoryCharacterCommitmentStore(),
      clock: testClock,
    });

    const response = await request(app).get("/regions").set("Authorization", authHeader);

    expect(response.status).toBe(200);
    expect(response.body).toEqual(regions);
  });
});

describe("POST /campaign/edit", () => {
  async function serverWith(role: "ADMINISTRATOR" | "GM") {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const { authHeader } = await loginAs(campaignStore, sessionStore, "member@example.com", role);
    const app = createServer({
      kb: new InMemoryKnowledgeBaseGateway({ campaign, locations: [marinsHold] }),
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore,
      commitmentStore: new InMemoryCharacterCommitmentStore(),
      clock: testClock,
    });
    const edit = (body: unknown) =>
      request(app).post("/campaign/edit").set("Authorization", authHeader).send(body as object);
    const read = async () =>
      (await request(app).get("/campaign").set("Authorization", authHeader)).body;
    return { edit, read };
  }

  it("lets an Administrator change settings, seen on the next read", async () => {
    const { edit, read } = await serverWith("ADMINISTRATOR");

    const response = await edit({ characterRules: { maxRosterSize: 5 } });

    expect(response.status).toBe(200);
    expect(response.body.characterRules.maxRosterSize).toBe(5);
    expect((await read()).characterRules.maxRosterSize).toBe(5);
  });

  it("refuses a GM and changes nothing", async () => {
    const { edit, read } = await serverWith("GM");

    const response = await edit({ characterRules: { maxRosterSize: 5 } });

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("FORBIDDEN");
    expect(await read()).toEqual(campaign);
  });

  it("refuses an invalid setting with 422 and changes nothing", async () => {
    const { edit, read } = await serverWith("ADMINISTRATOR");

    const response = await edit({ characterRules: { maxRosterSize: 0 } });

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      code: "DOMAIN_VALIDATION_FAILED",
      details: { field: "characterRules.maxRosterSize" },
    });
    expect(await read()).toEqual(campaign);
  });
});
