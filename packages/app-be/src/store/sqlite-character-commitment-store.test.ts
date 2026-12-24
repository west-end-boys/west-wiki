import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { describeCharacterCommitmentStoreContract } from "./character-commitment-store.contract.js";
import { SqliteCharacterCommitmentStore } from "./sqlite-character-commitment-store.js";
import { openAppDatabase } from "./sqlite-database.js";

describeCharacterCommitmentStoreContract(
  "SqliteCharacterCommitmentStore",
  () => new SqliteCharacterCommitmentStore(openAppDatabase(":memory:")),
);

describe("SqliteCharacterCommitmentStore on a database file", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    // Close before deleting: Windows will not remove an open database file.
    for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  });

  /** A temporary database file, deleted after the test. */
  function tempDatabasePath(): string {
    const dir = mkdtempSync(join(tmpdir(), "app-db-test-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    return join(dir, "app.db");
  }

  function open(path: string) {
    const db = openAppDatabase(path);
    cleanups.push(() => db.close());
    return db;
  }

  it("keeps commitments after the database is closed and reopened", async () => {
    const path = tempDatabasePath();
    const first = open(path);
    const created = await new SqliteCharacterCommitmentStore(first).createCommitment({
      characterId: "tordek",
      type: "CRAFTING",
      startDate: "2026-11-12",
      endDate: "2026-11-18",
      status: "SCHEDULED",
      activityData: { item: "silver arrows" },
    });
    first.close();
    cleanups.pop();

    const reopened = new SqliteCharacterCommitmentStore(open(path));

    expect(await reopened.getCommitment(created.id)).toEqual(created);
    expect(await reopened.listCommitmentsForCharacter("tordek")).toEqual([created]);
  });
});
