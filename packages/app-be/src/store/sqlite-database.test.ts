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

  it("upgrades a database written before travel duration existed", () => {
    // Migration 4 is the first ALTER TABLE, so this is the first time an
    // existing database has had to grow a column. A row written at version 3
    // has no travel duration; it must come back as the two-week default rather
    // than NULL, and the campaign already there must survive.
    const dir = mkdtempSync(join(tmpdir(), "app-db-upgrade-"));
    const path = join(dir, "app.db");
    try {
      const old = new DatabaseSync(path);
      // A real version-3 database has everything migrations 1-3 made, so the
      // fixture has to as well: migration 5 alters character_commitments, and
      // a fixture holding only `campaigns` would fail for the wrong reason.
      old.exec(`
        CREATE TABLE character_commitments (
          id                 TEXT PRIMARY KEY,
          character_id       TEXT NOT NULL,
          type               TEXT NOT NULL,
          start_date         TEXT NOT NULL,
          end_date           TEXT NOT NULL,
          effective_end_date TEXT,
          status             TEXT NOT NULL,
          location_id        TEXT,
          description        TEXT,
          source_type        TEXT,
          source_id          TEXT,
          activity_data      TEXT
        );
        CREATE TABLE campaigns (
          id                                  TEXT PRIMARY KEY,
          name                                TEXT NOT NULL,
          game_system                         TEXT NOT NULL,
          timezone                            TEXT NOT NULL,
          max_roster_size                     INTEGER NOT NULL,
          activation_policy                   TEXT NOT NULL,
          max_activities_between_expeditions  INTEGER NOT NULL,
          created_seq                         INTEGER NOT NULL
        );
        INSERT INTO campaigns VALUES
          ('western-reaches', 'Western Reaches', 'shadowdark', 'America/Chicago', 3, 'AUTOMATIC', 1, 1);
        PRAGMA user_version = 3;
      `);
      old.close();

      const db = openAppDatabase(path);
      const row = db
        .prepare("SELECT name, travel_duration_days FROM campaigns WHERE id = ?")
        .get("western-reaches") as { name: string; travel_duration_days: number };

      expect(row.name).toBe("Western Reaches");
      expect(row.travel_duration_days).toBe(14);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("gives an existing campaign the downtime types the code used to hard-code", () => {
    // Migration 6 turns the fixed list into configuration (app ADR 007). A
    // campaign that already existed must keep offering the same five, or an
    // upgrade silently takes activities away from a live campaign.
    const dir = mkdtempSync(join(tmpdir(), "app-db-test-"));
    const path = join(dir, "app.db");
    try {
      const old = new DatabaseSync(path);
      old.exec(`
        CREATE TABLE character_commitments (
          id                 TEXT PRIMARY KEY,
          character_id       TEXT NOT NULL,
          type               TEXT NOT NULL,
          start_date         TEXT NOT NULL,
          end_date           TEXT NOT NULL,
          effective_end_date TEXT,
          status             TEXT NOT NULL,
          location_id        TEXT,
          description        TEXT,
          source_type        TEXT,
          source_id          TEXT,
          activity_data      TEXT
        );
        CREATE TABLE campaigns (
          id                                  TEXT PRIMARY KEY,
          name                                TEXT NOT NULL,
          game_system                         TEXT NOT NULL,
          timezone                            TEXT NOT NULL,
          max_roster_size                     INTEGER NOT NULL,
          activation_policy                   TEXT NOT NULL,
          max_activities_between_expeditions  INTEGER NOT NULL,
          created_seq                         INTEGER NOT NULL
        );
        INSERT INTO campaigns VALUES
          ('western-reaches', 'Western Reaches', 'shadowdark', 'America/Chicago', 3, 'AUTOMATIC', 1, 1);
        PRAGMA user_version = 3;
      `);
      old.close();

      const db = openAppDatabase(path);
      const rows = db
        .prepare(
          "SELECT id, uses_allowance, fields_json FROM campaign_downtime_types WHERE campaign_id = ? ORDER BY position",
        )
        .all("western-reaches") as unknown as Array<{
        id: string;
        uses_allowance: number;
        fields_json: string;
      }>;

      expect(rows.map((row) => row.id)).toEqual([
        "CAROUSING",
        "CRAFTING",
        "TRAINING",
        "RECOVERY",
        "OTHER",
      ]);
      expect(rows.every((row) => row.uses_allowance === 1)).toBe(true);
      expect(JSON.parse(rows[1]?.fields_json ?? "[]")).toEqual([
        { key: "what", label: "What is being made", required: false },
      ]);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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
