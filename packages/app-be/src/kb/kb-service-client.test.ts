/**
 * The client is exercised against a real KB over real HTTP, never a mocked
 * `fetch`. The seam is the whole risk in this task: a mock here would encode
 * assumptions about the KB's responses and prove nothing about them
 * (.autocode/core/workflow/tdd.md, Test Tiers).
 */
import type { Server } from "node:http";

import type { HistoryEntry } from "@west-wiki/contract";

import { createKbApp } from "@west-wiki/kb/src/http/create-kb-app.js";
import { listen } from "@west-wiki/kb/src/http/listen.js";
import { openSqliteEventLog } from "@west-wiki/kb/src/log/sqlite-event-log.js";
import type { EventLog } from "@west-wiki/kb/src/log/event-log.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { KbServiceClient } from "./kb-service-client.js";

const OWNER = { userId: "player-1", viewerRole: "PLAYER" } as const;
const OTHER_PLAYER = { userId: "player-2", viewerRole: "PLAYER" } as const;
const GM = { userId: "gm-1", viewerRole: "GM" } as const;
const ANONYMOUS = { viewerRole: "ANONYMOUS" } as const;
const SYSTEM = { viewerRole: "SYSTEM" } as const;

let log: EventLog;
let server: Server;
let faults: unknown[];
let client: KbServiceClient;
let baseUrl: string;

beforeEach(async () => {
  faults = [];
  log = openSqliteEventLog(":memory:");
  server = await listen(
    createKbApp(log, { onFault: (error) => faults.push(error) }),
    0,
  );
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
  client = new KbServiceClient({
    baseUrl,
    campaignId: "western-reaches",
    gameSystem: "shadowdark",
  });
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await log.close();
  // A 500 from the KB must never pass as a quiet failure of the client.
  expect(faults).toEqual([]);
});

/** Seed through the KB's own public surface, so the test depends on no internals. */
async function seedCharacterFor(
  ownerUserId: string,
  name: string,
  discoverability: "CAMPAIGN" | "OWNER" = "CAMPAIGN",
): Promise<string> {
  const response = await fetch(`${baseUrl}/batches`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      idempotencyKey: `seed-${name}`,
      actor: { userId: ownerUserId, tier: "PLAYER" },
      source: { type: "APP_WORKFLOW", ref: "test-seed" },
      entries: [
        {
          kind: "EntityCreated",
          entityType: "character",
          localRef: "it",
          ownerUserId,
          campaignId: "western-reaches",
          gameSystem: "shadowdark",
          discoverability,
        },
        {
          kind: "FactAsserted",
          subject: { localRef: "it" },
          factType: "character.name",
          factTypeVersion: 1,
          effect: { name },
        },
      ],
    }),
  });
  expect(response.status).toBe(201);
  const result = (await response.json()) as { created: Record<string, string> };
  const id = result.created.it;
  expect(id).toBeTypeOf("string");
  return id as string;
}

const seedCharacter = (name: string, discoverability: "CAMPAIGN" | "OWNER" = "CAMPAIGN") =>
  seedCharacterFor(OWNER.userId, name, discoverability);

describe("KbServiceClient", () => {
  describe("getCharacter", () => {
    it("reads a character the viewer owns as an application projection", async () => {
      const characterId = await seedCharacter("Tordek");

      const character = await client.getCharacter(characterId, OWNER);

      expect(character).toMatchObject({
        id: characterId,
        name: "Tordek",
        lifecycleStatus: "DRAFT",
        ownerUserId: OWNER.userId,
        campaignId: "western-reaches",
        gameSystem: "shadowdark",
        countsAgainstRosterLimit: false,
      });
      expect(character?.version).toBeTypeOf("number");
      expect(character?.createdAt).toBeTypeOf("string");
    });
  });
});

