import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";

import {
  applyMergePatch,
  type Reference,
  type Actor,
  type FactType,
  type HistoryEntry,
  type Source,
  type VisibilityLevel,
} from "@west-wiki/contract";

import { DomainError } from "../domain/domain-error.js";
import {
  canSeeDetail,
  DEFAULT_DETAIL_VISIBILITY,
  type SeedLocation,
  visibleLocations,
} from "./stand-in-seed.js";
import type {
  CampaignView,
  CharacterCommandResult,
  CharacterDetail,
  CharacterId,
  CharacterLifecycleStatus,
  CharacterSummary,
  EventId,
  LocationSummary,
  RegionSummary,
  UserId,
} from "../index.js";
import type {
  ActivateCharacterEventInput,
  TravelCharacterEventInput,
  ActorContext,
  CreateCharacterEventInput,
  EditCharacterEventInput,
  KnowledgeBaseGateway,
  LifecycleOverrideEventInput,
  RetireCharacterEventInput,
  ViewerContext,
} from "./knowledge-base-gateway.js";

interface EntityCreatedEntry {
  kind: "EntityCreated";
  entryId: EventId;
  logPosition: number;
  entityId: CharacterId;
  entityType: "character";
  ownerUserId: UserId;
  discoverability: VisibilityLevel;
  occurredAt: string;
}

interface FactAssertedEntry {
  kind: "FactAsserted";
  entryId: EventId;
  logPosition: number;
  subjectId: CharacterId;
  factType: FactType;
  factTypeVersion: 1;
  effect: Record<string, unknown>;
  detail?: Record<string, unknown>;
  /** Absent means the fact type's default, so earlier entries need no migration. */
  detailVisibility?: VisibilityLevel;
  occurredAt: string;
}

type PersistedEntry = EntityCreatedEntry | FactAssertedEntry;

/**
 * One recorded batch.
 *
 * `actor` and `source` are the contract's own types (ADR 006): this file is
 * the KB's log rather than the wire, but the words on it are the contract's,
 * so a real KB reading it later needs no glossary. The entries are not the
 * contract's `Entry` - those describe a *request*, and these carry the ids and
 * positions the KB assigned.
 */
interface PersistedBatch {
  idempotencyKey: string;
  actor: Actor;
  source: Source;
  expectedVersions?: Record<string, number>;
  entries: PersistedEntry[];
}

const SCHEMA_VERSION = 3;

interface PersistedKnowledgeBaseFile {
  schemaVersion: typeof SCHEMA_VERSION;
  batches: PersistedBatch[];
}

interface InternalCharacterProjection extends CharacterDetail {
  discoverability: VisibilityLevel;
}

export interface FileKnowledgeBaseSeed {
  campaign: CampaignView;
  characters?: CharacterDetail[];
  locations?: SeedLocation[];
  regions?: RegionSummary[];
}

export interface FileKnowledgeBaseOptions {
  filePath: string;
  seed: FileKnowledgeBaseSeed;
  idempotencyKeyFactory?: () => string;
}

/**
 * Temporary file-backed KB adapter.
 *
 * Its storage is deliberately shaped like ADR 006's append-batch contract so
 * the persistence mechanism can later be swapped for the standalone KB service
 * without inventing a second event model.
 */
export class FileKnowledgeBaseGateway implements KnowledgeBaseGateway {
  private readonly campaign: CampaignView;
  private readonly locations: SeedLocation[];
  private readonly regions: RegionSummary[];
  private readonly filePath: string;
  private readonly idempotencyKeyFactory: () => string;
  private store: PersistedKnowledgeBaseFile;
  private readonly characters = new Map<CharacterId, InternalCharacterProjection>();

