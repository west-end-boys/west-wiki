import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import type {
  ActivationPolicy,
  CampaignId,
  CampaignMembership,
  CampaignView,
  DowntimeType,
  LocationId,
  MembershipRole,
  MembershipStatus,
  User,
  UserId,
} from "../index.js";
import type {
  CampaignStore,
  CreateCampaignInput,
  CreateMembershipInput,
  CreateUserInput,
} from "./campaign-store.js";

interface CampaignRow {
  id: string;
  name: string;
  game_system: string;
  timezone: string;
  max_roster_size: number;
  activation_policy: string;
  max_activities_between_expeditions: number;
  travel_duration_days: number;
}

interface UserRow {
  id: string;
  email: string;
  created_at: string;
}

interface MembershipRow {
  user_id: string;
  campaign_id: string;
  role: string;
  status: string;
}

const CAMPAIGN_COLUMNS =
  "id, name, game_system, timezone, max_roster_size, activation_policy, " +
  "max_activities_between_expeditions, travel_duration_days";

/**
 * CampaignStore backed by SQLite (app ADR 008): campaign configuration, users,
 * password hashes and campaign memberships. Ids are random UUIDs, so they are
 * never reused. Each method is a single statement, so every write is atomic.
 */
export class SqliteCampaignStore implements CampaignStore {
  constructor(private readonly db: DatabaseSync) {}

  async createCampaign(input: CreateCampaignInput): Promise<CampaignView> {
    const campaign: CampaignView = { id: randomUUID(), ...structuredClone(input) };
    this.insertCampaign(campaign);
    return structuredClone(campaign);
  }

  /**
   * Store a campaign under the id it already has, for seeding: the dev
   * campaign's id is referenced by KB characters, so createCampaign's fresh id
   * would not do. Not part of CampaignStore.
   */
  async importCampaign(campaign: CampaignView): Promise<void> {
    this.insertCampaign(campaign);
  }

  /**
   * The deployment's campaign. The app assumes one per deployment, so this is
   * the most recently created, matching the in-memory store, which replaces it.
   */
  async getCampaign(): Promise<CampaignView | null> {
    const row = this.db
      .prepare(`SELECT ${CAMPAIGN_COLUMNS} FROM campaigns ORDER BY created_seq DESC LIMIT 1`)
      .get() as CampaignRow | undefined;
    return row ? this.campaignFromRow(row) : null;
  }

  /** Settings and starting locations change together, in one transaction (app ADR 008). */
  async updateCampaign(campaign: CampaignView): Promise<CampaignView> {
    this.inTransaction(() => {
      const result = this.db
        .prepare(
          "UPDATE campaigns SET name = ?, game_system = ?, timezone = ?, max_roster_size = ?, " +
            "activation_policy = ?, max_activities_between_expeditions = ?, " +
            "travel_duration_days = ? WHERE id = ?",
        )
        .run(
          campaign.name,
          campaign.gameSystem,
          campaign.timezone,
          campaign.characterRules.maxRosterSize,
          campaign.characterRules.activationPolicy,
          campaign.downtimeRules.maxActivitiesBetweenExpeditions,
          campaign.travelRules.durationDays,
          campaign.id,
        );
      if (result.changes === 0) {
        throw new Error(`Unknown campaign ${campaign.id}`);
      }
      this.writeStartingLocations(campaign);
      this.writeDowntimeTypes(campaign);
    });
    return structuredClone(campaign);
  }

  async createUser(input: CreateUserInput): Promise<User> {
    const user: User = {
      id: randomUUID(),
      email: input.email,
      createdAt: new Date().toISOString(),
    };
    this.db
      .prepare("INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)")
      .run(user.id, user.email, input.passwordHash, user.createdAt);
    return user;
  }

  async getUser(userId: UserId): Promise<User | null> {
    const row = this.db
      .prepare("SELECT id, email, created_at FROM users WHERE id = ?")
      .get(userId) as UserRow | undefined;
    return row ? userFromRow(row) : null;
  }

  /** Exact match, as the in-memory store does. */
  async getUserByEmail(email: string): Promise<User | null> {
    const row = this.db
      .prepare("SELECT id, email, created_at FROM users WHERE email = ?")
      .get(email) as UserRow | undefined;
    return row ? userFromRow(row) : null;
  }

  async getPasswordHash(userId: UserId): Promise<string | null> {
    const row = this.db.prepare("SELECT password_hash FROM users WHERE id = ?").get(userId) as
      | { password_hash: string }
      | undefined;
    return row?.password_hash ?? null;
  }

  async setPasswordHash(userId: UserId, passwordHash: string): Promise<void> {
    const result = this.db
      .prepare("UPDATE users SET password_hash = ? WHERE id = ?")
      .run(passwordHash, userId);
    if (result.changes === 0) {
      throw new Error(`Unknown user ${userId}`);
    }
  }

  async createMembership(input: CreateMembershipInput): Promise<CampaignMembership> {
    const membership: CampaignMembership = { ...input, status: "ACTIVE" };
    this.db
      .prepare(
        "INSERT INTO campaign_memberships (user_id, campaign_id, role, status) VALUES (?, ?, ?, ?)",
      )
      .run(membership.userId, membership.campaignId, membership.role, membership.status);
    return membership;
  }

