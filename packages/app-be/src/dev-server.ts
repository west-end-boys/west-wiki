import type { Express } from "express";

import { hashPassword } from "./auth/password.js";
import { SystemCampaignClock, type CampaignClock } from "./domain/campaign-clock.js";
import { InMemoryEmailGateway } from "./email/in-memory-email-gateway.js";
import { createServer } from "./http/create-server.js";
import { InMemorySessionStore } from "./http/in-memory-session-store.js";
import { FileKnowledgeBaseGateway } from "./kb/file-knowledge-base-gateway.js";
import { readMapSeed } from "./kb/map-seed.js";
import { SqliteCampaignStore } from "./store/sqlite-campaign-store.js";
import { SqliteCharacterCommitmentStore } from "./store/sqlite-character-commitment-store.js";
import { openAppDatabase } from "./store/sqlite-database.js";
import type { CampaignView, CharacterDetail, User } from "./index.js";

export const DEV_ADMIN_EMAIL = "gm@example.com";
export const DEV_ADMIN_PASSWORD = "gm-password";

/** The dev campaign, before its starting locations - those come from the map. */
const campaignSettings: Omit<CampaignView, "characterRules"> & {
  characterRules: Omit<CampaignView["characterRules"], "startingLocationIds">;
} = {
  id: "western-reaches",
  name: "Western Reaches",
  gameSystem: "shadowdark",
  timezone: "America/Chicago",
  characterRules: {
    maxRosterSize: 3,
    activationPolicy: "AUTOMATIC",
  },
  downtimeRules: {
    maxActivitiesBetweenExpeditions: 1,
  },
};

function tordekOwnedBy(ownerUserId: string): CharacterDetail {
  return {
    id: "tordek",
    version: 0,
    campaignId: campaignSettings.id,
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
  /** The map transcription the stand-in KB and a new campaign are seeded from (ADR 005). */
  mapPath: string;
  /** Defaults to the real clock in the campaign's timezone. */
  clock?: CampaignClock;
}

export interface DevServer {
  app: Express;
  /** Release the database file. */
  close(): void;
}

/**
 * The development server: the HTTP app wired to its stores. The stand-in KB is
 * seeded with the map's regions and locations, and a new campaign with the
 * map's starting settlements, plus an Administrator and a draft character.
 */
export async function buildDevServer(options: DevServerOptions): Promise<DevServer> {
  // The app's own records persist in SQLite; sessions stay in memory (app ADR 008).
  const db = openAppDatabase(options.appDbPath);
  const campaignStore = new SqliteCampaignStore(db);
  const commitmentStore = new SqliteCharacterCommitmentStore(db);
  const map = readMapSeed(options.mapPath);
  const campaign: CampaignView = {
    ...campaignSettings,
    characterRules: { ...campaignSettings.characterRules, startingLocationIds: map.startingLocationIds },
  };
  const admin = await seedOnce(campaignStore, campaign);

  const kb = new FileKnowledgeBaseGateway({
    filePath: options.kbFilePath,
    seed: {
      campaign,
      characters: [tordekOwnedBy(admin.id)],
      locations: map.locations,
      regions: map.regions,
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
async function seedOnce(campaignStore: SqliteCampaignStore, campaign: CampaignView): Promise<User> {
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