  constructor(options: FileKnowledgeBaseOptions) {
    this.campaign = structuredClone(options.seed.campaign);
    this.locations = structuredClone(
      options.seed.locations ?? [],
    );
    this.regions = structuredClone(options.seed.regions ?? []);
    this.filePath = options.filePath;
    this.idempotencyKeyFactory =
      options.idempotencyKeyFactory ?? (() => randomUUID());

    this.store = this.loadStore();
    if (this.store.batches.length === 0 && (options.seed.characters?.length ?? 0) > 0) {
      for (const character of options.seed.characters ?? []) {
        this.seedCharacter(character);
      }
    }

    this.rebuildProjections();
  }

  async listCharacters(
    ownerUserId: UserId,
    context: ViewerContext,
  ): Promise<CharacterSummary[]> {
    return [...this.characters.values()]
      .filter(
        (character) =>
          character.ownerUserId === ownerUserId &&
          this.canDiscover(character, context),
      )
      .map((character) => this.toSummary(character, context));
  }

  async getCharacter(
    characterId: CharacterId,
    context: ViewerContext,
  ): Promise<CharacterDetail | null> {
    const character = this.characters.get(characterId);
    if (!character || !this.canDiscover(character, context)) {
      return null;
    }

    return this.toViewerDetail(character, context);
  }

  async getCharacterHistory(
    characterId: CharacterId,
    context: ViewerContext,
  ): Promise<HistoryEntry[] | null> {
    const character = this.characters.get(characterId);
    if (!character || !this.canDiscover(character, context)) {
      return null;
    }

    const recorded = this.store.batches.flatMap((batch) =>
      batch.entries
        .filter(
          (entry): entry is FactAssertedEntry =>
            entry.kind === "FactAsserted" && entry.subjectId === characterId,
        )
        .map((entry) => ({ entry, batch })),
    );
    recorded.sort((a, b) => a.entry.logPosition - b.entry.logPosition);

    const lastOfType = new Map(
      recorded.map(({ entry }, index) => [entry.factType, index]),
    );
    return recorded.map(({ entry, batch }, index) => {
      // One gate for both, matching the KB's EntityView.provenanceOf: a viewer
      // who may not read an entry's detail is told that it happened and when,
      // not who recorded it or why.
      const mayReadDetail = canSeeDetail(
        entry.detailVisibility ?? DEFAULT_DETAIL_VISIBILITY,
        context,
        character.ownerUserId,
      );
      return {
        kind: "FactAsserted" as const,
        factType: entry.factType,
        effect: structuredClone(entry.effect),
        ...(mayReadDetail &&
          entry.detail !== undefined && { detail: structuredClone(entry.detail) }),
        // A fact holds until the same fact type is asserted again; the KB records
        // this as `supersededBy`, and here log order carries it.
        superseded: lastOfType.get(entry.factType) !== index,
        provenance: mayReadDetail
          ? {
              redacted: false as const,
              entryId: entry.entryId,
              factType: entry.factType,
              author: structuredClone(batch.actor),
              llmInvolved: false,
              recordedAt: entry.occurredAt,
              veracity: "CANON" as const,
              source: structuredClone(batch.source),
            }
          : {
              redacted: true as const,
              entryId: entry.entryId,
              recordedAt: entry.occurredAt,
              veracity: "CANON" as const,
            },
      };
    });
  }

  async listLocations(context: ViewerContext): Promise<LocationSummary[]> {
    return visibleLocations(this.locations, context);
  }

  async listRegions(_context: ViewerContext): Promise<RegionSummary[]> {
    return structuredClone(this.regions);
  }

  async recordCharacterCreated(
    input: CreateCharacterEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const characterId = `character-${randomUUID()}` as CharacterId;
    const occurredAt = new Date().toISOString();
    const batch = this.appendBatch({
      idempotencyKey: this.idempotencyKeyFactory(),
      actor: actorOf(context),
      source: { type: "APP_WORKFLOW", ref: "create-character" },
      entries: [
        this.entityCreated(characterId, input.ownerUserId, occurredAt),
        this.fact(characterId, "character.name", { name: input.name }, occurredAt),
        this.fact(characterId, "character.gameData", { patch: input.gameData }, occurredAt),
      ],
    });

    const created = batch.entries.find(
      (entry): entry is EntityCreatedEntry => entry.kind === "EntityCreated",
    );
    if (!created) {
      throw new Error("Character creation batch did not create an entity.");
    }

    return this.commandResult(created.entityId, context, batch.entries);
  }

