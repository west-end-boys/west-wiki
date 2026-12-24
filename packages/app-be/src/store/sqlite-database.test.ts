import { mkdtempSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { openAppDatabase } from "./sqlite-database.js";

const NEWER_THAN_ANY_MIGRATION = 999;

describe("openAppDatabase", () => {
  it("brings a new database up to the latest schema", () => {
    const db = openAppDatabase(":memory:");

    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((row) => row.name);

    expect(tables).toEqual(
      expect.arrayContaining(["campaign_memberships", "campaigns", "character_commitments", "users"]),
    );
  });

  it("refuses a database written by a newer version of the app", () => {
    // An older checkout must not run against, or migrate, data a newer one wrote.
    const dir = mkdtempSync(join(tmpdir(), "app-db-test-"));
    const path = join(dir, "app.db");
    try {
      const newer = new DatabaseSync(path);
      newer.exec(`PRAGMA user_version = ${NEWER_THAN_ANY_MIGRATION}`);
      newer.close();

      expect(() => openAppDatabase(path)).toThrow(String(NEWER_THAN_ANY_MIGRATION));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
