/**
 * Shared fixtures for the HTTP route tests in ./routes/*.test.ts. Not itself a
 * test file.
 */
import type { Express } from "express";

import { DEFAULT_DOWNTIME_TYPES } from "../index.js";
import type {
  CampaignView,
  CharacterCommitment,
  CharacterDetail,
  LocationSummary,
  MembershipRole,
  RegionSummary,
  UserId,
} from "../index.js";
import { hashPassword } from "../auth/password.js";
import type { CampaignClock } from "../domain/campaign-clock.js";
import { InMemoryEmailGateway } from "../email/in-memory-email-gateway.js";
import { InMemoryKnowledgeBaseGateway } from "../kb/in-memory-knowledge-base-gateway.js";
import type { SeedLocation } from "../kb/stand-in-seed.js";
import { InMemoryCampaignStore } from "../store/in-memory-campaign-store.js";
import { InMemoryCharacterCommitmentStore } from "../store/in-memory-character-commitment-store.js";
import { createServer } from "./create-server.js";
import { InMemorySessionStore } from "./in-memory-session-store.js";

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
    types: [...DEFAULT_DOWNTIME_TYPES],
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
    currentLocation:
      lifecycleStatus === "DRAFT" ? undefined : { disclosed: true, entity: marinsHold },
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

/** A member created by `routeTest`, ready to send authenticated requests. */
export interface TestMember {
  userId: UserId;
  authHeader: string;
}

/**
 * The members a call asked for, keyed by the names it chose.
 *
 * Generic over those names so `members.gm` is a member rather than a possibly
 * absent one - `noUncheckedIndexedAccess` would otherwise push every caller
 * into a non-null assertion.
 */
export type TestMembers<M> = { [K in keyof M]: TestMember };

/** Roles the default call creates when `members` is left out. */
export type DefaultMembers = { player: MembershipRole };

export interface RouteTestOptions<M extends Record<string, MembershipRole>> {
  /**
   * Members to create, name to role. Each gets `<name>@example.com`. The first
   * is the one `member` and `authHeader` refer to. Defaults to one `player`.
   */
  members?: M;
  /**
   * What the knowledge base holds. A function, because characters are owned by
   * members, and members do not exist until they have been created.
   */
  kb?: (members: TestMembers<M>) => {
    characters?: CharacterDetail[];
    locations?: SeedLocation[];
    regions?: RegionSummary[];
  };
  /** What the commitment store holds, given the same members. */
  commitments?: (members: TestMembers<M>) => CharacterCommitment[];
  /**
   * A store built by the caller, for a test that seeds it and then asserts
   * against it directly. Wins over `commitments`.
   */
  commitmentStore?: InMemoryCharacterCommitmentStore;
  /** Defaults to `testClock`, which is before every date these tests use. */
  clock?: CampaignClock;
}

export interface RouteTest<M extends Record<string, MembershipRole>> {
  app: Express;
  kb: InMemoryKnowledgeBaseGateway;
  campaignStore: InMemoryCampaignStore;
  sessionStore: InMemorySessionStore;
  commitmentStore: InMemoryCharacterCommitmentStore;
  emailGateway: InMemoryEmailGateway;
  members: TestMembers<M>;
  /** The first member, which most tests sign in as. */
  member: TestMember;
  /** That member's `Authorization` header, the commonest thing a test needs. */
  authHeader: string;
}

/**
 * A server and a signed-in member in one call.
 *
 * Every route test used to build these by hand - campaign store, session store,
 * `loginAs`, KB, email gateway, commitment store and clock - which is fifteen
 * lines of arrangement before the two that matter.
 *
 * Members are created before the KB and the commitment store, so both are given
 * as functions that receive them. A character cannot be owned by a member who
 * does not exist yet.
 */
export async function routeTest<
  M extends Record<string, MembershipRole> = DefaultMembers,
>(options: RouteTestOptions<M> = {}): Promise<RouteTest<M>> {
  const campaignStore = new InMemoryCampaignStore({ campaign });
  const sessionStore = new InMemorySessionStore();
  const emailGateway = new InMemoryEmailGateway();

  const requested: Record<string, MembershipRole> = options.members ?? { player: "PLAYER" };
  const roles = Object.entries(requested);
  const built: Record<string, TestMember> = {};
  for (const [name, role] of roles) {
    built[name] = await loginAs(campaignStore, sessionStore, `${name}@example.com`, role);
  }
  const members = built as TestMembers<M>;

  const kb = new InMemoryKnowledgeBaseGateway({ campaign, ...options.kb?.(members) });
  const commitmentStore =
    options.commitmentStore ??
    new InMemoryCharacterCommitmentStore({ commitments: options.commitments?.(members) });
  const app = createServer({
    kb,
    campaignStore,
    emailGateway,
    sessionStore,
    commitmentStore,
    clock: options.clock ?? testClock,
  });

  const first = roles[0];
  const member = first
    ? (built[first[0]] as TestMember)
    : { userId: "" as UserId, authHeader: "" };
  return {
    app,
    kb,
    campaignStore,
    sessionStore,
    commitmentStore,
    emailGateway,
    members,
    member,
    authHeader: member.authHeader,
  };
}
