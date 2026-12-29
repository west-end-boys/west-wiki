/** Who may write what, and at which visibility (doc/kb/SPECS.md, Authority and Bounds on a write). */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type {
  Actor,
  AppendBatchRequest,
  Entry,
  FactAsserted,
  Source,
  SourceType,
} from "@west-wiki/contract";

import type { EventLog } from "../log/event-log.js";
import { openSqliteEventLog } from "../log/sqlite-event-log.js";
import { appendBatch } from "./append-batch.js";
import { BatchRejectedError } from "./batch-rejected-error.js";

const OWNER: Actor = { userId: "player-1", tier: "PLAYER" };
const OTHER: Actor = { userId: "player-2", tier: "PLAYER" };
const GM: Actor = { userId: "gm-1", tier: "GM" };
const ADMIN: Actor = { userId: "admin-1", tier: "ADMINISTRATOR" };

const SOURCES: Record<SourceType, Source> = {
  APP_WORKFLOW: { type: "APP_WORKFLOW", ref: "test" },
  EXPEDITION_REPORT: { type: "EXPEDITION_REPORT", ref: "report-1" },
  IMPORT: { type: "IMPORT", ref: "map" },
  GM_ACTION: { type: "GM_ACTION" },
  PLAYER_SUBMISSION: { type: "PLAYER_SUBMISSION" },
};

