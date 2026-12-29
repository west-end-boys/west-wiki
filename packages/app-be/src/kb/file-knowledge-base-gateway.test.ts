import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { DomainError } from "../domain/domain-error.js";
import { DEFAULT_DOWNTIME_TYPES } from "../index.js";
import type { CampaignView, LocationSummary } from "../index.js";
import type { ActorContext } from "./knowledge-base-gateway.js";
import { FileKnowledgeBaseGateway } from "./file-knowledge-base-gateway.js";
import { describeKnowledgeBaseGatewayContract } from "./knowledge-base-gateway.contract.js";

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
    types: [...DEFAULT_DOWNTIME_TYPES],
  },
  travelRules: { durationDays: 14 },
};

const marinsHold: LocationSummary = {
  id: "marins-hold",
  name: "Marin's Hold",
  kind: "settlement",
  scale: "village",
  regionId: "gloaming",
};

const context: ActorContext = {
  userId: "player-1",
  viewerRole: "PLAYER",
};

const tempDirectories: string[] = [];

function tempFile(): string {
  const directory = mkdtempSync(join(tmpdir(), "west-wiki-kb-"));
  tempDirectories.push(directory);
  return join(directory, "kb-events.json");
}

function gateway(
  filePath: string,
  idempotencyKeyFactory?: () => string,
): FileKnowledgeBaseGateway {
  return new FileKnowledgeBaseGateway({
    filePath,
    idempotencyKeyFactory,
    seed: {
      campaign,
      locations: [marinsHold],
    },
  });
}

afterEach(() => {
  while (tempDirectories.length > 0) {
    const directory = tempDirectories.pop();
    if (directory) {
      rmSync(directory, { recursive: true, force: true });
    }
  }
});

describeKnowledgeBaseGatewayContract(
  "FileKnowledgeBaseGateway",
  (seed) => new FileKnowledgeBaseGateway({ filePath: tempFile(), seed }),
);

describe("FileKnowledgeBaseGateway", () => {
  it("replays persisted character batches after a restart", async () => {
    const filePath = tempFile();
    const first = gateway(filePath);

    const created = await first.recordCharacterCreated(
      {
        name: "Tordek",
        gameData: {
          ancestry: "dwarf",
          stats: { str: 14, dex: 10 },
          gear: ["shield"],
        },
        ownerUserId: context.userId,
      },
      context,
    );

    const edited = await first.recordCharacterEdited(
      {
        characterId: created.character.id,
        expectedVersion: created.character.version,
        name: "Tordek Ironhand",
        gameDataPatch: {
          stats: { str: 16 },
          gear: ["shield", "longsword"],
        },
      },
      context,
    );

    expect(edited.character.version).toBeGreaterThan(created.character.version);

    const restarted = gateway(filePath);
    const replayed = await restarted.getCharacter(created.character.id, context);

    expect(replayed).toMatchObject({
      id: created.character.id,
      version: edited.character.version,
      name: "Tordek Ironhand",
      gameData: {
        ancestry: "dwarf",
        stats: { str: 16, dex: 10 },
        gear: ["shield", "longsword"],
      },
    });
  });

  it("rejects a stale expected version instead of overwriting newer facts", async () => {
    const filePath = tempFile();
    const kb = gateway(filePath);

    const created = await kb.recordCharacterCreated(
      {
        name: "Tordek",
        gameData: { ancestry: "dwarf" },
        ownerUserId: context.userId,
      },
      context,
    );

    await kb.recordCharacterEdited(
      {
        characterId: created.character.id,
        expectedVersion: created.character.version,
        gameDataPatch: { level: 1 },
      },
      context,
    );

    const stale = kb.recordCharacterEdited(
      {
        characterId: created.character.id,
        expectedVersion: created.character.version,
        gameDataPatch: { level: 2 },
      },
      context,
    );

    await expect(stale).rejects.toBeInstanceOf(DomainError);
    await expect(stale).rejects.toMatchObject({ code: "KB_CONFLICT" });
  });

  it("records an idempotency key only once and returns the original creation", async () => {
    const filePath = tempFile();
    const kb = gateway(filePath, () => "retry-key");

    const first = await kb.recordCharacterCreated(
      {
        name: "Tordek",
        gameData: {},
        ownerUserId: context.userId,
      },
      context,
    );
    const retry = await kb.recordCharacterCreated(
      {
        name: "Tordek",
        gameData: {},
        ownerUserId: context.userId,
      },
      context,
    );

    expect(retry.character.id).toBe(first.character.id);
    expect(retry.character.version).toBe(first.character.version);

    const stored = JSON.parse(readFileSync(filePath, "utf8")) as {
      batches: Array<{ idempotencyKey: string; entries: Array<{ kind: string }> }>;
    };
    expect(stored.batches).toHaveLength(1);
    expect(stored.batches[0]?.idempotencyKey).toBe("retry-key");
    expect(stored.batches[0]?.entries.map((entry) => entry.kind)).toEqual([
      "EntityCreated",
      "FactAsserted",
      "FactAsserted",
    ]);
  });

  it("keeps draft discoverability owner-scoped until activation", async () => {
    const filePath = tempFile();
    const kb = gateway(filePath);

    const created = await kb.recordCharacterCreated(
      {
        name: "Tordek",
        gameData: {},
        ownerUserId: context.userId,
      },
      context,
    );

    const otherPlayer = await kb.getCharacter(created.character.id, {
      userId: "player-2",
      viewerRole: "PLAYER",
    });
    expect(otherPlayer).toBeNull();

    const activated = await kb.recordCharacterActivated(
      {
        characterId: created.character.id,
        startingLocationId: marinsHold.id,
      },
      context,
    );

    const publicCharacter = await kb.getCharacter(activated.character.id, {
      userId: "player-2",
      viewerRole: "PLAYER",
    });
    expect(publicCharacter).not.toBeNull();
    expect(publicCharacter?.gameData).toEqual({});
  });
});