  async recordCharacterEdited(
    input: EditCharacterEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const character = this.requireCharacter(input.characterId);
    const occurredAt = new Date().toISOString();
    const entries: Array<Omit<FactAssertedEntry, "entryId" | "logPosition">> = [];

    if (input.name !== undefined && input.name !== character.name) {
      entries.push(
        this.unpositionedFact(
          input.characterId,
          "character.name",
          { name: input.name },
          occurredAt,
        ),
      );
    }

    if (input.gameDataPatch !== undefined) {
      entries.push(
        this.unpositionedFact(
          input.characterId,
          "character.gameData",
          { patch: input.gameDataPatch },
          occurredAt,
        ),
      );
    }

    if (entries.length === 0) {
      return {
        character: this.toViewerDetail(character, context),
        eventIds: [],
      };
    }

    const batch = this.appendBatch({
      idempotencyKey: this.idempotencyKeyFactory(),
      actor: actorOf(context),
      source: { type: "APP_WORKFLOW", ref: "edit-character" },
      expectedVersions: {
        [input.characterId]: input.expectedVersion,
      },
      entries,
    });

    return this.commandResult(input.characterId, context, batch.entries);
  }

  async recordCharacterActivated(
    input: ActivateCharacterEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const character = this.requireCharacter(input.characterId);
    this.requireLocation(input.startingLocationId);

    const occurredAt = new Date().toISOString();
    const batch = this.appendBatch({
      idempotencyKey: this.idempotencyKeyFactory(),
      actor: actorOf(context),
      source: { type: "APP_WORKFLOW", ref: "activate-character" },
      expectedVersions: { [input.characterId]: character.version },
      entries: [
        this.unpositionedFact(
          input.characterId,
          "character.lifecycle",
          { status: "ACTIVE" },
          occurredAt,
        ),
        this.unpositionedFact(
          input.characterId,
          "character.location",
          { locationId: input.startingLocationId },
          occurredAt,
        ),
        this.unpositionedFact(
          input.characterId,
          "entity.discoverability",
          { level: "CAMPAIGN" },
          occurredAt,
        ),
      ],
    });

    return this.commandResult(input.characterId, context, batch.entries);
  }

  async recordCharacterLifecycleOverridden(
    input: LifecycleOverrideEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const character = this.requireCharacter(input.characterId);
    const occurredAt = new Date().toISOString();
    const batch = this.appendBatch({
      idempotencyKey: this.idempotencyKeyFactory(),
      actor: actorOf(context),
      source: { type: "GM_ACTION" },
      expectedVersions: { [input.characterId]: character.version },
      entries: [
        {
          ...this.unpositionedFact(
            input.characterId,
            "character.lifecycle",
            { status: input.lifecycleStatus },
            occurredAt,
          ),
          detail: input.reason ? { reason: input.reason } : undefined,
        },
      ],
    });

    return this.commandResult(input.characterId, context, batch.entries);
  }

  async recordCharacterTraveled(
    input: TravelCharacterEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const character = this.requireCharacter(input.characterId);
    this.requireLocation(input.destinationLocationId);

    const batch = this.appendBatch({
      idempotencyKey: this.idempotencyKeyFactory(),
      actor: actorOf(context),
      source: { type: "APP_WORKFLOW", ref: "travel-character" },
      expectedVersions: { [input.characterId]: character.version },
      entries: [
        this.unpositionedFact(
          input.characterId,
          "character.location",
          { locationId: input.destinationLocationId },
          new Date().toISOString(),
        ),
      ],
    });

    return this.commandResult(input.characterId, context, batch.entries);
  }

