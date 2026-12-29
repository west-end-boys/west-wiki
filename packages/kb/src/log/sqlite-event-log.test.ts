import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { describeEventLogContract } from "./event-log.contract.js";
import { openSqliteEventLog } from "./sqlite-event-log.js";

const NEWER_THAN_ANY_MIGRATION = 999;

const temporaryDirectory = () => mkdtempSync(join(tmpdir(), "kb-log-"));

describeEventLogContract("SqliteEventLog", () => {
  const directory = temporaryDirectory();
  return {
    open: async (now) => openSqliteEventLog(join(directory, "kb.db"), { now }),
    dispose: async () => rmSync(directory, { recursive: true, force: true }),
  };
});

describe("openSqliteEventLog", () => {
  let directory: string;
  let path: string;

  beforeEach(() => {
    directory = temporaryDirectory();
    path = join(directory, "nested", "kb.db");
  });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  it("creates the file's directory if it is missing", async () => {
    await openSqliteEventLog(path).close();

    expect(() => new DatabaseSync(path, { readOnly: true }).close()).not.toThrow();
  });

  it("refuses a database newer than its code, and leaves it alone", async () => {
    await openSqliteEventLog(path).close();
    const newer = new DatabaseSync(path);
    newer.exec(`PRAGMA user_version = ${NEWER_THAN_ANY_MIGRATION}`);
    newer.close();

    expect(() => openSqliteEventLog(path)).toThrow(/schema version 999/);
  });

  it("refuses, in the database itself, to change or delete anything recorded", async () => {
    const log = openSqliteEventLog(path);
    const base = {
      entityId: "tordek",
      entityType: "character",
      effectVisibility: "PUBLIC",
      detailVisibility: "PUBLIC",
      veracity: "CANON",
      llmInvolved: false,
    } as const;
    await log.transact(async (tx) => {
      await tx.append(
        {
          idempotencyKey: "k",
          requestHash: "h",
          actor: { userId: "u", tier: "GM" },
          source: { type: "GM_ACTION" },
        },
        [
          {
            ...base,
            kind: "FactAsserted",
            entryId: "a",
            factType: "character.name",
            factTypeVersion: 1,
            effect: { name: "Tordek" },
          },
          { ...base, kind: "FactRetracted", entryId: "b", effect: { supersedes: ["a"] } },
        ],
      );
      await tx.saveResult("k", { entries: [], versions: {}, created: {} });
    });
    await log.close();

    const db = new DatabaseSync(path);
    // Foreign keys off, so only the triggers can be what refuses.
    db.exec("PRAGMA foreign_keys = OFF");
    for (const [table, column] of [
      ["batches", "request_hash"],
      ["batch_results", "result"],
      ["entries", "effect"],
      ["supersessions", "retraction_position"],
    ]) {
      expect(() => db.exec(`UPDATE ${table} SET ${column} = ${column}`), table).toThrow(/append-only/);
      expect(() => db.exec(`DELETE FROM ${table}`), table).toThrow(/append-only/);
    }
    db.close();
  });
});
