import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import type {
  CharacterCommitment,
  CharacterCommitmentStatus,
  CharacterCommitmentType,
  CharacterId,
  CommitmentId,
} from "../index.js";
import type {
  CharacterCommitmentStore,
  CreateCharacterCommitmentInput,
} from "./character-commitment-store.js";

/** A row of `character_commitments` as SQLite returns it. */
interface CommitmentRow {
  id: string;
  character_id: string;
  type: string;
  start_date: string;
  end_date: string;
  effective_end_date: string | null;
  status: string;
  location_id: string | null;
  description: string | null;
  source_type: string | null;
  source_id: string | null;
  activity_data: string | null;
}

const COLUMNS =
  "id, character_id, type, start_date, end_date, effective_end_date, status, " +
  "location_id, description, source_type, source_id, activity_data";

/**
 * CharacterCommitmentStore backed by SQLite (app ADR 008). Ids are random
 * UUIDs, so they are never reused, even across restarts. Each method is a
 * single statement, so every write is atomic.
 */
export class SqliteCharacterCommitmentStore implements CharacterCommitmentStore {
  constructor(private readonly db: DatabaseSync) {}

  async createCommitment(input: CreateCharacterCommitmentInput): Promise<CharacterCommitment> {
    const commitment: CharacterCommitment = { id: randomUUID(), ...structuredClone(input) };
    this.db
      .prepare(`INSERT INTO character_commitments (${COLUMNS}) VALUES (${placeholders()})`)
      .run(...toValues(commitment));
    return structuredClone(commitment);
  }

  async getCommitment(commitmentId: CommitmentId): Promise<CharacterCommitment | null> {
    const row = this.db
      .prepare(`SELECT ${COLUMNS} FROM character_commitments WHERE id = ?`)
      .get(commitmentId) as CommitmentRow | undefined;
    return row ? fromRow(row) : null;
  }

  async listCommitmentsForCharacter(characterId: CharacterId): Promise<CharacterCommitment[]> {
    const rows = this.db
      .prepare(
        `SELECT ${COLUMNS} FROM character_commitments WHERE character_id = ? ORDER BY start_date, id`,
      )
      .all(characterId) as unknown as CommitmentRow[];
    return rows.map(fromRow);
  }

  async listTravelAwaitingArrival(characterId: CharacterId): Promise<CharacterCommitment[]> {
    const rows = this.db
      .prepare(
        `SELECT ${COLUMNS} FROM character_commitments ` +
          "WHERE character_id = ? AND type = 'TRAVEL' AND travel_arrived_at IS NULL " +
          "ORDER BY start_date, id",
      )
      .all(characterId) as unknown as CommitmentRow[];
    return rows.map(fromRow);
  }

  async recordTravelArrival(commitmentId: CommitmentId): Promise<void> {
    // Only sets the marker when it is still unset, so a repeat is a no-op
    // rather than a rewrite - but an unknown id must still be an error, which
    // `changes` alone cannot distinguish from an already-marked row.
    const existing = this.db
      .prepare("SELECT travel_arrived_at FROM character_commitments WHERE id = ?")
      .get(commitmentId) as { travel_arrived_at: string | null } | undefined;
    if (!existing) {
      throw new Error(`Unknown commitment ${commitmentId}`);
    }
    if (existing.travel_arrived_at !== null) return;

    this.db
      .prepare("UPDATE character_commitments SET travel_arrived_at = ? WHERE id = ?")
      .run(new Date().toISOString(), commitmentId);
  }

  async updateCommitment(commitment: CharacterCommitment): Promise<CharacterCommitment> {
    // Every column but the id is assigned; the id selects the row.
    const assignments = COLUMNS.split(", ")
      .slice(1)
      .map((column) => `${column} = ?`)
      .join(", ");
    const result = this.db
      .prepare(`UPDATE character_commitments SET ${assignments} WHERE id = ?`)
      .run(...toValues(commitment).slice(1), commitment.id);
    if (result.changes === 0) {
      throw new Error(`Unknown commitment ${commitment.id}`);
    }
    return structuredClone(commitment);
  }
}

function placeholders(): string {
  return COLUMNS.split(", ")
    .map(() => "?")
    .join(", ");
}

/** The commitment's values, in COLUMNS order; absent optional fields become NULL. */
function toValues(c: CharacterCommitment): Array<string | null> {
  return [
    c.id,
    c.characterId,
    c.type,
    c.startDate,
    c.endDate,
    c.effectiveEndDate ?? null,
    c.status,
    c.locationId ?? null,
    c.description ?? null,
    c.sourceType ?? null,
    c.sourceId ?? null,
    c.activityData === undefined ? null : JSON.stringify(c.activityData),
  ];
}

/** A row as a commitment; NULL columns are left out rather than set to undefined. */
function fromRow(row: CommitmentRow): CharacterCommitment {
  const commitment: CharacterCommitment = {
    id: row.id,
    characterId: row.character_id,
    type: row.type as CharacterCommitmentType,
    startDate: row.start_date,
    endDate: row.end_date,
    status: row.status as CharacterCommitmentStatus,
  };
  if (row.effective_end_date !== null) commitment.effectiveEndDate = row.effective_end_date;
  if (row.location_id !== null) commitment.locationId = row.location_id;
  if (row.description !== null) commitment.description = row.description;
  if (row.source_type !== null) commitment.sourceType = row.source_type;
  if (row.source_id !== null) commitment.sourceId = row.source_id;
  if (row.activity_data !== null) {
    commitment.activityData = JSON.parse(row.activity_data) as Record<string, unknown>;
  }
  return commitment;
}