  async recordCharacterRetired(
    input: RetireCharacterEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const character = this.requireCharacter(input.characterId);
    this.requireLocation(input.locationId);

    const occurredAt = new Date().toISOString();
    const batch = this.appendBatch({
      idempotencyKey: this.idempotencyKeyFactory(),
      actor: actorOf(context),
      source: { type: "APP_WORKFLOW", ref: "retire-character" },
      expectedVersions: { [input.characterId]: character.version },
      entries: [
        {
          ...this.unpositionedFact(
            input.characterId,
            "character.lifecycle",
            { status: "RETIRED" },
            occurredAt,
          ),
          detail: input.narrative ? { narrative: input.narrative } : undefined,
          // Detail defaults to GM-only, which would keep a player from reading
          // the send-off they wrote for their own character (#171). OWNER is
          // the owner and GMs, so only another player loses access.
          detailVisibility: "OWNER",
        },
        this.unpositionedFact(
          input.characterId,
          "character.location",
          { locationId: input.locationId },
          occurredAt,
        ),
      ],
    });

    return this.commandResult(input.characterId, context, batch.entries);
  }

  private appendBatch(
    input: Omit<PersistedBatch, "entries"> & {
      entries: Array<
        Omit<EntityCreatedEntry, "entryId" | "logPosition"> |
        Omit<FactAssertedEntry, "entryId" | "logPosition">
      >;
    },
  ): PersistedBatch {
    const existing = this.store.batches.find(
      (batch) => batch.idempotencyKey === input.idempotencyKey,
    );
    if (existing) {
      return structuredClone(existing);
    }

    for (const [entityId, expectedVersion] of Object.entries(
      input.expectedVersions ?? {},
    )) {
      const actualVersion = this.characters.get(entityId as CharacterId)?.version ?? 0;
      if (actualVersion !== expectedVersion) {
        throw new DomainError(
          "KB_CONFLICT",
          "The character changed after it was loaded.",
          { entityId, expectedVersion, actualVersion },
        );
      }
    }

    let nextPosition = this.lastLogPosition();
    const entries = input.entries.map((entry) => ({
      ...entry,
      entryId: `event-${randomUUID()}` as EventId,
      logPosition: ++nextPosition,
    })) as PersistedEntry[];

    const batch: PersistedBatch = {
      idempotencyKey: input.idempotencyKey,
      actor: structuredClone(input.actor),
      source: structuredClone(input.source),
      expectedVersions: input.expectedVersions
        ? structuredClone(input.expectedVersions)
        : undefined,
      entries,
    };

    this.store.batches.push(batch);
    this.persistStore();
    this.rebuildProjections();
    return structuredClone(batch);
  }

  private rebuildProjections(): void {
    this.characters.clear();

    for (const batch of this.store.batches) {
      for (const entry of batch.entries) {
        if (entry.kind === "EntityCreated") {
          if (entry.entityType !== "character") continue;

          const character: InternalCharacterProjection = {
            id: entry.entityId,
            version: entry.logPosition,
            campaignId: this.campaign.id,
            ownerUserId: entry.ownerUserId,
            name: "",
            gameSystem: this.campaign.gameSystem,
            gameData: {},
            lifecycleStatus: "DRAFT",
            countsAgainstRosterLimit: false,
            createdAt: entry.occurredAt,
            discoverability: entry.discoverability,
          };
          this.characters.set(entry.entityId, character);
          continue;
        }

        const character = this.characters.get(entry.subjectId);
        if (!character) continue;

        this.applyFact(character, entry);
        character.version = entry.logPosition;
      }
    }
  }

  private applyFact(
    character: InternalCharacterProjection,
    entry: FactAssertedEntry,
  ): void {
    switch (entry.factType) {
      case "entity.discoverability":
        character.discoverability = entry.effect.level as VisibilityLevel;
        return;
      case "character.name":
        character.name = String(entry.effect.name);
        return;
      case "character.gameData":
        character.gameData = applyMergePatch(
          character.gameData,
          asObject(entry.effect.patch),
        );
        return;
      case "character.lifecycle": {
        const status = entry.effect.status as CharacterLifecycleStatus;
        character.lifecycleStatus = status;
        character.countsAgainstRosterLimit =
          status === "ACTIVE" || status === "MISSING";
        if (status === "RETIRED") {
          character.retiredAt = entry.occurredAt;
        }
        return;
      }
      case "character.location": {
        const location = this.locations.find(
          (candidate) => candidate.id === entry.effect.locationId,
        );
        character.currentLocation = location
          ? { disclosed: true, entity: strippedOfFloor(location) }
          : undefined;
        return;
      }
    }
  }