  async listMemberships(campaignId: CampaignId): Promise<CampaignMembership[]> {
    const rows = this.db
      .prepare(
        "SELECT user_id, campaign_id, role, status FROM campaign_memberships " +
          "WHERE campaign_id = ? ORDER BY user_id",
      )
      .all(campaignId) as unknown as MembershipRow[];
    return rows.map(membershipFromRow);
  }

  async getMembership(userId: UserId, campaignId: CampaignId): Promise<CampaignMembership | null> {
    const row = this.db
      .prepare(
        "SELECT user_id, campaign_id, role, status FROM campaign_memberships " +
          "WHERE user_id = ? AND campaign_id = ?",
      )
      .get(userId, campaignId) as MembershipRow | undefined;
    return row ? membershipFromRow(row) : null;
  }

  async setMembershipStatus(
    userId: UserId,
    campaignId: CampaignId,
    status: MembershipStatus,
  ): Promise<CampaignMembership> {
    const result = this.db
      .prepare("UPDATE campaign_memberships SET status = ? WHERE user_id = ? AND campaign_id = ?")
      .run(status, userId, campaignId);
    const membership = await this.getMembership(userId, campaignId);
    if (result.changes === 0 || !membership) {
      throw new Error(`Unknown membership for user ${userId} in campaign ${campaignId}`);
    }
    return membership;
  }

  /** The campaign row and its starting locations, in one transaction (app ADR 008). */
  private insertCampaign(campaign: CampaignView): void {
    this.inTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO campaigns (${CAMPAIGN_COLUMNS}, created_seq) ` +
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(created_seq), 0) + 1 FROM campaigns))",
        )
        .run(
          campaign.id,
          campaign.name,
          campaign.gameSystem,
          campaign.timezone,
          campaign.characterRules.maxRosterSize,
          campaign.characterRules.activationPolicy,
          campaign.downtimeRules.maxActivitiesBetweenExpeditions,
          campaign.travelRules.durationDays,
        );
      this.writeStartingLocations(campaign);
      this.writeDowntimeTypes(campaign);
    });
  }

  /** Replace the campaign's downtime types, keeping the configured order. */
  private writeDowntimeTypes(campaign: CampaignView): void {
    this.db.prepare("DELETE FROM campaign_downtime_types WHERE campaign_id = ?").run(campaign.id);
    const addType = this.db.prepare(
      `INSERT INTO campaign_downtime_types
         (campaign_id, id, name, description, uses_allowance, withdrawn, fields_json, position)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    campaign.downtimeRules.types.forEach((type, position) =>
      addType.run(
        campaign.id,
        type.id,
        type.name,
        type.description,
        type.usesAllowance ? 1 : 0,
        type.withdrawn ? 1 : 0,
        JSON.stringify(type.fields),
        position,
      ),
    );
  }

  private downtimeTypes(campaignId: CampaignId): DowntimeType[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, description, uses_allowance, withdrawn, fields_json
         FROM campaign_downtime_types WHERE campaign_id = ? ORDER BY position`,
      )
      .all(campaignId) as unknown as Array<{
      id: string;
      name: string;
      description: string;
      uses_allowance: number;
      withdrawn: number;
      fields_json: string;
    }>;
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      usesAllowance: row.uses_allowance === 1,
      withdrawn: row.withdrawn === 1,
      fields: JSON.parse(row.fields_json) as DowntimeType["fields"],
    }));
  }

  /** Replace the campaign's starting locations with its current list, keeping the order. */
  private writeStartingLocations(campaign: CampaignView): void {
    this.db
      .prepare("DELETE FROM campaign_starting_locations WHERE campaign_id = ?")
      .run(campaign.id);
    const addStart = this.db.prepare(
      "INSERT INTO campaign_starting_locations (campaign_id, location_id, position) VALUES (?, ?, ?)",
    );
    campaign.characterRules.startingLocationIds.forEach((locationId, position) =>
      addStart.run(campaign.id, locationId, position),
    );
  }

  /** Run `write` as one transaction: all of it is stored, or none. */
  private inTransaction(write: () => void): void {
    this.db.exec("BEGIN");
    try {
      write();
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private startingLocationIds(campaignId: CampaignId): LocationId[] {
    const rows = this.db
      .prepare(
        "SELECT location_id FROM campaign_starting_locations WHERE campaign_id = ? ORDER BY position",
      )
      .all(campaignId) as unknown as Array<{ location_id: string }>;
    return rows.map((row) => row.location_id);
  }

  private campaignFromRow(row: CampaignRow): CampaignView {
    return {
      id: row.id,
      name: row.name,
      gameSystem: row.game_system,
      timezone: row.timezone,
      characterRules: {
        maxRosterSize: row.max_roster_size,
        activationPolicy: row.activation_policy as ActivationPolicy,
        startingLocationIds: this.startingLocationIds(row.id),
      },
      downtimeRules: {
        maxActivitiesBetweenExpeditions: row.max_activities_between_expeditions,
        types: this.downtimeTypes(row.id),
      },
      travelRules: { durationDays: row.travel_duration_days },
    };
  }
}

function userFromRow(row: UserRow): User {
  return { id: row.id, email: row.email, createdAt: row.created_at };
}

function membershipFromRow(row: MembershipRow): CampaignMembership {
  return {
    userId: row.user_id,
    campaignId: row.campaign_id,
    role: row.role as MembershipRole,
    status: row.status as MembershipStatus,
  };
}