describe("appendBatch", () => {
  let log: EventLog;
  let batches: number;
  /** A character everyone in the campaign can discover, and one only its owner can. */
  let tordek: string;
  let draft: string;

  const append = async (actor: Actor, source: SourceType, entries: Entry[]) => {
    const request: AppendBatchRequest = {
      idempotencyKey: `batch-${batches++}`,
      actor,
      source: SOURCES[source],
      entries,
    };
    return (await appendBatch(log, request)).result;
  };

  /** What became of a batch: "recorded", or why not. */
  const outcome = async (actor: Actor, source: SourceType, ...entries: Entry[]) => {
    try {
      await append(actor, source, entries);
      return "recorded";
    } catch (error) {
      if (error instanceof BatchRejectedError) return error.rejection.reason;
      throw error;
    }
  };

  const createCharacter = async (discoverability: "OWNER" | "CAMPAIGN") => {
    const { created } = await append(OWNER, "APP_WORKFLOW", [
      {
        kind: "EntityCreated",
        entityType: "character",
        localRef: "it",
        ownerUserId: OWNER.userId,
        campaignId: "western-reaches",
        gameSystem: "shadowdark",
        discoverability,
      },
      { ...named(""), subject: { localRef: "it" } },
    ]);
    return created.it ?? "";
  };

  const named = (id: string, overrides: Partial<FactAsserted> = {}) =>
    ({
      kind: "FactAsserted",
      subject: { id },
      factType: "character.name",
      factTypeVersion: 1,
      effect: { name: "Tordek" },
      ...overrides,
    }) as FactAsserted;
  const noted = (id: string, overrides: Partial<FactAsserted> = {}) =>
    named(id, { factType: "character.note", effect: { text: "Cursed." }, ...overrides } as Partial<FactAsserted>);
  const edited = (id: string, overrides: Partial<FactAsserted> = {}) =>
    named(id, {
      factType: "character.gameData",
      effect: { patch: { hp: 4 } },
      ...overrides,
    } as Partial<FactAsserted>);
  const killed = (id: string, overrides: Partial<FactAsserted> = {}) =>
    named(id, {
      factType: "character.lifecycle",
      effect: { status: "DEAD" },
      ...overrides,
    } as Partial<FactAsserted>);

  const region: Entry[] = [
    { kind: "EntityCreated", entityType: "region", entityId: "myre", discoverability: "PUBLIC" },
    named("myre", { factType: "region.name", effect: { name: "Myre Swamp" } } as Partial<FactAsserted>),
  ];

  beforeEach(async () => {
    log = openSqliteEventLog(":memory:");
    batches = 0;
    tordek = await createCharacter("CAMPAIGN");
    draft = await createCharacter("OWNER");
  });
  afterEach(() => log.close());

  describe("authority", () => {
    it("lets a workflow write for any member, since the application has checked", async () => {
      expect(await outcome(OWNER, "APP_WORKFLOW", named(tordek))).toBe("recorded");
      expect(await outcome(OTHER, "APP_WORKFLOW", named(tordek))).toBe("recorded");
    });

    it("takes a GM action from a GM or above only", async () => {
      expect(await outcome(GM, "GM_ACTION", named(tordek))).toBe("recorded");
      expect(await outcome(ADMIN, "GM_ACTION", named(tordek))).toBe("recorded");
      expect(await outcome(OWNER, "GM_ACTION", named(tordek))).toBe("NOT_AUTHORIZED");
    });

    it("takes a player's submission about their own character only", async () => {
      expect(await outcome(OWNER, "PLAYER_SUBMISSION", named(tordek))).toBe("recorded");
      expect(await outcome(OTHER, "PLAYER_SUBMISSION", named(tordek))).toBe("NOT_AUTHORIZED");
      expect(await outcome(GM, "PLAYER_SUBMISSION", named(tordek))).toBe("NOT_AUTHORIZED");
    });

    it("takes an import from an administrator only", async () => {
      expect(await outcome(GM, "IMPORT", ...region)).toBe("NOT_AUTHORIZED");
      expect(await outcome(ADMIN, "IMPORT", ...region)).toBe("recorded");
    });

    it("takes no expedition reports yet", async () => {
      expect(await outcome(ADMIN, "EXPEDITION_REPORT", named(tordek))).toBe("NOT_AUTHORIZED");
    });

    it("holds each fact type to the sources that may assert it", async () => {
      expect(await outcome(OWNER, "PLAYER_SUBMISSION", killed(tordek))).toBe("NOT_AUTHORIZED");
      expect(await outcome(GM, "APP_WORKFLOW", noted(tordek))).toBe("NOT_AUTHORIZED");
      expect(await outcome(ADMIN, "IMPORT", named(tordek))).toBe("NOT_AUTHORIZED");
      expect(await outcome(GM, "GM_ACTION", noted(tordek))).toBe("recorded");
    });
  });

  describe("a subject the actor cannot discover", () => {
    it("is refused in the same words as one that does not exist", async () => {
      const refusal = async (id: string) => {
        const error: unknown = await append(GM, "GM_ACTION", [named(id)]).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(BatchRejectedError);
        const { rejection } = error as BatchRejectedError;
        return { ...rejection, message: rejection.message.replaceAll(id, "<id>") };
      };

      expect(await refusal(draft)).toEqual(await refusal("character-nobody"));
      expect(await refusal(draft)).toMatchObject({ reason: "UNKNOWN_ENTITY", entryIndex: 0 });
    });

    it("is known to its owner", async () => {
      expect(await outcome(OWNER, "APP_WORKFLOW", named(draft))).toBe("recorded");
    });

    it("may still be written about in the batch that creates it", async () => {
      const create: Entry = {
        kind: "EntityCreated",
        entityType: "character",
        localRef: "it",
        ownerUserId: OWNER.userId,
        campaignId: "western-reaches",
        gameSystem: "shadowdark",
        discoverability: "OWNER",
      };

      expect(
        await outcome(GM, "APP_WORKFLOW", create, { ...named(""), subject: { localRef: "it" } }),
      ).toBe("recorded");
    });
  });

  describe("visibility bounds", () => {
    it("refuses a detail wider than its effect", async () => {
      const visibilities = { effectVisibility: "OWNER", detailVisibility: "CAMPAIGN" } as const;

      expect(await outcome(OWNER, "APP_WORKFLOW", edited(tordek, visibilities))).toBe(
        "INVALID_ENTRY",
      );
    });

    it("refuses to restrict a pinned effect, but accepts it said to be PUBLIC", async () => {
      expect(
        await outcome(GM, "GM_ACTION", killed(tordek, { effectVisibility: "GM_ONLY" })),
      ).toBe("INVALID_ENTRY");
      expect(await outcome(GM, "GM_ACTION", killed(tordek, { effectVisibility: "PUBLIC" }))).toBe(
        "recorded",
      );
    });

    it("refuses an effect narrower than the value it replaces", async () => {
      await append(OWNER, "APP_WORKFLOW", [edited(tordek, { effectVisibility: "CAMPAIGN" })]);

      expect(await outcome(OWNER, "APP_WORKFLOW", edited(tordek))).toBe("INVALID_ENTRY");
      expect(
        await outcome(OWNER, "APP_WORKFLOW", edited(tordek, { effectVisibility: "CAMPAIGN" })),
      ).toBe("recorded");
    });

    it("compares with the widest value in force, not just the last", async () => {
      await append(OWNER, "APP_WORKFLOW", [edited(tordek)]);
      await append(OWNER, "APP_WORKFLOW", [edited(tordek, { effectVisibility: "PUBLIC" })]);

      expect(
        await outcome(OWNER, "APP_WORKFLOW", edited(tordek, { effectVisibility: "CAMPAIGN" })),
      ).toBe("INVALID_ENTRY");
    });

    it("counts a value written earlier in the same batch", async () => {
      expect(
        await outcome(
          OWNER,
          "APP_WORKFLOW",
          edited(tordek, { effectVisibility: "CAMPAIGN" }),
          edited(tordek),
        ),
      ).toBe("INVALID_ENTRY");
    });

    it("lets notes narrow, since each stands alone", async () => {
      const wide = noted(tordek, { effectVisibility: "CAMPAIGN" });

      expect(await outcome(GM, "GM_ACTION", wide, noted(tordek))).toBe("recorded");
    });

    it("reads OWNER as GM_ONLY about an entity with no owner", async () => {
      await append(ADMIN, "IMPORT", region);
      const hide = named("myre", {
        factType: "entity.discoverability",
        effect: { level: "GM_ONLY" },
        effectVisibility: "GM_ONLY",
        detailVisibility: "OWNER",
      } as Partial<FactAsserted>);

      expect(await outcome(GM, "GM_ACTION", hide)).toBe("recorded");
    });
  });
});