  private commandResult(
    characterId: CharacterId,
    context: ActorContext,
    entries: PersistedEntry[],
  ): CharacterCommandResult {
    const character = this.characters.get(characterId);
    if (!character) {
      throw new Error(`Unknown character ${characterId}`);
    }

    return {
      character: this.toViewerDetail(character, context),
      eventIds: entries.map((entry) => entry.entryId),
    };
  }

  private canDiscover(
    character: InternalCharacterProjection,
    context: ViewerContext,
  ): boolean {
    // Each level means exactly what it says, with no blanket tier override.
    // A GM once short-circuited this and saw everything, which made OWNER
    // unable to express the one thing it is for: an unfinished draft is the
    // owner's alone. GMs reach a character *sheet* through detail redaction in
    // toViewerDetail, which is a separate axis (ADR 004) - so nothing a GM
    // needs to run the game depends on discovering drafts.
    // The system context reads on the application's behalf and sees every
    // entry, whatever its discoverability (ADR 006).
    if (context.viewerRole === "SYSTEM") return true;

    switch (character.discoverability) {
      case "PUBLIC":
        return true;
      case "CAMPAIGN":
        return context.viewerRole !== "ANONYMOUS";
      case "OWNER":
        return (
          context.viewerRole !== "ANONYMOUS" &&
          context.userId === character.ownerUserId
        );
      case "GM_ONLY":
        return context.viewerRole === "GM" || context.viewerRole === "ADMINISTRATOR";
    }
  }

  private toViewerDetail(
    character: InternalCharacterProjection,
    context: ViewerContext,
  ): CharacterDetail {
    const canSeeOwnerData =
      context.viewerRole === "SYSTEM" ||
      context.viewerRole === "ADMINISTRATOR" ||
      context.viewerRole === "GM" ||
      (context.viewerRole !== "ANONYMOUS" && context.userId === character.ownerUserId);

    const detail: CharacterDetail = {
      id: character.id,
      version: character.version,
      campaignId: character.campaignId,
      ownerUserId: character.ownerUserId,
      name: character.name,
      lifecycleStatus: character.lifecycleStatus,
      currentLocation: this.locationFor(character, context),
      countsAgainstRosterLimit: character.countsAgainstRosterLimit,
      gameSystem: character.gameSystem,
      gameData: canSeeOwnerData ? character.gameData : {},
      createdAt: character.createdAt,
      retiredAt: character.retiredAt,
    };
    return structuredClone(detail);
  }

  /**
   * Where the character is, as this viewer may know it.
   *
   * Nowhere stays nowhere. Somewhere the viewer cannot discover becomes
   * `{ disclosed: false }`: they learn there is a place, not which (ADR 006
   * Amendments). Saying nothing would claim the character is nowhere.
   */
  private locationFor(
    character: InternalCharacterProjection,
    context: ViewerContext,
  ): Reference<LocationSummary> | undefined {
    const current = character.currentLocation;
    if (current === undefined || !current.disclosed) return current;
    const visible = visibleLocations(this.locations, context);
    return visible.some((location) => location.id === current.entity.id)
      ? structuredClone(current)
      : { disclosed: false };
  }

  private toSummary(
    character: InternalCharacterProjection,
    context: ViewerContext,
  ): CharacterSummary {
    return {
      id: character.id,
      version: character.version,
      name: character.name,
      lifecycleStatus: character.lifecycleStatus,
      currentLocation: this.locationFor(character, context),
      countsAgainstRosterLimit: character.countsAgainstRosterLimit,
    };
  }