describe("KbServiceClient reads", () => {
  describe("getCharacter", () => {
    it("is null for a character that does not exist", async () => {
      expect(await client.getCharacter("no-such-character", OWNER)).toBeNull();
    });

    it("is null for a character the viewer cannot discover", async () => {
      const characterId = await seedCharacter("Private", "OWNER");

      expect(await client.getCharacter(characterId, OTHER_PLAYER)).toBeNull();
      expect(await client.getCharacter(characterId, ANONYMOUS)).toBeNull();
    });

    it("reads a character for the system context, which sees everything", async () => {
      const characterId = await seedCharacter("Hidden", "OWNER");

      const character = await client.getCharacter(characterId, SYSTEM);

      expect(character?.name).toBe("Hidden");
    });
  });

  describe("listCharacters", () => {
    it("lists only the characters the given owner owns", async () => {
      const mine = await seedCharacter("Tordek");
      await seedCharacterFor(OTHER_PLAYER.userId, "Someone Else");

      const listed = await client.listCharacters(OWNER.userId, OWNER);

      expect(listed.map(({ id }) => id)).toEqual([mine]);
      expect(listed[0]?.name).toBe("Tordek");
    });

    it("is empty for an owner with no characters", async () => {
      expect(await client.listCharacters("nobody", GM)).toEqual([]);
    });
  });

  describe("getCharacterHistory", () => {
    it("reads the character's entries oldest first", async () => {
      const characterId = await seedCharacter("Tordek");

      const history = await client.getCharacterHistory(characterId, OWNER);

      expect(history?.map(({ kind }) => kind)).toEqual(["EntityCreated", "FactAsserted"]);
      expect(history?.at(-1)?.factType).toBe("character.name");
    });

    it("is null for a character the viewer cannot discover", async () => {
      const characterId = await seedCharacter("Private", "OWNER");

      expect(await client.getCharacterHistory(characterId, OTHER_PLAYER)).toBeNull();
    });
  });
});

/** Places are imported with the ids the application's settings already use. */
async function seedPlaces(regionDiscoverability: "PUBLIC" | "GM_ONLY"): Promise<void> {
  const response = await fetch(`${baseUrl}/batches`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      idempotencyKey: `seed-places-${regionDiscoverability}`,
      actor: { userId: "admin-1", tier: "ADMINISTRATOR" },
      source: { type: "IMPORT", ref: "test-seed" },
      entries: [
        {
          kind: "EntityCreated",
          entityType: "region",
          entityId: "huran-vale",
          discoverability: regionDiscoverability,
        },
        {
          kind: "FactAsserted",
          subject: { id: "huran-vale" },
          factType: "region.name",
          factTypeVersion: 1,
          effect: { name: "Huran Vale" },
        },
        {
          kind: "EntityCreated",
          entityType: "location",
          entityId: "huran",
          discoverability: "PUBLIC",
        },
        {
          kind: "FactAsserted",
          subject: { id: "huran" },
          factType: "location.name",
          factTypeVersion: 1,
          effect: { name: "Huran" },
        },
        {
          kind: "FactAsserted",
          subject: { id: "huran" },
          factType: "location.kind",
          factTypeVersion: 1,
          effect: { kind: "settlement", scale: "town" },
        },
        {
          kind: "FactAsserted",
          subject: { id: "huran" },
          factType: "location.position",
          factTypeVersion: 1,
          effect: { hex: { column: 4, row: 7 }, regionId: "huran-vale" },
        },
      ],
    }),
  });
  expect(response.status).toBe(201);
}

describe("KbServiceClient place reads", () => {
  it("lists locations as application summaries, carrying their region", async () => {
    await seedPlaces("PUBLIC");

    const locations = await client.listLocations(OWNER);

    expect(locations).toEqual([
      { id: "huran", name: "Huran", kind: "settlement", scale: "town", regionId: "huran-vale" },
    ]);
  });

  it("lists regions", async () => {
    await seedPlaces("PUBLIC");

    expect(await client.listRegions(OWNER)).toEqual([{ id: "huran-vale", name: "Huran Vale" }]);
  });

  it("leaves out a location whose region the viewer cannot discover", async () => {
    await seedPlaces("GM_ONLY");

    // The same rule the KB applies when it builds a summary itself: the type
    // carries a region id and has no way to withhold it, so the location goes
    // too (summarizeLocations, packages/kb/src/projection/place.ts).
    expect(await client.listLocations(OWNER)).toEqual([]);
    expect((await client.listLocations(GM)).map(({ id }) => id)).toEqual(["huran"]);
  });
});

