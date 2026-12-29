import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  type AppendBatchRequest,
  type Bindings,
  bindAppend,
  bindRead,
  type CharacterProjection,
  type Fixture,
  FIXTURES,
  type ReadContext,
  type ReadStep,
  resolvePlaceholders,
  type SourceType,
  type VisibilityLevel,
} from "@west-wiki/contract";

import { appendBatch } from "../append/append-batch.js";
import { BatchRejectedError } from "../append/batch-rejected-error.js";
import type { EventLog } from "../log/event-log.js";
import { openSqliteEventLog } from "../log/sqlite-event-log.js";
import { listCharactersOwnedBy, readCharacter } from "./character.js";

type Loose = Record<string, unknown>;

const OWNER: ReadContext = { kind: "viewer", userId: "player-1", tier: "PLAYER" };
const OTHER: ReadContext = { kind: "viewer", userId: "player-2", tier: "PLAYER" };
const GM: ReadContext = { kind: "viewer", userId: "gm-1", tier: "GM" };
const ANONYMOUS: ReadContext = { kind: "viewer", tier: "ANONYMOUS" };
const SYSTEM: ReadContext = { kind: "system" };

const clock = { now: new Date("2026-12-29T12:00:00.000Z") };

describe("the character projection", () => {
  let log: EventLog;
  let batches: number;

  beforeEach(() => {
    batches = 0;
    clock.now = new Date("2026-12-29T12:00:00.000Z");
    log = openSqliteEventLog(":memory:", { now: () => clock.now });
  });
  afterEach(() => log.close());

  /** Record entries and return their ids, and the id of the character created, if any. */
  const append = async (source: SourceType, entries: Loose[]) => {
    const isGm = source === "GM_ACTION";
    const { result } = await appendBatch(log, {
      idempotencyKey: `batch-${batches++}`,
      actor: isGm ? { userId: "gm-1", tier: "GM" } : { userId: "player-1", tier: "PLAYER" },
      source: isGm ? { type: source } : { type: source, ref: "test" },
      entries,
    });
    return { ids: result.entries.map(({ entryId }) => entryId), id: result.created.it ?? "" };
  };

  const fact = (id: string, factType: string, effect: Loose, more: Loose = {}): Loose => ({
    kind: "FactAsserted",
    subject: { id },
    factType,
    factTypeVersion: 1,
    effect,
    ...more,
  });
  const patch = (id: string, change: Loose, more: Loose = {}) =>
    fact(id, "character.gameData", { patch: change }, more);

  const create = (discoverability: VisibilityLevel, name = "Tordek", ownerUserId = "player-1") =>
    append("APP_WORKFLOW", [
      {
        kind: "EntityCreated",
        entityType: "character",
        localRef: "it",
        ownerUserId,
        campaignId: "western-reaches",
        gameSystem: "shadowdark",
        discoverability,
      },
      { ...fact("", "character.name", { name }), subject: { localRef: "it" } },
    ]);

  const read = async (context: ReadContext, id: string): Promise<CharacterProjection> => {
    const character = await readCharacter(log, context, id);
    if (character === null) throw new Error("Expected the character to be found");
    return character;
  };

  describe("a new character", () => {
    it("reads whole to its owner", async () => {
      const { id, ids } = await create("OWNER");
      const source = { type: "APP_WORKFLOW", ref: "test" };
      const provenance = {
        redacted: false,
        author: { userId: "player-1", tier: "PLAYER" },
        llmInvolved: false,
        recordedAt: "2026-12-29T12:00:00.000Z",
        veracity: "CANON",
        source,
      };

      expect(await read(OWNER, id)).toEqual({
        id,
        version: 2,
        ownerUserId: "player-1",
        campaignId: "western-reaches",
        gameSystem: "shadowdark",
        createdAt: "2026-12-29T12:00:00.000Z",
        discoverability: "OWNER",
        name: {
          value: "Tordek",
          provenance: { ...provenance, entryId: ids[1], factType: "character.name" },
        },
        lifecycleStatus: { value: "DRAFT", provenance: { ...provenance, entryId: ids[0] } },
        countsAgainstRosterLimit: false,
        gameData: {},
        gameDataProvenance: {},
        notes: [],
      });
    });

    it("is found by its owner and the system only while a draft", async () => {
      const { id } = await create("OWNER");

      expect(await readCharacter(log, SYSTEM, id)).not.toBeNull();
      for (const context of [GM, OTHER, ANONYMOUS]) {
        expect(await readCharacter(log, context, id)).toBeNull();
      }
    });
  });

  it("does not find an entity that is missing, or is not a character", async () => {
    await appendBatch(log, {
      idempotencyKey: "import",
      actor: { userId: "admin-1", tier: "ADMINISTRATOR" },
      source: { type: "IMPORT", ref: "map" },
      entries: [
        { kind: "EntityCreated", entityType: "region", entityId: "myre", discoverability: "PUBLIC" },
        fact("myre", "region.name", { name: "Myre Swamp" }),
      ],
    });

    expect(await readCharacter(log, SYSTEM, "nobody")).toBeNull();
    expect(await readCharacter(log, SYSTEM, "myre")).toBeNull();
  });

  it("stays findable when the fact hiding or showing it is itself hidden", async () => {
    const { id } = await create("OWNER");
    await append("APP_WORKFLOW", [
      fact(id, "entity.discoverability", { level: "PUBLIC" }, {
        effectVisibility: "GM_ONLY",
        detailVisibility: "GM_ONLY",
      }),
    ]);

    expect(await readCharacter(log, ANONYMOUS, id)).not.toBeNull();
  });

  it("tells its discoverability to its owner, GMs and the system only", async () => {
    const { id } = await create("PUBLIC");

    for (const context of [OWNER, GM, SYSTEM]) {
      expect(await read(context, id)).toHaveProperty("discoverability", "PUBLIC");
    }
    for (const context of [OTHER, ANONYMOUS]) {
      expect(await read(context, id)).not.toHaveProperty("discoverability");
    }
  });

  describe("lifecycle", () => {
    it.each([
      ["ACTIVE", true],
      ["MISSING", true],
      ["RETIRED", false],
      ["DEAD", false],
      ["ARCHIVED", false],
    ])("%s counts against the roster limit: %s", async (status, counts) => {
      const { id } = await create("CAMPAIGN");
      await append("APP_WORKFLOW", [fact(id, "character.lifecycle", { status })]);

      expect(await read(OTHER, id)).toMatchObject({
        lifecycleStatus: { value: status },
        countsAgainstRosterLimit: counts,
      });
    });

    it("dates a retirement while it is in force", async () => {
      const { id } = await create("CAMPAIGN");
      clock.now = new Date("2026-12-30T12:00:00.000Z");
      await append("APP_WORKFLOW", [fact(id, "character.lifecycle", { status: "RETIRED" })]);

      expect((await read(OTHER, id)).retiredAt).toBe("2026-12-30T12:00:00.000Z");
      await append("GM_ACTION", [fact(id, "character.lifecycle", { status: "ACTIVE" })]);
      expect(await read(OTHER, id)).not.toHaveProperty("retiredAt");
    });

    it("shows a status without saying who set it to those who may not see its detail", async () => {
      const { id } = await create("CAMPAIGN");
      const { ids } = await append("GM_ACTION", [
        fact(id, "character.lifecycle", { status: "DEAD" }, { detail: { reason: "Poisoned." } }),
      ]);

      expect((await read(OWNER, id)).lifecycleStatus).toEqual({
        value: "DEAD",
        provenance: {
          redacted: true,
          entryId: ids[0],
          recordedAt: "2026-12-29T12:00:00.000Z",
          veracity: "CANON",
        },
      });
      expect((await read(GM, id)).lifecycleStatus.provenance).toMatchObject({
        redacted: false,
        author: { userId: "gm-1" },
      });
    });
  });

  describe("game data", () => {
    it("is read by the owner, GMs and the system; another player gets none", async () => {
      const { id } = await create("CAMPAIGN");
      await append("APP_WORKFLOW", [patch(id, { hp: 4 })]);

      for (const context of [OWNER, GM, SYSTEM]) {
        expect((await read(context, id)).gameData).toEqual({ hp: 4 });
      }
      expect(await read(OTHER, id)).toMatchObject({ gameData: {}, gameDataProvenance: {} });
    });

    it("folds only the patches a viewer may see", async () => {
      const { id } = await create("CAMPAIGN");
      await append("APP_WORKFLOW", [
        patch(id, { cursed: true, hp: 1 }, { effectVisibility: "GM_ONLY" }),
        patch(id, { title: "squire" }),
      ]);

      expect((await read(OWNER, id)).gameData).toEqual({ title: "squire" });
      expect((await read(GM, id)).gameData).toEqual({ cursed: true, hp: 1, title: "squire" });
    });

    it("names the entry that set each value", async () => {
      const { id } = await create("CAMPAIGN");
      const { ids } = await append("APP_WORKFLOW", [
        patch(id, { stats: { str: 16, dex: 9 }, gear: ["axe"], title: "squire", "a/b~c": 1 }),
        patch(id, { stats: { dex: 12 }, title: null }),
        patch(id, { gear: ["bow", "rope"], pets: { wolf: "Ash" } }),
        patch(id, { pets: { wolf: null } }),
      ]);

      const { gameData, gameDataProvenance } = await read(OWNER, id);

      expect(gameData).toEqual({
        stats: { str: 16, dex: 12 },
        gear: ["bow", "rope"],
        "a/b~c": 1,
        pets: {},
      });
      expect(
        Object.fromEntries(
          Object.entries(gameDataProvenance).map(([pointer, { entryId }]) => [pointer, entryId]),
        ),
      ).toEqual({
        "/stats/str": ids[0],
        "/stats/dex": ids[1],
        "/gear": ids[2],
        "/a~1b~0c": ids[0],
        "/pets": ids[3],
      });
    });
  });

  it("shows a GM-only note to GMs, and gives everyone else no sign of it", async () => {
    const { id } = await create("CAMPAIGN");
    const before = await read(OWNER, id);
    const { ids } = await append("GM_ACTION", [
      fact(id, "character.note", { text: "Cursed." }),
      fact(id, "character.note", { text: "Owes the guild." }),
    ]);

    expect((await read(GM, id)).notes).toMatchObject([
      { value: "Cursed.", provenance: { entryId: ids[0] } },
      { value: "Owes the guild.", provenance: { entryId: ids[1] } },
    ]);
    expect(await read(OWNER, id)).toEqual(before);
  });

  describe("listCharactersOwnedBy", () => {
    it("lists the owner's characters the context can discover, oldest first", async () => {
      await create("CAMPAIGN", "Tordek");
      await create("CAMPAIGN", "Someone Else's", "player-2");
      await create("OWNER", "Draft");
      const names = async (context: ReadContext) =>
        (await listCharactersOwnedBy(log, context, "player-1")).map(({ name }) => name.value);

      expect(await names(OWNER)).toEqual(["Tordek", "Draft"]);
      expect(await names(SYSTEM)).toEqual(["Tordek", "Draft"]);
      expect(await names(OTHER)).toEqual(["Tordek"]);
      expect(await names(ANONYMOUS)).toEqual([]);
    });
  });

  // The others need locations (#155), retraction (#154) or expected versions (#153).
  it.each([
    "a GM-only note",
    "a lifecycle override with a GM-only reason",
    "a repeated batch",
    "a reused idempotency key",
    "a hidden entry leaves the player's version alone",
  ])("answers each character read in the shared fixture '%s'", async (name) => {
    const fixture = FIXTURES.find((candidate) => candidate.name === name) as Fixture;
    let bindings: Bindings = {};
    for (const unresolved of fixture.steps) {
      const step = resolvePlaceholders(unresolved, bindings);
      if ("append" in step) {
        bindings = { ...bindings, ...(await appendStep(step.step, step.append as AppendBatchRequest)) };
      } else {
        bindings = { ...bindings, ...(await checkRead(step, bindings)) };
      }
    }
  });

  async function appendStep(step: string, request: AppendBatchRequest): Promise<Bindings> {
    try {
      return bindAppend(step, (await appendBatch(log, request)).result);
    } catch (error) {
      if (error instanceof BatchRejectedError) return {};
      throw error;
    }
  }

  async function checkRead(step: ReadStep, bindings: Bindings): Promise<Bindings> {
    const { read: request, expect: expected } = step;
    if (expected.outcome !== "found") throw new Error("No fixture used here expects otherwise");
    let found: unknown;
    if ("character" in request) found = await readCharacter(log, step.as, request.character);
    else if ("charactersOwnedBy" in request) {
      found = await listCharactersOwnedBy(log, step.as, request.charactersOwnedBy);
    } else return {}; // History is #156.

    expect(found).toMatchObject(expected.matches);
    for (const text of expected.neverContains ?? []) {
      expect(JSON.stringify(found)).not.toContain(text);
    }
    if (Array.isArray(found)) return {};
    const { version } = found as CharacterProjection;
    if (expected.sameVersionAs !== undefined) {
      expect(version).toBe(bindings[`${expected.sameVersionAs}.version`]);
    }
    if (expected.differentVersionFrom !== undefined) {
      expect(version).not.toBe(bindings[`${expected.differentVersionFrom}.version`]);
    }
    return bindRead(step.step, { version });
  }
});
