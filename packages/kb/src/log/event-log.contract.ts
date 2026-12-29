/**
 * What every EventLog must do, run against each implementation
 * (doc/kb/SPECS.md, Storage port). Not itself a test file: an adapter's test
 * file calls the function below.
 */
import { setImmediate } from "node:timers/promises";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { AppendBatchResult } from "@west-wiki/contract";

import type { EventLog, NewBatch, NewEntry } from "./event-log.js";

export interface LogStorage {
  /** Open the same underlying storage; called again to reopen it. */
  open(now?: () => Date): Promise<EventLog>;
  dispose(): Promise<void>;
}

const batch = (idempotencyKey: string, overrides: Partial<NewBatch> = {}): NewBatch => ({
  idempotencyKey,
  requestHash: `hash-of-${idempotencyKey}`,
  actor: { userId: "player-1", tier: "PLAYER" },
  source: { type: "APP_WORKFLOW", ref: "create-character" },
  ...overrides,
});

const common = {
  entityType: "character",
  effectVisibility: "PUBLIC",
  detailVisibility: "OWNER",
  veracity: "CANON",
  llmInvolved: false,
} as const;

const created = (entryId: string, entityId = "tordek"): NewEntry => ({
  ...common,
  kind: "EntityCreated",
  entryId,
  entityId,
  effect: { discoverability: "OWNER" },
});

const named = (entryId: string, name: string, entityId = "tordek"): NewEntry => ({
  ...common,
  kind: "FactAsserted",
  entryId,
  entityId,
  factType: "character.name",
  factTypeVersion: 1,
  effect: { name },
});

const retracted = (entryId: string, supersedes: string[]): NewEntry => ({
  ...common,
  kind: "FactRetracted",
  entryId,
  entityId: "tordek",
  effect: { supersedes },
});

const result: AppendBatchResult = {
  entries: [{ entryId: "a", position: 1 }],
  versions: { tordek: 1 },
  created: { hero: "tordek" },
};

const ids = (entries: { entryId: string }[]) => entries.map((entry) => entry.entryId);

