/**
 * Behaviour every CampaignStore must have, run against each implementation so
 * the in-memory and persistent stores cannot drift apart
 * (doc/app-be/adr/008-sqlite-for-application-records.md). Not itself a test
 * file: each implementation's test file calls the function below.
 */
import { describe, expect, it } from "vitest";

import { DEFAULT_DOWNTIME_TYPES } from "../index.js";
import type { CampaignId, UserId } from "../index.js";
import type { CampaignStore, CreateCampaignInput } from "./campaign-store.js";

const CAMPAIGN: CreateCampaignInput = {
  name: "Western Reaches",
  gameSystem: "shadowdark",
  timezone: "America/Chicago",
  // Not alphabetical, so a store that loses the order fails.
  characterRules: {
    maxRosterSize: 3,
    activationPolicy: "AUTOMATIC",
    startingLocationIds: ["wardenwood", "marins-hold"],
  },
  downtimeRules: {
    maxActivitiesBetweenExpeditions: 1,
    types: [...DEFAULT_DOWNTIME_TYPES],
  },
  travelRules: { durationDays: 14 },
};

/**
 * Declare the CampaignStore contract tests.
 *
 * @param name - the implementation, for test names
 * @param freshStore - returns a new, empty store for each test
 */
export function describeCampaignStoreContract(
  name: string,
  freshStore: () => CampaignStore | Promise<CampaignStore>,
): void {
  describe(`${name} (CampaignStore contract)`, () => {
    /** A store holding the campaign and one player. */
    async function withPlayer() {
      const store = await freshStore();
      const campaign = await store.createCampaign(CAMPAIGN);
      const user = await store.createUser({
        email: "player@example.com",
        passwordHash: "hashed-password",
      });
      return { store, campaign, user };
    }

    it("has no campaign until one is created", async () => {
      const store = await freshStore();

      expect(await store.getCampaign()).toBeNull();
    });

    it("returns the created campaign with every setting", async () => {
      const store = await freshStore();

      const campaign = await store.createCampaign(CAMPAIGN);

      expect(campaign).toEqual({ id: campaign.id, ...CAMPAIGN });
      expect(await store.getCampaign()).toEqual(campaign);
    });

    it("stores an updated campaign, replacing every setting", async () => {
      const store = await freshStore();
      const campaign = await store.createCampaign(CAMPAIGN);
      const updated = {
        ...campaign,
        name: "The Western Reaches",
        characterRules: {
          maxRosterSize: 5,
          activationPolicy: "GM_APPROVAL" as const,
          startingLocationIds: ["reme", "wardenwood", "alkesh"],
        },
        downtimeRules: {
    maxActivitiesBetweenExpeditions: 2,
    types: [...DEFAULT_DOWNTIME_TYPES],
  },
  travelRules: { durationDays: 14 },
      };

      const returned = await store.updateCampaign(updated);

      expect(returned).toEqual(updated);
      expect(await store.getCampaign()).toEqual(updated);
    });

    it("keeps every downtime type, in the order configured", async () => {
      const store = await freshStore();

      const campaign = await store.createCampaign(CAMPAIGN);

      expect(campaign.downtimeRules.types.map((type) => type.id)).toEqual(
        DEFAULT_DOWNTIME_TYPES.map((type) => type.id),
      );
    });

    it("keeps each type's allowance flag and its fields", async () => {
      const store = await freshStore();
      await store.createCampaign(CAMPAIGN);

      const types = (await store.getCampaign())?.downtimeRules.types ?? [];
      const crafting = types.find((type) => type.id === "CRAFTING");

      expect(crafting).toMatchObject({
        name: "Crafting",
        usesAllowance: true,
        withdrawn: false,
        fields: [{ key: "what", label: "What is being made", required: false }],
      });
    });

    it("stores a type the campaign added, with no fields and no allowance", async () => {
      const store = await freshStore();
      const created = await store.createCampaign(CAMPAIGN);
      const pilgrimage = {
        id: "PILGRIMAGE",
        name: "Pilgrimage",
        description: "Walking to a shrine.",
        usesAllowance: false,
        withdrawn: false,
        fields: [],
      };

      await store.updateCampaign({
        ...created,
        downtimeRules: {
          ...created.downtimeRules,
          types: [...created.downtimeRules.types, pilgrimage],
        },
      });

      expect((await store.getCampaign())?.downtimeRules.types).toContainEqual(pilgrimage);
    });

    it("keeps a withdrawn type rather than dropping it", async () => {
      // Withdrawn, never deleted (app ADR 007): an existing commitment keeps
      // its type, and a read never fails because configuration moved.
      const store = await freshStore();
      const created = await store.createCampaign(CAMPAIGN);

      await store.updateCampaign({
        ...created,
        downtimeRules: {
          ...created.downtimeRules,
          types: created.downtimeRules.types.map((type) =>
            type.id === "CAROUSING" ? { ...type, withdrawn: true } : type,
          ),
        },
      });

      const types = (await store.getCampaign())?.downtimeRules.types ?? [];
      expect(types.find((type) => type.id === "CAROUSING")?.withdrawn).toBe(true);
      expect(types).toHaveLength(DEFAULT_DOWNTIME_TYPES.length);
    });

    it("refuses to update a campaign it does not have", async () => {
      const store = await freshStore();

      await expect(
        store.updateCampaign({ id: "no-such-campaign", ...CAMPAIGN }),
      ).rejects.toThrow("no-such-campaign");
    });

    it("creates a user with an id and a creation time", async () => {
      const { user } = await withPlayer();

      expect(user.email).toBe("player@example.com");
      expect(typeof user.id).toBe("string");
      expect(Number.isNaN(Date.parse(user.createdAt))).toBe(false);
    });

    it("gives every user a different id", async () => {
      const store = await freshStore();

      const ids = await Promise.all(
        ["a@example.com", "b@example.com", "c@example.com"].map(
          async (email) => (await store.createUser({ email, passwordHash: "x" })).id,
        ),
      );

      expect(new Set(ids).size).toBe(3);
    });

    it("finds a user by id and by email", async () => {
      const { store, user } = await withPlayer();

      expect(await store.getUser(user.id)).toEqual(user);
      expect(await store.getUserByEmail("player@example.com")).toEqual(user);
    });

    it("keeps the password hash, and only behind its own method", async () => {
      const { store, user } = await withPlayer();

      expect(await store.getPasswordHash(user.id)).toBe("hashed-password");
      expect(await store.getUser(user.id)).not.toHaveProperty("passwordHash");
    });

    it("replaces a user's password hash", async () => {
      const { store, user } = await withPlayer();

      await store.setPasswordHash(user.id, "new-hashed-password");

      expect(await store.getPasswordHash(user.id)).toBe("new-hashed-password");
      expect(await store.getUser(user.id)).toEqual(user);
    });

    it("refuses to set the password hash of a user it does not have", async () => {
      const store = await freshStore();

      await expect(store.setPasswordHash("unknown-user" as UserId, "hash")).rejects.toThrow(
        "unknown-user",
      );
    });

    it("returns null for an unknown user, email or password hash", async () => {
      const store = await freshStore();

      expect(await store.getUser("unknown-user" as UserId)).toBeNull();
      expect(await store.getUserByEmail("nobody@example.com")).toBeNull();
      expect(await store.getPasswordHash("unknown-user" as UserId)).toBeNull();
    });

    it("creates an active membership and returns it", async () => {
      const { store, campaign, user } = await withPlayer();

      const membership = await store.createMembership({
        userId: user.id,
        campaignId: campaign.id,
        role: "PLAYER",
      });

      expect(membership).toEqual({
        userId: user.id,
        campaignId: campaign.id,
        role: "PLAYER",
        status: "ACTIVE",
      });
      expect(await store.getMembership(user.id, campaign.id)).toEqual(membership);
    });

    it("lists a campaign's memberships, and no other campaign's", async () => {
      const { store, campaign, user } = await withPlayer();
      const gm = await store.createUser({ email: "gm@example.com", passwordHash: "x" });
      const elsewhere = await store.createUser({ email: "other@example.com", passwordHash: "x" });
      const playerMembership = await store.createMembership({ userId: user.id, campaignId: campaign.id, role: "PLAYER" });
      const gmMembership = await store.createMembership({ userId: gm.id, campaignId: campaign.id, role: "GM" });
      await store.createMembership({
        userId: elsewhere.id,
        campaignId: "another-campaign" as CampaignId,
        role: "PLAYER",
      });

      const listed = await store.listMemberships(campaign.id);

      expect(listed).toHaveLength(2);
      expect(listed).toEqual(expect.arrayContaining([playerMembership, gmMembership]));
    });

    it("lists no memberships for a campaign without any", async () => {
      const store = await freshStore();

      expect(await store.listMemberships("empty-campaign" as CampaignId)).toEqual([]);
    });

    it("returns null for a membership that does not exist", async () => {
      const store = await freshStore();

      expect(
        await store.getMembership("unknown-user" as UserId, "unknown-campaign" as CampaignId),
      ).toBeNull();
    });

    it("stores a membership's new status", async () => {
      const { store, campaign, user } = await withPlayer();
      await store.createMembership({ userId: user.id, campaignId: campaign.id, role: "PLAYER" });

      const updated = await store.setMembershipStatus(user.id, campaign.id, "SUSPENDED");

      expect(updated.status).toBe("SUSPENDED");
      expect(await store.getMembership(user.id, campaign.id)).toEqual(updated);
    });

    it("refuses to change a membership that does not exist", async () => {
      const { store, campaign, user } = await withPlayer();

      await expect(
        store.setMembershipStatus(user.id, campaign.id, "SUSPENDED"),
      ).rejects.toThrow(user.id);
    });
  });
}