  private requireCharacter(characterId: CharacterId): InternalCharacterProjection {
    const character = this.characters.get(characterId);
    if (!character) {
      throw new Error(`Unknown character ${characterId}`);
    }
    return character;
  }

  private requireLocation(locationId: string): void {
    const location = this.locations.find(
      (candidate) =>
        candidate.id === locationId,
    );
    if (!location) {
      throw new Error(`Unknown location ${locationId}`);
    }
  }

  private entityCreated(
    entityId: CharacterId,
    ownerUserId: UserId,
    occurredAt: string,
  ): Omit<EntityCreatedEntry, "entryId" | "logPosition"> {
    return {
      kind: "EntityCreated",
      entityId,
      entityType: "character",
      ownerUserId,
      discoverability: "OWNER",
      occurredAt,
    };
  }

  private fact(
    subjectId: CharacterId,
    factType: FactType,
    /**
     * The contract's payload for `factType` (FactPayloads), not a bare value.
     * An object rather than `unknown` so a raw string cannot be passed again -
     * which is how every effect came to be stored in the wrong shape.
     */
    effect: Record<string, unknown>,
    occurredAt: string,
  ): Omit<FactAssertedEntry, "entryId" | "logPosition"> {
    return this.unpositionedFact(subjectId, factType, effect, occurredAt);
  }

  private unpositionedFact(
    subjectId: CharacterId,
    factType: FactType,
    /**
     * The contract's payload for `factType` (FactPayloads), not a bare value.
     * An object rather than `unknown` so a raw string cannot be passed again -
     * which is how every effect came to be stored in the wrong shape.
     */
    effect: Record<string, unknown>,
    occurredAt: string,
  ): Omit<FactAssertedEntry, "entryId" | "logPosition"> {
    return {
      kind: "FactAsserted",
      subjectId,
      factType,
      factTypeVersion: 1,
      effect: structuredClone(effect),
      occurredAt,
    };
  }

  private lastLogPosition(): number {
    let position = 0;
    for (const batch of this.store.batches) {
      for (const entry of batch.entries) {
        position = Math.max(position, entry.logPosition);
      }
    }
    return position;
  }

  private loadStore(): PersistedKnowledgeBaseFile {
    if (!existsSync(this.filePath)) {
      return { schemaVersion: SCHEMA_VERSION, batches: [] };
    }

    // Typed loosely on purpose: the file on disk may be an older version than
    // this build writes, which is the whole point of reading the number first.
    const parsed = JSON.parse(readFileSync(this.filePath, "utf8")) as {
      schemaVersion: number;
      batches: PersistedBatch[];
    };

    if (!Array.isArray(parsed.batches)) {
      throw new Error("Unsupported KB persistence file.");
    }
    if (parsed.schemaVersion === 1) {
      return migrateFromVersion2(migrateFromVersion1(parsed.batches).batches);
    }
    if (parsed.schemaVersion === 2) return migrateFromVersion2(parsed.batches);
    if (parsed.schemaVersion !== SCHEMA_VERSION) {
      throw new Error("Unsupported KB persistence file.");
    }
    return { schemaVersion: SCHEMA_VERSION, batches: parsed.batches };
  }

