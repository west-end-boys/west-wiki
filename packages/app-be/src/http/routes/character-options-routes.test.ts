import { describe, expect, it } from "vitest";
import request from "supertest";

import { InMemoryEmailGateway } from "../../email/in-memory-email-gateway.js";
import { InMemoryKnowledgeBaseGateway } from "../../kb/in-memory-knowledge-base-gateway.js";
import { InMemoryCampaignStore } from "../../store/in-memory-campaign-store.js";
import { InMemoryCharacterCommitmentStore } from "../../store/in-memory-character-commitment-store.js";
import { createServer } from "../create-server.js";
import { InMemorySessionStore } from "../in-memory-session-store.js";
import { campaign, loginAs, testClock } from "../test-support.js";

function setUp() {
  const campaignStore = new InMemoryCampaignStore({ campaign });
  const sessionStore = new InMemorySessionStore();
  const app = createServer({
    kb: new InMemoryKnowledgeBaseGateway({ campaign }),
    campaignStore,
    emailGateway: new InMemoryEmailGateway(),
    sessionStore,
    commitmentStore: new InMemoryCharacterCommitmentStore(),
    clock: testClock,
  });
  return { app, campaignStore, sessionStore };
}

describe("GET /character-options", () => {
  it("serves the options to an anonymous viewer", async () => {
    // Rulebook vocabulary with nothing private in it and nothing specific to a
    // campaign or a character, so it sits before the auth middleware alongside
    // GET /items (#120). A sheet needs it to render its dropdowns.
    const { app } = setUp();

    const response = await request(app).get("/character-options");

    expect(response.status).toBe(200);
    expect(response.body.gameSystem).toBe("shadowdark");
  });

  it("offers the three alignments a sheet puts in its dropdown", async () => {
    const { app } = setUp();

    const response = await request(app).get("/character-options");

    expect(response.body.alignments.map((option: { name: string }) => option.name)).toEqual([
      "Lawful",
      "Neutral",
      "Chaotic",
    ]);
  });

  it("offers the base rulebook's ancestries and classes", async () => {
    const { app } = setUp();

    const response = await request(app).get("/character-options");
    const names = (list: Array<{ name: string }>) => list.map((option) => option.name);

    expect(names(response.body.ancestries)).toEqual([
      "Dwarf",
      "Elf",
      "Goblin",
      "Half-Orc",
      "Halfling",
      "Human",
    ]);
    expect(names(response.body.classes)).toEqual(["Fighter", "Priest", "Thief", "Wizard"]);
  });

  it("offers no regional class to anyone", async () => {
    // The Player's Guide classes are conditional on region and on what the
    // campaign has unlocked. Serving them from a definition set with no
    // availability layer would offer every player a Sea Wolf, which is what
    // app ADR 006 forbids. They arrive with the eligibility service (#61).
    const { app } = setUp();

    const response = await request(app).get("/character-options");
    const names = response.body.classes.map((option: { name: string }) => option.name);

    expect(names).not.toContain("Warlock");
    expect(names).not.toContain("Witch");
    expect(names).not.toContain("Knight of St. Ydris");
    expect(names).not.toContain("Pit Fighter");
    expect(names).not.toContain("Sea Wolf");
  });

  it("serves the same options to a member", async () => {
    const { app, campaignStore, sessionStore } = setUp();
    const { authHeader } = await loginAs(
      campaignStore,
      sessionStore,
      "player@example.com",
      "PLAYER",
    );

    const anonymous = await request(app).get("/character-options");
    const member = await request(app)
      .get("/character-options")
      .set("Authorization", authHeader);

    expect(member.status).toBe(200);
    expect(member.body).toEqual(anonymous.body);
  });

  it("serves the options of the campaign's game system", async () => {
    const { app } = setUp();

    const response = await request(app).get("/character-options");

    expect(response.body.gameSystem).toBe(campaign.gameSystem);
  });

  it("does not accept writes", async () => {
    const { app } = setUp();

    const response = await request(app)
      .post("/character-options")
      .send({ alignments: [{ id: "lawful-good", name: "Lawful Good" }] });

    expect(response.status).toBeGreaterThanOrEqual(400);
  });
});