/** The newest lifecycle entry a viewer can see. Fails if the viewer sees none. */
function lastLifecycle(history: HistoryEntry[] | null): HistoryEntry {
  const lifecycleEntries = (history ?? []).filter(
    ({ factType }) => factType === "character.lifecycle",
  );
  const newest = lifecycleEntries.at(-1);
  if (newest === undefined) throw new Error("The viewer sees no lifecycle entry");
  return newest;
}

describe("KbServiceClient writes", () => {
  describe("recordCharacterCreated", () => {
    it("creates a character the KB names, private to its owner", async () => {
      const { character, eventIds } = await client.recordCharacterCreated(
        { name: "Tordek", gameData: { class: "fighter" }, ownerUserId: OWNER.userId },
        OWNER,
      );

      expect(character).toMatchObject({
        name: "Tordek",
        ownerUserId: OWNER.userId,
        campaignId: "western-reaches",
        gameSystem: "shadowdark",
        lifecycleStatus: "DRAFT",
        gameData: { class: "fighter" },
      });
      expect(eventIds?.length).toBeGreaterThan(0);
      // A draft is the owner's alone until activation publishes it.
      expect(await client.getCharacter(character.id, OTHER_PLAYER)).toBeNull();
      expect(await client.getCharacter(character.id, OWNER)).not.toBeNull();
    });
  });

  describe("recordCharacterEdited", () => {
    it("applies a name change and a game-data patch", async () => {
      const created = await client.recordCharacterCreated(
        { name: "Tordek", gameData: { class: "fighter", level: 1 }, ownerUserId: OWNER.userId },
        OWNER,
      );

      const { character } = await client.recordCharacterEdited(
        {
          characterId: created.character.id,
          expectedVersion: created.character.version,
          name: "Tordek Stonehelm",
          gameDataPatch: { level: 2 },
        },
        OWNER,
      );

      expect(character.name).toBe("Tordek Stonehelm");
      expect(character.gameData).toEqual({ class: "fighter", level: 2 });
      expect(character.version).toBeGreaterThan(created.character.version);
    });

    it("surfaces a stale expected version as KB_CONFLICT", async () => {
      const created = await client.recordCharacterCreated(
        { name: "Tordek", gameData: {}, ownerUserId: OWNER.userId },
        OWNER,
      );

      await expect(
        client.recordCharacterEdited(
          {
            characterId: created.character.id,
            expectedVersion: created.character.version - 1,
            name: "Too Late",
          },
          OWNER,
        ),
      ).rejects.toMatchObject({ code: "KB_CONFLICT" });
    });

    it("records nothing when the edit changes nothing", async () => {
      const created = await client.recordCharacterCreated(
        { name: "Tordek", gameData: {}, ownerUserId: OWNER.userId },
        OWNER,
      );

      const { character, eventIds } = await client.recordCharacterEdited(
        {
          characterId: created.character.id,
          expectedVersion: created.character.version,
          name: "Tordek",
        },
        OWNER,
      );

      expect(eventIds).toEqual([]);
      expect(character.version).toBe(created.character.version);
    });
  });

  describe("recordCharacterActivated", () => {
    it("sets the character active, places it, and publishes it to the campaign", async () => {
      await seedPlaces("PUBLIC");
      const created = await client.recordCharacterCreated(
        { name: "Tordek", gameData: {}, ownerUserId: OWNER.userId },
        OWNER,
      );

      const { character } = await client.recordCharacterActivated(
        { characterId: created.character.id, startingLocationId: "huran" },
        OWNER,
      );

      expect(character.lifecycleStatus).toBe("ACTIVE");
      expect(character.currentLocation).toEqual({
        disclosed: true,
        entity: {
          id: "huran",
          name: "Huran",
          kind: "settlement",
          scale: "town",
          regionId: "huran-vale",
        },
      });
      expect(character.countsAgainstRosterLimit).toBe(true);
      // Activation publishes the draft: another campaign member can now see it.
      expect(await client.getCharacter(character.id, OTHER_PLAYER)).not.toBeNull();
    });
  });

  describe("recordCharacterRetired", () => {
    it("retires the character and keeps its narrative readable by its author", async () => {
      await seedPlaces("PUBLIC");
      const created = await client.recordCharacterCreated(
        { name: "Tordek", gameData: {}, ownerUserId: OWNER.userId },
        OWNER,
      );
      await client.recordCharacterActivated(
        { characterId: created.character.id, startingLocationId: "huran" },
        OWNER,
      );

      const { character } = await client.recordCharacterRetired(
        {
          characterId: created.character.id,
          locationId: "huran",
          narrative: "Hung up the axe at last.",
        },
        OWNER,
      );

      expect(character.lifecycleStatus).toBe("RETIRED");

      const own = await client.getCharacterHistory(character.id, OWNER);
      expect(lastLifecycle(own).detail).toEqual({ narrative: "Hung up the axe at last." });

      const stranger = await client.getCharacterHistory(character.id, OTHER_PLAYER);
      expect(lastLifecycle(stranger).detail).toBeUndefined();
    });
  });

  describe("recordCharacterLifecycleOverridden", () => {
    it("records a GM override with the reason kept from the owner", async () => {
      await seedPlaces("PUBLIC");
      const created = await client.recordCharacterCreated(
        { name: "Tordek", gameData: {}, ownerUserId: OWNER.userId },
        OWNER,
      );
      // A draft is discoverable by its owner alone, GMs included, so a GM can
      // only act on a character once activation has published it.
      await client.recordCharacterActivated(
        { characterId: created.character.id, startingLocationId: "huran" },
        OWNER,
      );

      const { character } = await client.recordCharacterLifecycleOverridden(
        {
          characterId: created.character.id,
          lifecycleStatus: "MISSING",
          reason: "Vanished in the Underdeep.",
        },
        GM,
      );

      expect(character.lifecycleStatus).toBe("MISSING");

      const asGm = await client.getCharacterHistory(character.id, GM);
      expect(lastLifecycle(asGm).detail).toEqual({ reason: "Vanished in the Underdeep." });

      const asOwner = await client.getCharacterHistory(character.id, OWNER);
      expect(lastLifecycle(asOwner).detail).toBeUndefined();
    });
  });

  describe("recordCharacterTraveled", () => {
    it("moves the character to its destination", async () => {
      await seedPlaces("PUBLIC");
      const created = await client.recordCharacterCreated(
        { name: "Tordek", gameData: {}, ownerUserId: OWNER.userId },
        OWNER,
      );
      await client.recordCharacterActivated(
        { characterId: created.character.id, startingLocationId: "huran" },
        OWNER,
      );

      const { character } = await client.recordCharacterTraveled(
        { characterId: created.character.id, destinationLocationId: "huran" },
        OWNER,
      );

      expect(character.currentLocation).toMatchObject({ disclosed: true });
    });
  });
});

describe("KbServiceClient when the KB is unreachable", () => {
  /** A port nothing is listening on: the KB is configured but not running. */
  const unreachable = () =>
    new KbServiceClient({
      baseUrl: "http://127.0.0.1:1",
      campaignId: "western-reaches",
      gameSystem: "shadowdark",
    });

  it("surfaces a failed read as KB_UNAVAILABLE", async () => {
    await expect(unreachable().listRegions(OWNER)).rejects.toMatchObject({
      code: "KB_UNAVAILABLE",
    });
  });

  it("surfaces a failed write as KB_UNAVAILABLE, not as a rejection", async () => {
    // ADR 002, Amendments: a transport failure is not a refusal. The
    // application must not undo its own write when it cannot tell whether the
    // assertion landed, so this must never arrive as KB_WRITE_REJECTED.
    await expect(
      unreachable().recordCharacterCreated(
        { name: "Tordek", gameData: {}, ownerUserId: OWNER.userId },
        OWNER,
      ),
    ).rejects.toMatchObject({ code: "KB_UNAVAILABLE" });
  });
});
