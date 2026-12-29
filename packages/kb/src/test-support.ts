/** Shared by the KB's tests: a KB over an in-memory log, and short ways to write to it. */
import type {
  Actor,
  AppendBatchResult,
  EntityId,
  EntryId,
  ReadContext,
  Rejection,
  SourceType,
  VisibilityLevel,
} from "@west-wiki/contract";

import { appendBatch } from "./append/append-batch.js";
import { BatchRejectedError } from "./append/batch-rejected-error.js";
import type { EventLog } from "./log/event-log.js";
import { openSqliteEventLog } from "./log/sqlite-event-log.js";

type Loose = Record<string, unknown>;

export const PLAYER: Actor = { userId: "player-1", tier: "PLAYER" };
export const OTHER_PLAYER: Actor = { userId: "player-2", tier: "PLAYER" };
export const GM: Actor = { userId: "gm-1", tier: "GM" };
export const ADMINISTRATOR: Actor = { userId: "admin-1", tier: "ADMINISTRATOR" };

export const as = (actor: Actor): ReadContext => ({ kind: "viewer", ...actor });
export const ANONYMOUS: ReadContext = { kind: "viewer", tier: "ANONYMOUS" };
export const SYSTEM: ReadContext = { kind: "system" };

/** Entries are loosely typed so that tests can send bad ones. */
export const fact = (id: EntityId, factType: string, effect: Loose, more: Loose = {}): Loose => ({
  kind: "FactAsserted",
  subject: { id },
  factType,
  factTypeVersion: 1,
  effect,
  ...more,
});
export const retraction = (id: EntityId, ...supersedes: EntryId[]): Loose => ({
  kind: "FactRetracted",
  subject: { id },
  supersedes,
});
export const place = (
  entityType: "location" | "region",
  entityId: EntityId,
  discoverability: VisibilityLevel = "PUBLIC",
): Loose => ({ kind: "EntityCreated", entityType, entityId, discoverability });

export interface Write {
  by: Actor;
  source: SourceType;
  entries: Loose[];
  expectedVersions?: Record<EntityId, number>;
  idempotencyKey?: string;
}

const TAKES_REF: readonly SourceType[] = ["APP_WORKFLOW", "EXPEDITION_REPORT", "IMPORT"];

export class TestKb {
  readonly log: EventLog = openSqliteEventLog(":memory:");
  private batches = 0;

  async append({ by, source, ...rest }: Write): Promise<AppendBatchResult> {
    const { result } = await appendBatch(this.log, {
      idempotencyKey: `batch-${this.batches++}`,
      actor: by,
      source: TAKES_REF.includes(source) ? { type: source, ref: "test" } : { type: source },
      ...rest,
    });
    return result;
  }

  /** Append entries and return their ids. */
  async record(by: Actor, source: SourceType, ...entries: Loose[]): Promise<EntryId[]> {
    const { entries: recorded } = await this.append({ by, source, entries });
    return recorded.map(({ entryId }) => entryId);
  }

  /** Why a write is refused. Fails if it is not. */
  async rejection(write: Write): Promise<Rejection> {
    const error: unknown = await this.append(write).then(
      () => new Error("The batch was recorded"),
      (reason: unknown) => reason,
    );
    if (error instanceof BatchRejectedError) return error.rejection;
    throw error;
  }

  /** Create PLAYER's character, named Tordek. */
  async createCharacter(discoverability: VisibilityLevel = "CAMPAIGN"): Promise<EntityId> {
    const { created } = await this.append({
      by: PLAYER,
      source: "APP_WORKFLOW",
      entries: [
        {
          kind: "EntityCreated",
          entityType: "character",
          localRef: "it",
          ownerUserId: PLAYER.userId,
          campaignId: "western-reaches",
          gameSystem: "shadowdark",
          discoverability,
        },
        { ...fact("", "character.name", { name: "Tordek" }), subject: { localRef: "it" } },
      ],
    });
    return created.it ?? "";
  }
}
