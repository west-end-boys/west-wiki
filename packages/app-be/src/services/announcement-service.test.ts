import { describe, expect, it } from "vitest";

import { DEFAULT_DOWNTIME_TYPES } from "../index.js";
import type { CampaignView, MembershipRole, UserId } from "../index.js";
import type { EmailGateway, EmailMessage } from "../email/email-gateway.js";
import { InMemoryEmailGateway } from "../email/in-memory-email-gateway.js";
import type { ActorContext } from "../kb/knowledge-base-gateway.js";
import { InMemoryCampaignStore } from "../store/in-memory-campaign-store.js";
import { AnnouncementService, MAX_BODY_LENGTH, MAX_SUBJECT_LENGTH } from "./announcement-service.js";

const campaign: CampaignView = {
  id: "western-reaches",
  name: "Western Reaches",
  gameSystem: "shadowdark",
  timezone: "America/Chicago",
  characterRules: { maxRosterSize: 3, activationPolicy: "AUTOMATIC", startingLocationIds: ["marins-hold"] },
  downtimeRules: {
    maxActivitiesBetweenExpeditions: 1,
    types: [...DEFAULT_DOWNTIME_TYPES],
  },
  travelRules: { durationDays: 14 },
};

const ANNOUNCEMENT = { subject: "Session on Friday", body: "The ford is flooded.", audience: "ALL" };

/** An email gateway that refuses to deliver to one address. */
class FailingFor implements EmailGateway {
  readonly sent: EmailMessage[] = [];
  constructor(private readonly badAddress: string) {}
  async send(message: EmailMessage): Promise<void> {
    if (message.to === this.badAddress) throw new Error("mailbox unavailable");
    this.sent.push(message);
  }
}

/** A campaign with a GM, two players, and one suspended player. */
async function campaignWithMembers() {
  const store = new InMemoryCampaignStore({ campaign });
  const join = async (email: string, role: MembershipRole): Promise<UserId> => {
    const user = await store.createUser({ email, passwordHash: "x" });
    await store.createMembership({ userId: user.id, campaignId: campaign.id, role });
    return user.id;
  };
  const gmId = await join("gm@example.com", "GM");
  await join("ann@example.com", "PLAYER");
  await join("bo@example.com", "PLAYER");
  const suspendedId = await join("cy@example.com", "PLAYER");
  await store.setMembershipStatus(suspendedId, campaign.id, "SUSPENDED");
  const gm: ActorContext = { userId: gmId, viewerRole: "GM" };
  return { store, gm };
}

describe("AnnouncementService.announce", () => {
  it("emails every active member, the sender included", async () => {
    const { store, gm } = await campaignWithMembers();
    const email = new InMemoryEmailGateway();

    const result = await new AnnouncementService(store, email).announce(ANNOUNCEMENT, gm);

    expect(email.sentMessages.map((m) => m.to).sort()).toEqual([
      "ann@example.com",
      "bo@example.com",
      "gm@example.com",
    ]);
    expect(email.sentMessages[0]).toMatchObject({ subject: "Session on Friday", body: "The ford is flooded." });
    expect(result).toEqual({ sent: 3, failed: [] });
  });

  it("keeps sending when one address fails, and reports it", async () => {
    const { store, gm } = await campaignWithMembers();
    const email = new FailingFor("ann@example.com");

    const result = await new AnnouncementService(store, email).announce(ANNOUNCEMENT, gm);

    expect(email.sent.map((m) => m.to).sort()).toEqual(["bo@example.com", "gm@example.com"]);
    expect(result).toEqual({ sent: 2, failed: ["ann@example.com"] });
  });

  it("refuses anyone below GM, and sends nothing", async () => {
    const { store } = await campaignWithMembers();
    const email = new InMemoryEmailGateway();
    const player: ActorContext = { userId: "someone", viewerRole: "PLAYER" };

    await expect(new AnnouncementService(store, email).announce(ANNOUNCEMENT, player)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(email.sentMessages).toEqual([]);
  });

  it.each([
    ["an empty subject", { ...ANNOUNCEMENT, subject: " " }],
    ["an empty body", { ...ANNOUNCEMENT, body: "" }],
    ["a subject over the limit", { ...ANNOUNCEMENT, subject: "x".repeat(MAX_SUBJECT_LENGTH + 1) }],
    ["a body over the limit", { ...ANNOUNCEMENT, body: "x".repeat(MAX_BODY_LENGTH + 1) }],
    ["an audience it does not know", { ...ANNOUNCEMENT, audience: "PLAYERS_IN_REME" }],
    ["a field it does not know", { ...ANNOUNCEMENT, cc: "boss@example.com" }],
  ])("refuses %s, and sends nothing", async (_case, request) => {
    const { store, gm } = await campaignWithMembers();
    const email = new InMemoryEmailGateway();

    await expect(new AnnouncementService(store, email).announce(request, gm)).rejects.toMatchObject({
      code: "DOMAIN_VALIDATION_FAILED",
    });
    expect(email.sentMessages).toEqual([]);
  });
});