describe("the persisted batch speaks the contract's vocabulary", () => {
  it("records an actor's tier, not the application's viewerRole", async () => {
    // ADR 006 names the field `tier` (packages/contract, context.ts). The file
    // is the KB's own log, but the words on it should be the contract's.
    const filePath = tempFile();
    const kb = gateway(filePath);
    await kb.recordCharacterCreated(
      { name: "Tordek", gameData: {}, ownerUserId: "player-1" },
      context,
    );

    const stored = JSON.parse(readFileSync(filePath, "utf8")) as {
      batches: { actor: Record<string, unknown> }[];
    };

    expect(stored.batches[0]?.actor).toEqual({ userId: "player-1", tier: "PLAYER" });
  });

  it("names a workflow with `ref`, as the contract's Source does", async () => {
    const filePath = tempFile();
    const kb = gateway(filePath);
    await kb.recordCharacterCreated(
      { name: "Tordek", gameData: {}, ownerUserId: "player-1" },
      context,
    );

    const stored = JSON.parse(readFileSync(filePath, "utf8")) as {
      batches: { source: Record<string, unknown> }[];
    };

    expect(stored.batches[0]?.source).toEqual({ type: "APP_WORKFLOW", ref: "create-character" });
  });

  it("reads a file written before the vocabulary changed", async () => {
    // There is real dev data in this shape. Refusing to load it, or loading it
    // and losing the author, would both be worse than a migration.
    const filePath = tempFile();
    writeFileSync(
      filePath,
      JSON.stringify({
        schemaVersion: 1,
        batches: [
          {
            idempotencyKey: "seed-character-tordek",
            actor: { userId: "user-1", viewerRole: "ADMINISTRATOR" },
            source: { type: "APP_WORKFLOW", workflow: "seed-character" },
            entries: [],
          },
        ],
      }),
      "utf8",
    );

    const kb = gateway(filePath);
    await kb.recordCharacterCreated(
      { name: "Brenna", gameData: {}, ownerUserId: "player-1" },
      context,
    );

    const stored = JSON.parse(readFileSync(filePath, "utf8")) as {
      schemaVersion: number;
      batches: { actor: Record<string, unknown>; source: Record<string, unknown> }[];
    };
    expect(stored.schemaVersion).toBe(3);
    expect(stored.batches[0]?.actor).toEqual({ userId: "user-1", tier: "ADMINISTRATOR" });
    expect(stored.batches[0]?.source).toEqual({ type: "APP_WORKFLOW", ref: "seed-character" });
  });

  it("wraps a bare effect value in the field the contract declares", async () => {
    // Version 2 stored `"ACTIVE"` where FactPayloads declares `{ status }`.
    const filePath = tempFile();
    writeFileSync(
      filePath,
      JSON.stringify({
        schemaVersion: 2,
        batches: [
          {
            idempotencyKey: "seed-character-tordek",
            actor: { userId: "user-1", tier: "ADMINISTRATOR" },
            source: { type: "APP_WORKFLOW", ref: "seed-character" },
            entries: [
              {
                kind: "FactAsserted",
                entryId: "event-1",
                logPosition: 1,
                subjectId: "tordek",
                factType: "character.lifecycle",
                factTypeVersion: 1,
                effect: "ACTIVE",
                occurredAt: "2026-12-01T00:00:00.000Z",
              },
            ],
          },
        ],
      }),
      "utf8",
    );

    const kb = gateway(filePath);
    await kb.recordCharacterCreated(
      { name: "Brenna", gameData: {}, ownerUserId: "player-1" },
      context,
    );

    const stored = JSON.parse(readFileSync(filePath, "utf8")) as {
      batches: { entries: { effect: unknown }[] }[];
    };

    expect(stored.batches[0]?.entries[0]?.effect).toEqual({ status: "ACTIVE" });
  });

  it("leaves an effect that already carries its declared field alone", async () => {
    // The guard that makes the migration idempotent. Without it a correctly
    // shaped effect becomes `{ status: { status: "ACTIVE" } }`, and no test
    // noticed - this one does.
    const filePath = tempFile();
    writeFileSync(
      filePath,
      JSON.stringify({
        schemaVersion: 2,
        batches: [
          {
            idempotencyKey: "seed-character-tordek",
            actor: { userId: "user-1", tier: "ADMINISTRATOR" },
            source: { type: "APP_WORKFLOW", ref: "seed-character" },
            entries: [
              {
                kind: "FactAsserted",
                entryId: "event-1",
                logPosition: 1,
                subjectId: "tordek",
                factType: "character.lifecycle",
                factTypeVersion: 1,
                effect: { status: "ACTIVE" },
                occurredAt: "2026-12-01T00:00:00.000Z",
              },
            ],
          },
        ],
      }),
      "utf8",
    );

    const kb = gateway(filePath);
    await kb.recordCharacterCreated(
      { name: "Brenna", gameData: {}, ownerUserId: "player-1" },
      context,
    );

    const stored = JSON.parse(readFileSync(filePath, "utf8")) as {
      batches: { entries: { effect: unknown }[] }[];
    };

    expect(stored.batches[0]?.entries[0]?.effect).toEqual({ status: "ACTIVE" });
  });
});