export function describeEventLogContract(name: string, createStorage: () => LogStorage): void {
  describe(`${name} (EventLog contract)`, () => {
    let storage: LogStorage;
    let log: EventLog;

    const append = (key: string, ...entries: NewEntry[]) =>
      log.transact((tx) => tx.append(batch(key), entries));

    beforeEach(async () => {
      storage = createStorage();
      log = await storage.open();
    });
    afterEach(async () => {
      await log.close();
      await storage.dispose();
    });

    it("returns an entry with everything it was recorded with", async () => {
      const entry: NewEntry = {
        ...common,
        kind: "FactAsserted",
        entryId: "a",
        entityId: "tordek",
        factType: "character.lifecycle",
        factTypeVersion: 1,
        effect: { status: "DEAD" },
        detail: { reason: "Poisoned." },
        detailVisibility: "GM_ONLY",
        veracity: "RUMOR",
        llmInvolved: true,
        effectiveFrom: "2027-01-16",
      };
      const by = batch("k", {
        actor: { userId: "gm-1", tier: "GM" },
        source: { type: "GM_ACTION" },
      });

      const [stored] = await log.transact((tx) => tx.append(by, [entry]));

      expect(stored).toEqual({
        ...entry,
        position: expect.any(Number),
        actor: by.actor,
        source: by.source,
        recordedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
        supersededBy: null,
      });
      expect(await log.readEntity("tordek")).toEqual([stored]);
    });

    it("keeps the name of the workflow, report or import a batch came from", async () => {
      await append("k", created("a"));

      const [entry] = await log.readEntity("tordek");

      expect(entry?.source).toEqual({ type: "APP_WORKFLOW", ref: "create-character" });
    });

    it("gives later entries higher positions, within a batch and across batches", async () => {
      await append("k1", created("a"), named("b", "Tordek"));
      await append("k2", named("c", "Tordek Ironhand"));

      const entries = await log.readEntity("tordek");
      const positions = entries.map((entry) => entry.position);

      expect(ids(entries)).toEqual(["a", "b", "c"]);
      expect(positions).toEqual([...new Set(positions)].sort((x, y) => x - y));
    });

    it("reads one entity's entries, or those of every entity of a type", async () => {
      const place: NewEntry = { ...created("c", "ford"), entityType: "location" };
      await append("k", created("a"), created("b", "rogar"), place, named("d", "Tordek"));

      expect(ids(await log.readEntity("tordek"))).toEqual(["a", "d"]);
      expect(ids(await log.readEntitiesOfType("character"))).toEqual(["a", "b", "d"]);
      expect(ids(await log.readEntitiesOfType("location"))).toEqual(["c"]);
      expect(await log.readEntity("nobody")).toEqual([]);
    });

    it("lets a transaction read what it has written", async () => {
      const seen = await log.transact(async (tx) => {
        await tx.append(batch("k"), [created("a")]);
        return {
          entity: ids(await tx.readEntity("tordek")),
          entry: (await tx.readEntry("a"))?.entityId,
          missing: await tx.readEntry("nothing"),
        };
      });

      expect(seen).toEqual({ entity: ["a"], entry: "tordek", missing: null });
    });

    it("leaves no trace of a transaction that fails, and carries on after it", async () => {
      const failing = log.transact(async (tx) => {
        await tx.append(batch("k"), [created("a")]);
        throw new Error("changed my mind");
      });

      await expect(failing).rejects.toThrow("changed my mind");
      expect(await log.readEntity("tordek")).toEqual([]);
      expect(await log.transact((tx) => tx.findBatch("k"))).toBeNull();
      await append("k", created("a"));
      expect(ids(await log.readEntity("tordek"))).toEqual(["a"]);
    });

    it("records none of a batch when one entry is refused", async () => {
      await append("k1", created("a"));

      await expect(append("k2", named("b", "Tordek"), created("c"))).rejects.toThrow();

      expect(ids(await log.readEntity("tordek"))).toEqual(["a"]);
    });

    it("never interleaves transactions, or shows a read half of one", async () => {
      const events: string[] = [];
      const slow = (key: string, entity: string) =>
        log.transact(async (tx) => {
          events.push(`${key} starts`);
          await tx.append(batch(`${key}-1`), [created(`${key}-a`, entity)]);
          await setImmediate();
          await tx.append(batch(`${key}-2`), [named(`${key}-b`, "Name", entity)]);
          await setImmediate();
          events.push(`${key} ends`);
        });

      const first = slow("one", "tordek");
      const during = log.readEntity("tordek");
      const second = slow("two", "rogar");
      await Promise.all([first, second]);

      expect(events).toEqual(["one starts", "one ends", "two starts", "two ends"]);
      expect([0, 2]).toContain((await during).length);
      expect(ids(await log.readEntity("rogar"))).toEqual(["two-a", "two-b"]);
    });

    it("refuses to use a transaction that is over", async () => {
      const escaped = await log.transact(async (tx) => ({ tx }));

      await expect(escaped.tx.append(batch("late"), [created("a")])).rejects.toThrow(/over/);
      expect(await log.readEntity("tordek")).toEqual([]);
    });

    it("finds a batch by its key, with its result once saved", async () => {
      await log.transact(async (tx) => {
        await tx.append(batch("k"), [created("a")]);
        expect(await tx.findBatch("k")).toEqual({ requestHash: "hash-of-k", result: null });
        await tx.saveResult("k", result);
      });

      expect(await log.transact((tx) => tx.findBatch("k"))).toEqual({
        requestHash: "hash-of-k",
        result,
      });
      expect(await log.transact((tx) => tx.findBatch("other"))).toBeNull();
    });

    it("saves a result once, and only for a batch it has", async () => {
      await append("k", created("a"));
      await log.transact((tx) => tx.saveResult("k", result));

      await expect(log.transact((tx) => tx.saveResult("k", result))).rejects.toThrow();
      await expect(log.transact((tx) => tx.saveResult("other", result))).rejects.toThrow();
    });

    it("stores an idempotency key once", async () => {
      await append("k", created("a"));

      await expect(append("k", created("b", "rogar"))).rejects.toThrow();
      expect(await log.readEntity("rogar")).toEqual([]);
    });

    it("creates an entity once", async () => {
      await append("k1", created("a"));

      await expect(append("k2", created("b"))).rejects.toThrow();
    });

    it("marks what a retraction supersedes, and nothing else", async () => {
      await append("k1", created("a"), named("b", "Tordek"), named("c", "Tordek Ironhand"));
      await append("k2", retracted("d", ["c"]));

      const superseded = (await log.readEntity("tordek")).map((entry) => entry.supersededBy);

      expect(superseded).toEqual([null, null, "d", null]);
    });

    it("supersedes an entry once, and only one it has", async () => {
      await append("k1", created("a"), named("b", "Tordek"));
      await append("k2", retracted("c", ["b"]));

      await expect(append("k3", retracted("d", ["b"]))).rejects.toThrow();
      await expect(append("k4", retracted("e", ["nothing"]))).rejects.toThrow();
      expect(ids(await log.readEntity("tordek"))).toEqual(["a", "b", "c"]);
    });

    it("gives every entry in a batch the same recorded time", async () => {
      await append("k", created("a"), named("b", "Tordek"));

      const times = new Set((await log.readEntity("tordek")).map((entry) => entry.recordedAt));

      expect(times.size).toBe(1);
    });

    it("never records a time earlier than the batch before, even once reopened", async () => {
      const at = (time: string) => () => new Date(time);
      const reopen = async (now: () => Date) => {
        await log.close();
        log = await storage.open(now);
      };

      await reopen(at("2026-12-28T12:00:00.000Z"));
      await append("k1", created("a"));
      await reopen(at("2026-12-28T11:00:00.000Z"));
      await append("k2", named("b", "Tordek"));
      await reopen(at("2026-12-28T13:00:00.000Z"));
      await append("k3", named("c", "Tordek Ironhand"));

      expect((await log.readEntity("tordek")).map((entry) => entry.recordedAt)).toEqual([
        "2026-12-28T12:00:00.000Z",
        "2026-12-28T12:00:00.000Z",
        "2026-12-28T13:00:00.000Z",
      ]);
    });

    it("keeps everything when closed and reopened", async () => {
      await append("k1", created("a"), named("b", "Tordek"));
      await append("k2", retracted("c", ["b"]));
      await log.transact((tx) => tx.saveResult("k1", result));
      const before = await log.readEntity("tordek");

      await log.close();
      log = await storage.open();

      expect(await log.readEntity("tordek")).toEqual(before);
      expect((await log.transact((tx) => tx.findBatch("k1")))?.result).toEqual(result);
      const [next] = await append("k3", named("d", "Tordek"));
      expect(next?.position).toBeGreaterThan(before.at(-1)?.position ?? Infinity);
    });
  });
}
