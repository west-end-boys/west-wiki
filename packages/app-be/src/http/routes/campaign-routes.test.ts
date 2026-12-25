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
