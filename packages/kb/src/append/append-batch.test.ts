import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  type AppendBatchRequest,
  type Bindings,
  bindAppend,
  FIXTURES,
  type Rejection,
  resolvePlaceholders,
} from "@west-wiki/contract";

import type { EventLog } from "../log/event-log.js";
import { openSqliteEventLog } from "../log/sqlite-event-log.js";
import { appendBatch } from "./append-batch.js";
import { BatchRejectedError } from "./batch-rejected-error.js";

type Loose = Record<string, unknown>;

const createTordek = {
  kind: "EntityCreated",
  entityType: "character",
  localRef: "tordek",
  ownerUserId: "player-1",
  campaignId: "western-reaches",
  gameSystem: "shadowdark",
  discoverability: "OWNER",
};
const createRegion = {
  kind: "EntityCreated",
  entityType: "region",
  entityId: "gloaming",
  discoverability: "PUBLIC",
};

const fact = (factType: string, effect: unknown, overrides: Loose = {}): Loose => ({
  kind: "FactAsserted",
  subject: { localRef: "tordek" },
  factType,
  factTypeVersion: 1,
  effect,
  ...overrides,
});
const nameTordek = fact("character.name", { name: "Tordek" });
const nameRegion = fact(
  "region.name",
  { name: "The Gloaming" },
  { subject: { id: "gloaming" } },
);

const byWorkflow = (key: string, entries: unknown, overrides: Loose = {}): Loose => ({
  idempotencyKey: key,
  actor: { userId: "player-1", tier: "PLAYER" },
  source: { type: "APP_WORKFLOW", ref: "create-character" },
  entries,
  ...overrides,
});
const byImport = (key: string, entries: unknown): Loose =>
  byWorkflow(key, entries, {
    actor: { userId: "map-import", tier: "ADMINISTRATOR" },
    source: { type: "IMPORT", ref: "map" },
  });

