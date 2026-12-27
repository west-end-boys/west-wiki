/**
 * Shared fixtures for the HTTP route tests in ./routes/*.test.ts. Not itself a
 * test file.
 */
import type {
  CampaignView,
  CharacterDetail,
  LocationSummary,
  MembershipRole,
  UserId,
} from "../index.js";
import { hashPassword } from "../auth/password.js";
import type { InMemoryCampaignStore } from "../store/in-memory-campaign-store.js";
import type { InMemorySessionStore } from "./in-memory-session-store.js";

export const campaign: CampaignView = {
  id: "western-reaches",
  name: "Western Reaches",
  gameSystem: "shadowdark",
  timezone: "America/Chicago",
  characterRules: {
    maxRosterSize: 3,
    activationPolicy: "AUTOMATIC",
    startingLocationIds: ["marins-hold"],
  },
  downtimeRules: {
    maxActivitiesBetweenExpeditions: 1,
  },
  travelRules: { durationDays: 14 },
};

/**
 * "Today" for every server built in these tests: before every date they use,
 * so scheduled commitments are still in the future.
 */
export const TEST_TODAY = "2026-09-01";
export const testClock = { today: () => TEST_TODAY };

export const marinsHold: LocationSummary = {
  id: "marins-hold",
  name: "Marin's Hold",
  kind: "settlement",
  scale: "village",
  regionId: "gloaming",
};

export const validShadowdarkGameData = {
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

export function character(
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

/** Create a campaign member with `role` and a session; returns its auth header. */
export async function loginAs(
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
