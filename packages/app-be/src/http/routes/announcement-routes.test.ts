import { describe, expect, it } from "vitest";
import request from "supertest";

import { InMemoryEmailGateway } from "../../email/in-memory-email-gateway.js";
import { InMemoryKnowledgeBaseGateway } from "../../kb/in-memory-knowledge-base-gateway.js";
import { InMemoryCampaignStore } from "../../store/in-memory-campaign-store.js";
import { InMemoryCharacterCommitmentStore } from "../../store/in-memory-character-commitment-store.js";
import { createServer } from "../create-server.js";
import { InMemorySessionStore } from "../in-memory-session-store.js";
import { campaign, loginAs, testClock } from "../test-support.js";

const ANNOUNCEMENT = { subject: "Session on Friday", body: "The ford is flooded.", audience: "ALL" };

describe("POST /announcements", () => {
  /** A server with a GM and a player; requests are sent as `sender`. */
  async function serverAs(sender: "GM" | "PLAYER") {
    const campaignStore = new InMemoryCampaignStore({ campaign });
    const sessionStore = new InMemorySessionStore();
    const gm = await loginAs(campaignStore, sessionStore, "gm@example.com", "GM");
    const player = await loginAs(campaignStore, sessionStore, "player@example.com", "PLAYER");
    const emailGateway = new InMemoryEmailGateway();
    const app = createServer({
      kb: new InMemoryKnowledgeBaseGateway({ campaign }),
      campaignStore,
      emailGateway,
      sessionStore,
      commitmentStore: new InMemoryCharacterCommitmentStore(),
      clock: testClock,
    });
    const authHeader = sender === "GM" ? gm.authHeader : player.authHeader;
    const announce = (body: object) =>
      request(app).post("/announcements").set("Authorization", authHeader).send(body);
    return { announce, emailGateway };
  }

  it("emails every member when a GM announces", async () => {
    const { announce, emailGateway } = await serverAs("GM");

    const response = await announce(ANNOUNCEMENT);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ sent: 2, failed: [] });
    expect(emailGateway.sentMessages.map((m) => m.to).sort()).toEqual([
      "gm@example.com",
      "player@example.com",
    ]);
  });

  it("refuses a player, and sends nothing", async () => {
    const { announce, emailGateway } = await serverAs("PLAYER");

    const response = await announce(ANNOUNCEMENT);

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("FORBIDDEN");
    expect(emailGateway.sentMessages).toEqual([]);
  });

  it("refuses an invalid announcement with 422, and sends nothing", async () => {
    const { announce, emailGateway } = await serverAs("GM");

    const response = await announce({ ...ANNOUNCEMENT, subject: "" });

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ code: "DOMAIN_VALIDATION_FAILED", details: { field: "subject" } });
    expect(emailGateway.sentMessages).toEqual([]);
  });
});