  private persistStore(): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const temporaryPath = `${this.filePath}.tmp`;
    writeFileSync(temporaryPath, JSON.stringify(this.store, null, 2) + "\n", "utf8");
    renameSync(temporaryPath, this.filePath);
  }

  private seedCharacter(character: CharacterDetail): void {
    const occurredAt = character.createdAt;
    const entries: Array<
      Omit<EntityCreatedEntry, "entryId" | "logPosition"> |
      Omit<FactAssertedEntry, "entryId" | "logPosition">
    > = [
      this.entityCreated(character.id, character.ownerUserId, occurredAt),
      this.unpositionedFact(
        character.id,
        "character.name",
        { name: character.name },
        occurredAt,
      ),
      this.unpositionedFact(
        character.id,
        "character.gameData",
        { patch: character.gameData },
        occurredAt,
      ),
    ];

    if (character.lifecycleStatus !== "DRAFT") {
      entries.push(
        this.unpositionedFact(
          character.id,
          "character.lifecycle",
          { status: character.lifecycleStatus },
          occurredAt,
        ),
      );
    }
    if (character.currentLocation?.disclosed === true) {
      entries.push(
        this.unpositionedFact(
          character.id,
          "character.location",
          { locationId: character.currentLocation.entity.id },
          occurredAt,
        ),
      );
    }
    if (character.lifecycleStatus !== "DRAFT") {
      entries.push(
        this.unpositionedFact(
          character.id,
          "entity.discoverability",
          { level: "CAMPAIGN" },
          occurredAt,
        ),
      );
    }

    this.appendBatch({
      idempotencyKey: `seed-character-${character.id}`,
      actor: { userId: character.ownerUserId, tier: "ADMINISTRATOR" },
      source: { type: "APP_WORKFLOW", ref: "seed-character" },
      entries,
    });
  }
}

function asObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("JSON Merge Patch effect must be an object.");
  }
  return value as Record<string, unknown>;
}



/**
 * Version 2 stored each fact's effect as a bare value - `"ACTIVE"` for a
 * lifecycle, the id for a location - where the contract's FactPayloads declares
 * an object (`{ status }`, `{ locationId }`). Nothing caught it because
 * `unpositionedFact` took `effect: unknown`; the parameter is now typed, so this
 * migration is the one-time repair of what was written before that.
 */
const EFFECT_FIELD: Record<string, string> = {
  "entity.discoverability": "level",
  "character.name": "name",
  "character.gameData": "patch",
  "character.lifecycle": "status",
  "character.location": "locationId",
};

function migrateFromVersion2(version2: PersistedBatch[]): PersistedKnowledgeBaseFile {
  const batches = version2.map((batch) => ({
    ...batch,
    entries: batch.entries.map((entry) => {
      if (entry.kind !== "FactAsserted") return entry;
      const field = EFFECT_FIELD[entry.factType];
      // Already an object under the declared field: nothing to repair. Checking
      // the field rather than just "is an object" matters for character.gameData,
      // whose raw effect was itself an object - the patch, unwrapped.
      if (field === undefined) return entry;
      const effect = entry.effect as unknown;
      if (typeof effect === "object" && effect !== null && field in effect) return entry;
      return { ...entry, effect: { [field]: effect } };
    }),
  }));
  return { schemaVersion: SCHEMA_VERSION, batches };
}

/** The contract's Actor, from the application's own context (ADR 006). */
function actorOf(context: ActorContext): Actor {
  return { userId: context.userId, tier: context.viewerRole };
}

/**
 * Version 1 wrote the application's words: `viewerRole` for an actor's tier,
 * and `workflow` for a source's reference. The recorded entries are unchanged.
 */
function migrateFromVersion1(version1: PersistedBatch[]): { batches: PersistedBatch[] } {
  const batches = version1.map((batch) => {
    const actor = batch.actor as unknown as { userId: UserId; viewerRole?: Actor["tier"]; tier?: Actor["tier"] };
    const source = batch.source as unknown as { type: Source["type"]; workflow?: string; ref?: string };
    return {
      ...batch,
      actor: { userId: actor.userId, tier: actor.tier ?? actor.viewerRole ?? "PLAYER" },
      source: (source.workflow === undefined && source.ref === undefined
        ? { type: source.type }
        : { type: source.type, ref: source.ref ?? source.workflow }) as Source,
    };
  });
  // Version 1 is two steps behind: the caller passes this through
  // migrateFromVersion2, so it returns batches rather than a finished file.
  return { batches };
}

/** A seeded location as the contract knows it: the visibility floor is ours, not the KB's. */
function strippedOfFloor(location: SeedLocation): LocationSummary {
  const summary = structuredClone(location);
  delete (summary as { visibleTo?: unknown }).visibleTo;
  return summary;
}
