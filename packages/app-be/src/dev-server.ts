import type { Express } from "express";

import { hashPassword } from "./auth/password.js";
import { SystemCampaignClock, type CampaignClock } from "./domain/campaign-clock.js";
import { InMemoryEmailGateway } from "./email/in-memory-email-gateway.js";
import { createServer } from "./http/create-server.js";
import { InMemorySessionStore } from "./http/in-memory-session-store.js";
import { FileKnowledgeBaseGateway } from "./kb/file-knowledge-base-gateway.js";
import { SqliteCampaignStore } from "./store/sqlite-campaign-store.js";
import { SqliteCharacterCommitmentStore } from "./store/sqlite-character-commitment-store.js";
import { openAppDatabase } from "./store/sqlite-database.js";
import type { CampaignView, CharacterDetail, LocationSummary, User } from "./index.js";

export const DEV_ADMIN_EMAIL = "gm@example.com";
export const DEV_ADMIN_PASSWORD = "gm-password";

const campaign: CampaignView = {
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
};

const marinsHold: LocationSummary = {
  id: "marins-hold",
  name: "Marin's Hold",
  kind: "settlement",
  scale: "village",
  regionId: "gloaming",
};

function tordekOwnedBy(ownerUserId: string): CharacterDetail {
  return {
    id: "tordek",
    version: 0,
    campaignId: campaign.id,
    ownerUserId,
    name: "Tordek",
    gameSystem: "shadowdark",
    gameData: {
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
    },
    lifecycleStatus: "DRAFT",
    countsAgainstRosterLimit: false,
    createdAt: new Date().toISOString(),
  };
}

export interface DevServerOptions {
  /** The application's SQLite database file. */
  appDbPath: string;
  /** The stand-in KB's event log file. */
  kbFilePath: string;
  /** Defaults to the real clock in the campaign's timezone. */
  clock?: CampaignClock;
}

export interface DevServer {
  app: Express;
  /** Release the database file. */
  close(): void;
}

/**
 * The development server: the HTTP app wired to its stores, seeded with the
 * dev campaign, an Administrator and a draft character.
 */
export async function buildDevServer(options: DevServerOptions): Promise<DevServer> {
  // The app's own records persist in SQLite; sessions stay in memory (app ADR 008).
  const db = openAppDatabase(options.appDbPath);
  const campaignStore = new SqliteCampaignStore(db);
  const commitmentStore = new SqliteCharacterCommitmentStore(db);
  const admin = await seedOnce(campaignStore);

  const kb = new FileKnowledgeBaseGateway({
    filePath: options.kbFilePath,
    seed: {
      campaign,
      characters: [tordekOwnedBy(admin.id)],
      locations: [marinsHold],
      regions: [{ id: "gloaming", name: "The Gloaming" }],
    },
  });

  const app = createServer({
    kb,
    campaignStore,
    emailGateway: new InMemoryEmailGateway(),
    sessionStore: new InMemorySessionStore(),
    commitmentStore,
    clock: options.clock ?? new SystemCampaignClock(campaign.timezone),
  });
  return { app, close: () => db.close() };
}

/**
 * Seed the campaign and the dev Administrator into a new database only, so a
 * restart keeps whatever was created since. Returns the Administrator either
 * way: the KB's seed character is owned by them.
 */
async function seedOnce(campaignStore: SqliteCampaignStore): Promise<User> {
  if ((await campaignStore.getCampaign()) === null) {
    await campaignStore.importCampaign(campaign);
  }

  const existing = await campaignStore.getUserByEmail(DEV_ADMIN_EMAIL);
  if (existing) return existing;

  const admin = await campaignStore.createUser({
    email: DEV_ADMIN_EMAIL,
    passwordHash: await hashPassword(DEV_ADMIN_PASSWORD),
  });
  await campaignStore.createMembership({
    userId: admin.id,
    campaignId: campaign.id,
    role: "ADMINISTRATOR",
  });
  return admin;
}
