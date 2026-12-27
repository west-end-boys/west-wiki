import { buildAppServer, type AppServer, type AppServerOptions } from "./app-server.js";
import type { CharacterDetail, UserId } from "./index.js";

/**
 * The dev Administrator. The password is committed to the repository, which is
 * why the dev server must never be reachable from the internet; the production
 * server (production-server.ts) takes its Administrator from the environment.
 */
export const DEV_ADMIN_EMAIL = "gm@example.com";
export const DEV_ADMIN_PASSWORD = "gm-password";

export type DevServerOptions = Omit<AppServerOptions, "firstAdministrator" | "seedCharacters">;
export type DevServer = AppServer;

/**
 * The development server: the app server with the dev Administrator and a draft
 * test character, Tordek.
 */
export function buildDevServer(options: DevServerOptions): Promise<DevServer> {
  return buildAppServer({
    ...options,
    firstAdministrator: () => ({ email: DEV_ADMIN_EMAIL, password: DEV_ADMIN_PASSWORD }),
    seedCharacters: (administratorId) => [tordekOwnedBy(administratorId)],
  });
}

function tordekOwnedBy(ownerUserId: UserId): CharacterDetail {
  return {
    id: "tordek",
    version: 0,
    campaignId: "western-reaches",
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
