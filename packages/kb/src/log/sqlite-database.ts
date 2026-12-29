import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** SQLite's name for a database that lives only in memory. */
export const IN_MEMORY = ":memory:";

/** Make the database itself refuse to rewrite history, whatever the code does. */
const appendOnly = (table: string): string => `
  CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table}
    BEGIN SELECT RAISE(ABORT, '${table} is append-only'); END;
  CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table}
    BEGIN SELECT RAISE(ABORT, '${table} is append-only'); END;`;

/**
 * Schema changes, in order; `user_version` records the last one applied. Append
 * new ones, and never edit one that has shipped. doc/kb/SPECS.md, Database
 * schema, describes the result.
 */
const MIGRATIONS: readonly string[] = [
  // 1: the log.
  `CREATE TABLE batches (
     batch_id         INTEGER PRIMARY KEY AUTOINCREMENT,
     idempotency_key  TEXT NOT NULL UNIQUE,
     request_hash     TEXT NOT NULL,
     actor_user_id    TEXT NOT NULL,
     actor_tier       TEXT NOT NULL,
     source_type      TEXT NOT NULL,
     source_ref       TEXT,
     recorded_at      TEXT NOT NULL
   );
   CREATE TABLE batch_results (
     batch_id  INTEGER PRIMARY KEY REFERENCES batches (batch_id),
     result    TEXT NOT NULL
   );
   CREATE TABLE entries (
     position           INTEGER PRIMARY KEY AUTOINCREMENT,
     entry_id           TEXT NOT NULL UNIQUE,
     batch_id           INTEGER NOT NULL REFERENCES batches (batch_id),
     kind               TEXT NOT NULL CHECK (kind IN ('EntityCreated', 'FactAsserted', 'FactRetracted')),
     entity_id          TEXT NOT NULL,
     entity_type        TEXT NOT NULL,
     fact_type          TEXT,
     fact_type_version  INTEGER,
     effect             TEXT NOT NULL,
     detail             TEXT,
     effect_visibility  TEXT NOT NULL,
     detail_visibility  TEXT NOT NULL,
     veracity           TEXT NOT NULL,
     llm_involved       INTEGER NOT NULL DEFAULT 0,
     effective_from     TEXT,
     CHECK ((kind = 'FactAsserted') = (fact_type IS NOT NULL)),
     CHECK ((kind = 'FactAsserted') = (fact_type_version IS NOT NULL))
   );
   CREATE INDEX entries_by_entity ON entries (entity_id, position);
   CREATE INDEX entries_by_type ON entries (entity_type, position);
   CREATE UNIQUE INDEX one_creation_per_entity ON entries (entity_id) WHERE kind = 'EntityCreated';
   CREATE TABLE supersessions (
     superseded_position  INTEGER PRIMARY KEY REFERENCES entries (position),
     retraction_position  INTEGER NOT NULL REFERENCES entries (position)
   );
   ${["batches", "batch_results", "entries", "supersessions"].map(appendOnly).join("\n")}`,
];

/** Open the KB's database, creating it if needed, and bring its schema up to date. */
export function openKbDatabase(path: string): DatabaseSync {
  if (path !== IN_MEMORY) mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    migrate(db, path);
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

function migrate(db: DatabaseSync, path: string): void {
  const { user_version: version } = db.prepare("PRAGMA user_version").get() as {
    user_version: number;
  };
  if (version > MIGRATIONS.length) {
    throw new Error(
      `${path} has schema version ${version}, newer than this code's ${MIGRATIONS.length}. ` +
        "Update the code before opening it.",
    );
  }
  MIGRATIONS.slice(version).forEach((sql, index) => {
    db.exec("BEGIN");
    try {
      db.exec(sql);
      db.exec(`PRAGMA user_version = ${version + index + 1}`);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  });
}
