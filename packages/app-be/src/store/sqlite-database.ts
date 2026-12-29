import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** SQLite's name for a database that lives only in memory. */
const IN_MEMORY = ":memory:";

/**
 * Schema changes, in order. Migration N brings the database to schema version
 * N; SQLite's `user_version` records the last one applied
 * (doc/app-be/adr/008-sqlite-for-application-records.md). Append new
 * migrations; never edit or reorder one that has shipped, because existing
 * databases have already run it.
 */
const MIGRATIONS: readonly string[] = [
  // 1: character commitments.
  `CREATE TABLE character_commitments (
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
   CREATE INDEX character_commitments_by_character ON character_commitments (character_id);`,

  // 2: campaign configuration, users and campaign memberships.
  `CREATE TABLE campaigns (
     id                                  TEXT PRIMARY KEY,
     name                                TEXT NOT NULL,
     game_system                         TEXT NOT NULL,
     timezone                            TEXT NOT NULL,
     max_roster_size                     INTEGER NOT NULL,
     activation_policy                   TEXT NOT NULL,
     max_activities_between_expeditions  INTEGER NOT NULL,
     created_seq                         INTEGER NOT NULL
   );
   CREATE TABLE users (
     id             TEXT PRIMARY KEY,
     email          TEXT NOT NULL UNIQUE,
     password_hash  TEXT NOT NULL,
     created_at     TEXT NOT NULL
   );
   CREATE TABLE campaign_memberships (
     user_id      TEXT NOT NULL,
     campaign_id  TEXT NOT NULL,
     role         TEXT NOT NULL,
     status       TEXT NOT NULL,
     PRIMARY KEY (user_id, campaign_id)
   );`,

  // 3: where a new character may be activated - campaign configuration (ADR 005).
  `CREATE TABLE campaign_starting_locations (
     campaign_id  TEXT NOT NULL,
     location_id  TEXT NOT NULL,
     position     INTEGER NOT NULL,
     PRIMARY KEY (campaign_id, location_id)
   );`,

  // 4: how long travel between settlements takes - campaign configuration
  // (ADR 005 places affordances on the application side). Existing rows take
  // the two-week default rather than NULL, so the column can be NOT NULL and
  // no reader has to handle its absence.
  `ALTER TABLE campaigns ADD COLUMN travel_duration_days INTEGER NOT NULL DEFAULT 14;`,

  // 5: when a trip's destination was asserted to the knowledge base. NULL means
  // not yet, which is every row that already exists - correct, because nothing
  // before this migration ever asserted one.
  `ALTER TABLE character_commitments ADD COLUMN travel_arrived_at TEXT;`,

  // 6: downtime activities as campaign configuration rather than a list in
  // code (app ADR 007). `fields` is JSON because it is a small list read and
  // written whole, the same reasoning as character_commitments.activity_data.
  // Existing campaigns are seeded with the five the code used to hard-code, so
  // no campaign loses an activity it already offered.
  `CREATE TABLE campaign_downtime_types (
     campaign_id     TEXT NOT NULL,
     id              TEXT NOT NULL,
     name            TEXT NOT NULL,
     description     TEXT NOT NULL,
     uses_allowance  INTEGER NOT NULL,
     withdrawn       INTEGER NOT NULL DEFAULT 0,
     fields_json     TEXT NOT NULL,
     position        INTEGER NOT NULL,
     PRIMARY KEY (campaign_id, id)
   );
   INSERT INTO campaign_downtime_types
     (campaign_id, id, name, description, uses_allowance, withdrawn, fields_json, position)
   SELECT c.id, t.id, t.name, t.description, 1, 0, t.fields_json, t.position
   FROM campaigns c
   CROSS JOIN (
     SELECT 'CAROUSING' AS id, 'Carousing' AS name,
            'Spending treasure in town for experience.' AS description,
            '[]' AS fields_json, 0 AS position
     UNION ALL SELECT 'CRAFTING', 'Crafting', 'Making something over several days.',
            '[{"key":"what","label":"What is being made","required":false}]', 1
     UNION ALL SELECT 'TRAINING', 'Training', 'Practising a skill or craft.',
            '[{"key":"what","label":"What is being trained","required":false}]', 2
     UNION ALL SELECT 'RECOVERY', 'Recovery', 'Resting to recover from injury.',
            '[]', 3
     UNION ALL SELECT 'OTHER', 'Other', 'Anything the campaign has not configured yet.',
            '[{"key":"what","label":"What the character is doing","required":false}]', 4
   ) t;`,
];

/**
 * Open the application's database at `path` (":memory:" for a throwaway one)
 * and bring its schema up to date. Each migration runs in its own
 * transaction together with the version bump, so a failure leaves the
 * database at the last complete version.
 */
export function openAppDatabase(path: string): DatabaseSync {
  if (path !== IN_MEMORY) mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  const version = schemaVersion(db);
  if (version > MIGRATIONS.length) {
    // An older checkout must not run against, or migrate, data a newer one wrote.
    db.close();
    throw new Error(
      `${path} has schema version ${version}, newer than this code's ${MIGRATIONS.length}. ` +
        "Update the code before opening it.",
    );
  }
  for (let next = version + 1; next <= MIGRATIONS.length; next++) {
    const sql = MIGRATIONS[next - 1] as string;
    db.exec("BEGIN");
    try {
      db.exec(sql);
      db.exec(`PRAGMA user_version = ${next}`);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  return db;
}

function schemaVersion(db: DatabaseSync): number {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  return row.user_version;
}