describe("appendBatch", () => {
  let log: EventLog;

  beforeEach(() => {
    log = openSqliteEventLog(":memory:");
  });
  afterEach(() => log.close());

  const append = async (request: unknown) => (await appendBatch(log, request)).result;

  async function rejectionOf(request: unknown): Promise<Rejection> {
    const error: unknown = await appendBatch(log, request).then(
      () => new Error("The batch was recorded"),
      (reason: unknown) => reason,
    );
    if (error instanceof BatchRejectedError) return error.rejection;
    throw error;
  }

  async function createCharacter(): Promise<string> {
    const { created } = await append(byWorkflow("setup", [createTordek, nameTordek]));
    return created.tordek ?? "";
  }

  const recorded = async () => [
    ...(await log.readEntitiesOfType("character")),
    ...(await log.readEntitiesOfType("location")),
    ...(await log.readEntitiesOfType("region")),
  ];

  describe("a valid batch", () => {
    it("returns entry ids, positions, versions and new entity ids", async () => {
      const outcome = await appendBatch(log, byWorkflow("k", [createTordek, nameTordek]));

      const id = outcome.result.created.tordek ?? "";
      const entries = await log.readEntity(id);
      expect(outcome).toEqual({
        repeated: false,
        result: {
          entries: entries.map(({ entryId, position }) => ({ entryId, position })),
          versions: { [id]: entries.at(-1)?.position },
          created: { tordek: id },
        },
      });
      expect(id).toMatch(/^character-[0-9a-f-]{36}$/);
      expect(entries.map((entry) => entry.entryId)).toEqual([
        expect.stringMatching(/^entry-[0-9a-f-]{36}$/),
        expect.stringMatching(/^entry-[0-9a-f-]{36}$/),
      ]);
    });

    it("records a character's creation, visible as far as the character is", async () => {
      const [creation] = await log.readEntity(await createCharacter());

      expect(creation).toMatchObject({
        kind: "EntityCreated",
        entityType: "character",
        effect: {
          entityType: "character",
          ownerUserId: "player-1",
          campaignId: "western-reaches",
          gameSystem: "shadowdark",
          discoverability: "OWNER",
        },
        effectVisibility: "PUBLIC",
        detailVisibility: "OWNER",
        actor: { userId: "player-1", tier: "PLAYER" },
        source: { type: "APP_WORKFLOW", ref: "create-character" },
      });
    });

    it("gives an imported place the id it came with", async () => {
      const result = await append(
        byImport("k", [{ ...createRegion, localRef: "here" }, nameRegion]),
      );

      expect(result.created).toEqual({ here: "gloaming" });
      expect(await log.readEntity("gloaming")).toMatchObject([
        { kind: "EntityCreated", effect: { entityType: "region", discoverability: "PUBLIC" } },
        { kind: "FactAsserted", effect: { name: "The Gloaming" } },
      ]);
    });

    it("may write about an entity recorded earlier", async () => {
      const id = await createCharacter();

      await append(
        byWorkflow("k", [fact("character.name", { name: "Tordek II" }, { subject: { id } })]),
      );

      expect((await log.readEntity(id)).at(-1)).toMatchObject({ effect: { name: "Tordek II" } });
    });
  });

  describe("what a fact is recorded with", () => {
    const recordedAs = async (entry: Loose) => {
      const id = await createCharacter();
      await append(byWorkflow("k", [{ ...entry, subject: { id } }]));
      return (await log.readEntity(id)).at(-1);
    };

    it("takes its fact type's defaults for whatever is left out", async () => {
      expect(await recordedAs(fact("character.gameData", { patch: { hp: 4 } }))).toMatchObject({
        effectVisibility: "OWNER",
        detailVisibility: "OWNER",
        veracity: "CANON",
        llmInvolved: false,
      });
    });

    it("keeps what is given", async () => {
      const entry = fact(
        "character.lifecycle",
        { status: "DEAD" },
        { detail: { reason: "Poisoned." }, detailVisibility: "OWNER", llmInvolved: true },
      );

      expect(await recordedAs(entry)).toMatchObject({
        effectVisibility: "PUBLIC",
        detail: { reason: "Poisoned." },
        detailVisibility: "OWNER",
        llmInvolved: true,
      });
    });

    it("never defaults its detail to a wider audience than its effect", async () => {
      const entry = fact("character.gameData", { patch: {} }, { effectVisibility: "GM_ONLY" });

      expect(await recordedAs(entry)).toMatchObject({
        effectVisibility: "GM_ONLY",
        detailVisibility: "GM_ONLY",
      });
    });
  });

  describe("a repeated idempotency key", () => {
    it("returns the original result and records nothing", async () => {
      const first = await append(byWorkflow("k", [createTordek, nameTordek]));
      const before = await recorded();

      const again = await appendBatch(log, byWorkflow("k", [createTordek, nameTordek]));

      expect(again).toEqual({ repeated: true, result: first });
      expect(await recorded()).toEqual(before);
    });

    it("counts as the same content whatever order its keys are in", async () => {
      const request = byWorkflow("k", [createTordek, nameTordek]);
      await append(request);
      const reversed = Object.fromEntries(
        Object.entries({
          ...request,
          entries: [Object.fromEntries(Object.entries(createTordek).reverse()), nameTordek],
        }).reverse(),
      );

      expect((await appendBatch(log, reversed)).repeated).toBe(true);
    });

    it("is refused with different content, even content that is invalid", async () => {
      await createCharacter();

      expect(await rejectionOf(byWorkflow("setup", [createTordek]))).toMatchObject({
        reason: "IDEMPOTENCY_MISMATCH",
      });
    });

    it("records once when both arrive together", async () => {
      const request = byWorkflow("k", [createTordek, nameTordek]);

      const outcomes = await Promise.all([appendBatch(log, request), appendBatch(log, request)]);

      expect(outcomes.map((outcome) => outcome.repeated)).toEqual([false, true]);
      expect(await recorded()).toHaveLength(2);
    });

    it("may be used again after a rejection", async () => {
      await rejectionOf(byWorkflow("k", [createTordek]));

      expect((await appendBatch(log, byWorkflow("k", [createTordek, nameTordek]))).repeated).toBe(
        false,
      );
    });
  });

  describe("a batch with a bad entry", () => {
    it.each<[string, Loose, RegExp]>([
      ["an unknown fact type", fact("character.shoeSize", {}), /shoeSize/],
      ["an unknown version", { ...nameTordek, factTypeVersion: 2 }, /version/],
      ["a payload its fact type refuses", fact("character.name", { name: "" }), /name/],
      ["a detail its fact type does not take", { ...nameTordek, detail: {} }, /detail/],
      ["a detail its fact type refuses", fact("character.lifecycle", { status: "DEAD" }, { detail: { why: "x" } }), /why/],
      ["an unknown visibility", { ...nameTordek, effectVisibility: "ALL" }, /effectVisibility/],
      ["a rumor", { ...nameTordek, veracity: "RUMOR" }, /RUMOR/],
      ["a future date", { ...nameTordek, effectiveFrom: "2027-01-16" }, /effectiveFrom/],
      ["an unknown field", { ...nameTordek, note: "hi" }, /note/],
      ["an unknown kind", { kind: "FactForgotten" }, /kind/],
      ["no subject", { ...nameTordek, subject: {} }, /subject/],
      ["two subjects", { ...nameTordek, subject: { id: "a", localRef: "tordek" } }, /subject/],
      ["a fact about the wrong type of entity", fact("region.name", { name: "x" }), /region/],
      ["a reference to nothing", fact("character.location", { locationId: "nowhere" }), /nowhere/],
      ["a second use of a local reference", createTordek, /tordek/],
      ["a place with no id", { ...createRegion, entityId: undefined }, /entityId/],
      ["a character with an id", { ...createTordek, localRef: "b", entityId: "mine" }, /entityId/],
      ["an owner who is blank", { ...createTordek, localRef: "b", ownerUserId: "" }, /ownerUserId/],
    ])("refuses %s, says which it was, and records nothing", async (_, entry, message) => {
      const rejection = await rejectionOf(byWorkflow("k", [createTordek, nameTordek, entry]));

      expect(rejection).toMatchObject({ reason: "INVALID_ENTRY", entryIndex: 2 });
      expect(rejection.message).toMatch(message);
      expect(await recorded()).toEqual([]);
    });

    it("refuses a reference to an entity of another type", async () => {
      await append(byImport("setup", [createRegion, nameRegion]));

      const rejection = await rejectionOf(
        byWorkflow("k", [
          createTordek,
          nameTordek,
          fact("character.location", { locationId: "gloaming" }),
        ]),
      );

      expect(rejection).toMatchObject({ reason: "INVALID_ENTRY", entryIndex: 2 });
    });

    it.each([[{ id: "nobody" }], [{ localRef: "nobody" }]])(
      "does not know the subject %j",
      async (subject) => {
        const rejection = await rejectionOf(byWorkflow("k", [{ ...nameTordek, subject }]));

        expect(rejection).toMatchObject({ reason: "UNKNOWN_ENTITY", entryIndex: 0 });
      },
    );

    it("does not know a subject created later in the batch", async () => {
      expect(await rejectionOf(byWorkflow("k", [nameTordek, createTordek]))).toMatchObject({
        reason: "UNKNOWN_ENTITY",
        entryIndex: 0,
      });
    });
  });

  describe("creating an entity", () => {
    it("refuses one missing a required fact, naming the fact", async () => {
      const rejection = await rejectionOf(byImport("k", [createRegion]));

      expect(rejection).toMatchObject({ reason: "INVALID_ENTRY", entryIndex: 0 });
      expect(rejection.message).toMatch(/region\.name/);
    });

    it("refuses an imported id already in use", async () => {
      await append(byImport("k1", [createRegion, nameRegion]));

      expect(await rejectionOf(byImport("k2", [createRegion, nameRegion]))).toMatchObject({
        reason: "INVALID_ENTRY",
        entryIndex: 0,
      });
    });

    it("refuses the same imported id twice in one batch", async () => {
      const rejection = await rejectionOf(byImport("k", [createRegion, nameRegion, createRegion]));

      expect(rejection).toMatchObject({ reason: "INVALID_ENTRY", entryIndex: 2 });
    });

    it("leaves characters to workflows and places to imports", async () => {
      expect(await rejectionOf(byImport("k", [createTordek, nameTordek]))).toMatchObject({
        reason: "NOT_AUTHORIZED",
        entryIndex: 0,
      });
      expect(await rejectionOf(byWorkflow("k", [createRegion, nameRegion]))).toMatchObject({
        reason: "NOT_AUTHORIZED",
        entryIndex: 0,
      });
    });
  });

  it.each<[string, unknown, RegExp]>([
    ["is not an object", "batch", /batch/],
    ["has no key", byWorkflow("", [createTordek]), /idempotencyKey/],
    ["has no entries", byWorkflow("k", []), /entries/],
    ["has entries that are not a list", byWorkflow("k", {}), /entries/],
    ["has an unknown tier", byWorkflow("k", [], { actor: { userId: "u", tier: "ANONYMOUS" } }), /tier/],
    ["has no actor", byWorkflow("k", [], { actor: undefined }), /actor/],
    ["has an unknown source", byWorkflow("k", [], { source: { type: "RUMOR_MILL" } }), /source/],
    ["leaves out which workflow", byWorkflow("k", [], { source: { type: "APP_WORKFLOW" } }), /ref/],
    ["names a ref its source has no use for", byWorkflow("k", [], { source: { type: "GM_ACTION", ref: "x" } }), /ref/],
    ["expects a version that is not a number", byWorkflow("k", [], { expectedVersions: { a: "1" } }), /expectedVersions/],
    ["has an unknown field", byWorkflow("k", [], { dryRun: true }), /dryRun/],
  ])("refuses a batch that %s", async (_, request, message) => {
    const rejection = await rejectionOf(request);

    expect(rejection.reason).toBe("INVALID_ENTRY");
    expect(rejection.message).toMatch(message);
    expect(rejection).not.toHaveProperty("entryIndex");
  });

  // The other fixtures need retraction (#154) or expected versions (#153).
  it.each([
    "a GM-only note",
    "a character at a GM-only location",
    "a draft, then activated",
    "a lifecycle override with a GM-only reason",
    "a repeated batch",
    "a reused idempotency key",
    "regions, and locations naming them",
  ])("gives each write in the shared fixture '%s' its expected outcome", async (name) => {
    const fixture = FIXTURES.find((candidate) => candidate.name === name);
    let bindings: Bindings = {};
    for (const step of fixture?.steps ?? []) {
      if (!("append" in step)) continue;
      const request = resolvePlaceholders(step.append, bindings) as AppendBatchRequest;
      if (step.expect.outcome === "rejected") {
        expect((await rejectionOf(request)).reason).toBe(step.expect.reason);
        continue;
      }
      const { repeated, result } = await appendBatch(log, request);
      expect(repeated).toBe(step.expect.outcome === "repeated");
      bindings = { ...bindings, ...bindAppend(step.step, result) };
    }
    expect(bindings).not.toEqual({});
  });
});
