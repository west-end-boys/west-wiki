import { DEFAULT_DOWNTIME_TYPES } from "../index.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { describeCampaignStoreContract } from "./campaign-store.contract.js";
import { SqliteCampaignStore } from "./sqlite-campaign-store.js";
import { openAppDatabase } from "./sqlite-database.js";

describeCampaignStoreContract(
  "SqliteCampaignStore",
  () => new SqliteCampaignStore(openAppDatabase(":memory:")),
);

describe("SqliteCampaignStore", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    // Close before deleting: Windows will not remove an open database file.
    for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  });

  function tempDatabasePath(): string {
    const dir = mkdtempSync(join(tmpdir(), "app-db-test-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    return join(dir, "app.db");
  }

  it("keeps the campaign, users and memberships after reopening the file", async () => {
    const path = tempDatabasePath();
    const first = openAppDatabase(path);
    const store = new SqliteCampaignStore(first);
    const campaign = await store.createCampaign({
      name: "Western Reaches",
      gameSystem: "shadowdark",
      timezone: "America/Chicago",
      characterRules: { maxRosterSize: 3, activationPolicy: "GM_APPROVAL", startingLocationIds: ["marins-hold"] },
      downtimeRules: {
    maxActivitiesBetweenExpeditions: 2,
    types: [...DEFAULT_DOWNTIME_TYPES],
  },
  travelRules: { durationDays: 14 },
    });
    const user = await store.createUser({ email: "gm@example.com", passwordHash: "hash" });
    const membership = await store.createMembership({
      userId: user.id,
      campaignId: campaign.id,
      role: "GM",
    });
    first.close();

    const reopened = openAppDatabase(path);
    cleanups.push(() => reopened.close());
    const again = new SqliteCampaignStore(reopened);

    expect(await again.getCampaign()).toEqual(campaign);
    expect(await again.getUserByEmail("gm@example.com")).toEqual(user);
    expect(await again.getPasswordHash(user.id)).toBe("hash");
    expect(await again.getMembership(user.id, campaign.id)).toEqual(membership);
  });

  it("imports a campaign with the id it is given", async () => {
    // The dev campaign's id is referenced by KB characters, so seeding keeps it.
    const store = new SqliteCampaignStore(openAppDatabase(":memory:"));
    const campaign = {
      id: "western-reaches",
      name: "Western Reaches",
      gameSystem: "shadowdark",
      timezone: "America/Chicago",
      characterRules: { maxRosterSize: 3, activationPolicy: "AUTOMATIC" as const, startingLocationIds: ["marins-hold"] },
      downtimeRules: {
    maxActivitiesBetweenExpeditions: 1,
    types: [...DEFAULT_DOWNTIME_TYPES],
  },
  travelRules: { durationDays: 14 },
    };

    await store.importCampaign(campaign);

    expect(await store.getCampaign()).toEqual(campaign);
  });

  it("refuses a second user with the same email", async () => {
    const store = new SqliteCampaignStore(openAppDatabase(":memory:"));
    await store.createUser({ email: "player@example.com", passwordHash: "a" });

    await expect(
      store.createUser({ email: "player@example.com", passwordHash: "b" }),
    ).rejects.toThrow();
  });
});
