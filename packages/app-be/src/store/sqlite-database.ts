import { DatabaseSync } from "node:sqlite";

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
];

/**
 * Open the application's database at `path` (":memory:" for a throwaway one)
 * and bring its schema up to date. Each migration runs in its own
 * transaction together with the version bump, so a failure leaves the
 * database at the last complete version.
 */
export function openAppDatabase(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  const version = schemaVersion(db);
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
