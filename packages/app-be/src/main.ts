import { fileURLToPath } from "node:url";
import { hashPassword } from "./auth/password.js";
import { SystemCampaignClock } from "./domain/campaign-clock.js";
import { InMemoryEmailGateway } from "./email/in-memory-email-gateway.js";
import { createServer } from "./http/create-server.js";
import { InMemorySessionStore } from "./http/in-memory-session-store.js";
import { FileKnowledgeBaseGateway } from "./kb/file-knowledge-base-gateway.js";
import { InMemoryCampaignStore } from "./store/in-memory-campaign-store.js";
import { InMemoryCharacterCommitmentStore } from "./store/in-memory-character-commitment-store.js";
import type { CampaignView, CharacterDetail, LocationSummary } from "./index.js";

const campaign: CampaignView = {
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

const marinsHold: LocationSummary = {
  id: "marins-hold",
  name: "Marin's Hold",
  allowsCharacterActivation: true,
};

const campaignStore = new InMemoryCampaignStore({ campaign });
const emailGateway = new InMemoryEmailGateway();
const sessionStore = new InMemorySessionStore();
const commitmentStore = new InMemoryCharacterCommitmentStore();

const GM_EMAIL = "gm@example.com";
const GM_PASSWORD = "gm-password";

const gmPasswordHash = await hashPassword(GM_PASSWORD);
const gmUser = await campaignStore.createUser({
  email: GM_EMAIL,
  passwordHash: gmPasswordHash,
});
await campaignStore.createMembership({
  userId: gmUser.id,
  campaignId: campaign.id,
  role: "ADMINISTRATOR",
});

const tordek: CharacterDetail = {
  id: "tordek",
  version: 0,
  campaignId: campaign.id,
  ownerUserId: gmUser.id,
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

const kbFilePath =
  process.env.KB_FILE_PATH ??
  fileURLToPath(new URL("../../../data/runtime/kb-events.json", import.meta.url));

const kb = new FileKnowledgeBaseGateway({
  filePath: kbFilePath,
  seed: {
    campaign,
    characters: [tordek],
    startingLocations: [marinsHold],
  },
});

const app = createServer({
  kb,
  campaignStore,
  emailGateway,
  sessionStore,
  commitmentStore,
  clock: new SystemCampaignClock(campaign.timezone),
});
const port = Number(process.env.PORT ?? 3000);

app.listen(port, () => {
  console.log(`app-be listening on http://localhost:${port}`);
  console.log(`Seeded Administrator "${GM_EMAIL}" / "${GM_PASSWORD}".`);
  console.log(`KB persistence: ${kbFilePath}`);
  console.log(`Try:`);
  console.log(
    `  curl -X POST http://localhost:${port}/auth/login -H "Content-Type: application/json" -d '{"email":"${GM_EMAIL}","password":"${GM_PASSWORD}"}'`,
  );
  console.log(
    `  # then: curl -H "Authorization: Bearer <sessionId>" http://localhost:${port}/campaign`,
  );
});
