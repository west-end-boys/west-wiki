import type { Express } from "express";

import { hashPassword } from "./auth/password.js";
import { SystemCampaignClock, type CampaignClock } from "./domain/campaign-clock.js";
import { InMemoryEmailGateway } from "./email/in-memory-email-gateway.js";
import { createServer } from "./http/create-server.js";
import { InMemorySessionStore } from "./http/in-memory-session-store.js";
import { FileKnowledgeBaseGateway } from "./kb/file-knowledge-base-gateway.js";
import type { KnowledgeBaseGateway } from "./kb/knowledge-base-gateway.js";
import { KbServiceClient } from "./kb/kb-service-client.js";
import { readMapSeed } from "./kb/map-seed.js";
import { SqliteCampaignStore } from "./store/sqlite-campaign-store.js";
import { SqliteCharacterCommitmentStore } from "./store/sqlite-character-commitment-store.js";
import { openAppDatabase } from "./store/sqlite-database.js";
import { DEFAULT_DOWNTIME_TYPES } from "./index.js";
import type { CampaignView, CharacterDetail, UserId } from "./index.js";

/** The campaign, before its starting locations - those come from the map. */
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
    types: [...DEFAULT_DOWNTIME_TYPES],
  },
  travelRules: { durationDays: 14 },
};

/** Who the campaign's first Administrator is. */
export interface FirstAdministrator {
  email: string;
  password: string;
}

/**
 * Where the application's world knowledge comes from.
 *
 * `service` is the real KB, which owns the world and its history; it must be
 * running, and must have had the map imported, before the application can
 * place a character. `file` is the stand-in the application developed against,
 * kept for the dev server so it stays runnable on its own.
 */
export type KnowledgeBaseSource =
  | { kind: "service"; baseUrl: string }
  | { kind: "file"; filePath: string };

export interface AppServerOptions {
  /** The application's SQLite database file. */
  appDbPath: string;
  kb: KnowledgeBaseSource;
  /** The map transcription the stand-in KB and a new campaign are seeded from (ADR 005). */
  mapPath: string;
  /** Defaults to the real clock in the campaign's timezone. */
  clock?: CampaignClock;
  /**
   * The first Administrator. Asked for only when the database is new, before
   * anything is written, so it may throw to refuse a start without leaving a
   * half-seeded database behind.
   */
  firstAdministrator: () => FirstAdministrator;
  /** Characters a new KB is seeded with, given the campaign's Administrator. */
  seedCharacters?: (administratorId: UserId) => CharacterDetail[];
}

export interface AppServer {
  app: Express;
  /** Release the database file. */
  close(): void;
}

/**
 * The HTTP app wired to its stores, shared by the dev and production servers.
 * The app's own records persist in SQLite and sessions stay in memory (app ADR
 * 008), and a new campaign takes its starting settlements from the map. Where
 * world knowledge comes from is `options.kb`: the KB service, which owns the
 * world itself, or the file-backed stand-in, which is seeded here from the map.
 */
export async function buildAppServer(options: AppServerOptions): Promise<AppServer> {
  const db = openAppDatabase(options.appDbPath);
  try {
    const campaignStore = new SqliteCampaignStore(db);
    const map = readMapSeed(options.mapPath);
    const campaign: CampaignView = {
      ...campaignSettings,
      characterRules: { ...campaignSettings.characterRules, startingLocationIds: map.startingLocationIds },
    };
    const administratorId = await seedOnce(campaignStore, campaign, options.firstAdministrator);

    const kb: KnowledgeBaseGateway =
      options.kb.kind === "service"
        ? new KbServiceClient({
            baseUrl: options.kb.baseUrl,
            campaignId: campaign.id,
            gameSystem: campaign.gameSystem,
          })
        : new FileKnowledgeBaseGateway({
            filePath: options.kb.filePath,
            seed: {
              campaign,
              characters: administratorId ? (options.seedCharacters?.(administratorId) ?? []) : [],
              locations: map.locations,
              regions: map.regions,
            },
          });

    const app = createServer({
      kb,
      campaignStore,
      emailGateway: new InMemoryEmailGateway(),
      sessionStore: new InMemorySessionStore(),
      commitmentStore: new SqliteCharacterCommitmentStore(db),
      clock: options.clock ?? new SystemCampaignClock(campaign.timezone),
    });
    return { app, close: () => db.close() };
  } catch (error) {
    // Release the file: Windows will not let anyone remove an open database.
    db.close();
    throw error;
  }
}

/**
 * Seed a new database with the campaign and its first Administrator; a
 * database that already has a campaign is left as it is, so a restart keeps
 * whatever was created since. Returns the campaign's Administrator, if it has
 * one, to own any seeded characters.
 */
async function seedOnce(
  campaignStore: SqliteCampaignStore,
  campaign: CampaignView,
  firstAdministrator: () => FirstAdministrator,
): Promise<UserId | undefined> {
  const existing = await campaignStore.getCampaign();
  if (existing) {
    const memberships = await campaignStore.listMemberships(existing.id);
    return memberships.find((membership) => membership.role === "ADMINISTRATOR")?.userId;
  }

  // Before any write: a refusal here leaves the database still new.
  const { email, password } = firstAdministrator();
  await campaignStore.importCampaign(campaign);
  const admin = await campaignStore.createUser({ email, passwordHash: await hashPassword(password) });
  await campaignStore.createMembership({ userId: admin.id, campaignId: campaign.id, role: "ADMINISTRATOR" });
  return admin.id;
}
