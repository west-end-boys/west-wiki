import { randomUUID } from "node:crypto";

import {
  CONTEXT_HEADERS,
  type AppendBatchRequest,
  type AppendBatchResult,
  type CharacterProjection,
  type Entry,
  type AssertableLifecycleStatus,
  type FactAsserted,
  type HistoryEntry,
  type LocationProjection,
  type RegionProjection,
  type Rejection,
  type RejectionReason,
  type Subject,
  type VisibilityLevel,
} from "@west-wiki/contract";

import { DomainError } from "../domain/domain-error.js";
import type {
  ApiErrorCode,
  CharacterCommandResult,
  CharacterDetail,
  CharacterId,
  CharacterSummary,
  EventId,
  LocationId,
  LocationSummary,
  RegionSummary,
  UserId,
} from "../index.js";
import type {
  ActivateCharacterEventInput,
  ActorContext,
  CreateCharacterEventInput,
  EditCharacterEventInput,
  KnowledgeBaseGateway,
  LifecycleOverrideEventInput,
  RetireCharacterEventInput,
  TravelCharacterEventInput,
  ViewerContext,
} from "./knowledge-base-gateway.js";

/** The batch-local name a creation gives the entity the KB is about to id. */
const NEW_CHARACTER = "character";

/**
 * doc/contract/KB-API.md, Rejections. A refusal the KB is sure of maps to a
 * domain error; a transport failure does not appear here, because the
 * application must not undo its own write when it does not know whether the
 * assertion landed (ADR 002, Amendments).
 */
const ERROR_BY_REJECTION: Record<RejectionReason, ApiErrorCode> = {
  INVALID_ENTRY: "KB_WRITE_REJECTED",
  NOT_AUTHORIZED: "FORBIDDEN",
  UNKNOWN_ENTITY: "NOT_FOUND",
  VERSION_CONFLICT: "KB_CONFLICT",
  IDEMPOTENCY_MISMATCH: "KB_WRITE_REJECTED",
};

export interface KbServiceClientOptions {
  /** Where the KB serves, e.g. http://127.0.0.1:7390. */
  baseUrl: string;
  /** Recorded on every character the application creates; it never changes. */
  campaignId: string;
  gameSystem: string;
  /** Overridden in tests that need a predictable key. */
  idempotencyKeyFactory?: () => string;
}

/**
 * `KnowledgeBaseGateway` over HTTP to the KB service (doc/contract/KB-API.md).
 *
 * Does not declare `implements KnowledgeBaseGateway` yet: it cannot satisfy the
 * interface until the writes land (#181).
 *
 * The KB wraps every projected value in its provenance (`Projected<T>`); the
 * application's own types carry the value alone. Translating between them is
 * most of what this client does. `contract-agreement.test.ts` holds the two
 * vocabularies to the same meanings, so the translation unwraps rather than
 * reconciles.
 */
export class KbServiceClient implements KnowledgeBaseGateway {
  private readonly baseUrl: string;
  private readonly campaignId: string;
  private readonly gameSystem: string;
  private readonly nextIdempotencyKey: () => string;

  constructor(options: KbServiceClientOptions) {
    this.baseUrl = options.baseUrl;
    this.campaignId = options.campaignId;
    this.gameSystem = options.gameSystem;
    this.nextIdempotencyKey = options.idempotencyKeyFactory ?? (() => randomUUID());
  }

  async getCharacter(
    characterId: CharacterId,
    context: ViewerContext,
  ): Promise<CharacterDetail | null> {
    const projection = await this.read<CharacterProjection>(
      `/characters/${encodeURIComponent(characterId)}`,
      context,
    );
    return projection === null ? null : characterDetailOf(projection);
  }

  async listCharacters(
    ownerUserId: UserId,
    context: ViewerContext,
  ): Promise<CharacterSummary[]> {
    const projections = await this.readList<CharacterProjection>(
      `/characters?ownerUserId=${encodeURIComponent(ownerUserId)}`,
      context,
    );
    return projections.map(characterDetailOf);
  }

  getCharacterHistory(
    characterId: CharacterId,
    context: ViewerContext,
  ): Promise<HistoryEntry[] | null> {
    return this.read<HistoryEntry[]>(
      `/entities/${encodeURIComponent(characterId)}/history`,
      context,
    );
  }


  async recordCharacterCreated(
    input: CreateCharacterEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const result = await this.append(
      {
        actor: actorOf(context),
        source: { type: "APP_WORKFLOW", ref: "create-character" },
        entries: [
          {
            kind: "EntityCreated",
            entityType: "character",
            localRef: NEW_CHARACTER,
            ownerUserId: input.ownerUserId,
            campaignId: this.campaignId,
            gameSystem: this.gameSystem,
            // A draft belongs to its owner alone until activation publishes it.
            discoverability: "OWNER",
          },
          named(newCharacter, input.name),
          gameDataPatched(newCharacter, input.gameData),
        ],
      },
      context,
    );
    const characterId = result.created[NEW_CHARACTER];
    if (characterId === undefined) {
      throw new Error("The KB recorded the character but named no id for it");
    }
    return this.commandResult(characterId, context, result);
  }

  async recordCharacterEdited(
    input: EditCharacterEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const character = await this.requireCharacter(input.characterId, context);
    const entries: Entry[] = [];
    if (input.name !== undefined && input.name !== character.name) {
      entries.push(named(existing(input.characterId), input.name));
    }
    if (input.gameDataPatch !== undefined) {
      entries.push(
        gameDataPatched(existing(input.characterId), input.gameDataPatch),
      );
    }
    // An edit that asks for nothing is not a conflict and not a write.
    if (entries.length === 0) return { character, eventIds: [] };

    return this.write(input.characterId, context, {
      actor: actorOf(context),
      source: { type: "APP_WORKFLOW", ref: "edit-character" },
      expectedVersions: { [input.characterId]: input.expectedVersion },
      entries,
    });
  }

  async recordCharacterActivated(
    input: ActivateCharacterEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const character = await this.requireCharacter(input.characterId, context);
    return this.write(input.characterId, context, {
      actor: actorOf(context),
      source: { type: "APP_WORKFLOW", ref: "activate-character" },
      expectedVersions: { [input.characterId]: character.version },
      entries: [
        lifecycle(existing(input.characterId), "ACTIVE"),
        placedAt(existing(input.characterId), input.startingLocationId),
        // Activation is what publishes the draft to the rest of the campaign.
        discoverableBy(existing(input.characterId), "CAMPAIGN"),
      ],
    });
  }

  async recordCharacterLifecycleOverridden(
    input: LifecycleOverrideEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const character = await this.requireCharacter(input.characterId, context);
    return this.write(input.characterId, context, {
      actor: actorOf(context),
      source: { type: "GM_ACTION" },
      expectedVersions: { [input.characterId]: character.version },
      entries: [
        lifecycle(existing(input.characterId), input.lifecycleStatus, {
          // Detail defaults to GM-only, which is where a GM's reason belongs.
          ...(input.reason === undefined ? {} : { detail: { reason: input.reason } }),
        }),
      ],
    });
  }

  async recordCharacterRetired(
    input: RetireCharacterEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const character = await this.requireCharacter(input.characterId, context);
    return this.write(input.characterId, context, {
      actor: actorOf(context),
      source: { type: "APP_WORKFLOW", ref: "retire-character" },
      expectedVersions: { [input.characterId]: character.version },
      entries: [
        lifecycle(existing(input.characterId), "RETIRED", {
          ...(input.narrative === undefined ? {} : { detail: { narrative: input.narrative } }),
          // Detail defaults to GM-only, which would keep a player from reading
          // the send-off they wrote for their own character (#171). OWNER is
          // the owner and GMs, so only another player loses access.
          detailVisibility: "OWNER",
        }),
        placedAt(existing(input.characterId), input.locationId),
      ],
    });
  }

  async recordCharacterTraveled(
    input: TravelCharacterEventInput,
    context: ActorContext,
  ): Promise<CharacterCommandResult> {
    const character = await this.requireCharacter(input.characterId, context);
    return this.write(input.characterId, context, {
      actor: actorOf(context),
      source: { type: "APP_WORKFLOW", ref: "travel-character" },
      expectedVersions: { [input.characterId]: character.version },
      entries: [
        placedAt(existing(input.characterId), input.destinationLocationId),
      ],
    });
  }

  /** Append the batch, then read back what the actor may now see. */
  private async write(
    characterId: CharacterId,
    context: ActorContext,
    batch: Omit<AppendBatchRequest, "idempotencyKey">,
  ): Promise<CharacterCommandResult> {
    return this.commandResult(characterId, context, await this.append(batch, context));
  }

  private async commandResult(
    characterId: CharacterId,
    context: ActorContext,
    result: AppendBatchResult,
  ): Promise<CharacterCommandResult> {
    return {
      character: await this.requireCharacter(characterId, context),
      eventIds: result.entries.map(({ entryId }) => entryId as EventId),
    };
  }

  /**
   * The character as the actor sees it, which is what a command result
   * carries. Absent means the KB has no such character the actor may read.
   */
  private async requireCharacter(
    characterId: CharacterId,
    context: ActorContext,
  ): Promise<CharacterDetail> {
    const character = await this.getCharacter(characterId, context);
    if (character === null) {
      throw new DomainError("NOT_FOUND", `There is no character ${characterId}.`);
    }
    return character;
  }

  private async append(
    batch: Omit<AppendBatchRequest, "idempotencyKey">,
    context: ActorContext,
  ): Promise<AppendBatchResult> {
    const request: AppendBatchRequest = {
      idempotencyKey: this.nextIdempotencyKey(),
      ...batch,
    };
    const response = await this.send("/batches", {
      method: "POST",
      headers: { "content-type": "application/json", ...headersFor(context) },
      body: JSON.stringify(request),
    });
    if (response.ok) return (await response.json()) as AppendBatchResult;
    throw rejectionError(await rejectionOf(response));
  }

  /**
   * One request, with a failure to reach the KB told apart from a refusal by
   * it. A transport failure is never a rejection: the application must not
   * undo its own write when it cannot tell whether the assertion landed
   * (ADR 002, Amendments), so it must not arrive as KB_WRITE_REJECTED.
   */
  private async send(path: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(`${this.baseUrl}${path}`, init);
    } catch (cause) {
      throw new DomainError(
        "KB_UNAVAILABLE",
        `The knowledge base at ${this.baseUrl} could not be reached.`,
        { path, cause: cause instanceof Error ? cause.message : String(cause) },
      );
    }
  }

  /** A hidden entity and a missing one both answer 404, and both read as null. */
  private async read<T>(path: string, context: ViewerContext): Promise<T | null> {
    const response = await this.send(path, { headers: headersFor(context) });
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new Error(`The KB answered ${String(response.status)} for GET ${path}`);
    }
    return (await response.json()) as T;
  }

  async listLocations(context: ViewerContext): Promise<LocationSummary[]> {
    const projections = await this.readList<LocationProjection>("/locations", context);
    return projections.map(locationSummaryOf).filter((summary) => summary !== null);
  }

  async listRegions(context: ViewerContext): Promise<RegionSummary[]> {
    const projections = await this.readList<RegionProjection>("/regions", context);
    return projections.map(({ id, name }) => ({ id, name: name.value }));
  }

  /** A list route answers with an array, never 404: an empty list is the empty case. */
  private async readList<T>(path: string, context: ViewerContext): Promise<T[]> {
    const list = await this.read<T[]>(path, context);
    if (list === null) {
      throw new Error(`The KB answered 404 for the list route GET ${path}`);
    }
    return list;
  }
}

/**
 * Who the read is for. The system context carries no viewer headers at all:
 * the KB refuses a request that gives both, so that nothing missing can ever
 * be read as the context that sees everything.
 */
function headersFor(context: ViewerContext): Record<string, string> {
  if (context.viewerRole === "SYSTEM") {
    return { [CONTEXT_HEADERS.context]: "system" };
  }
  if (context.viewerRole === "ANONYMOUS") {
    return {
      [CONTEXT_HEADERS.context]: "viewer",
      [CONTEXT_HEADERS.viewerTier]: "ANONYMOUS",
    };
  }
  return {
    [CONTEXT_HEADERS.context]: "viewer",
    [CONTEXT_HEADERS.viewerTier]: context.viewerRole,
    [CONTEXT_HEADERS.viewerUserId]: context.userId,
  };
}

function characterDetailOf(projection: CharacterProjection): CharacterDetail {
  return {
    id: projection.id,
    version: projection.version,
    name: projection.name.value,
    lifecycleStatus: projection.lifecycleStatus.value,
    countsAgainstRosterLimit: projection.countsAgainstRosterLimit,
    campaignId: projection.campaignId,
    ownerUserId: projection.ownerUserId,
    gameSystem: projection.gameSystem,
    gameData: projection.gameData,
    createdAt: projection.createdAt,
    ...(projection.currentLocation === undefined
      ? {}
      : { currentLocation: projection.currentLocation.value }),
    ...(projection.retiredAt === undefined ? {} : { retiredAt: projection.retiredAt }),
  };
}

/**
 * Null when the viewer cannot discover the location's region.
 *
 * A summary carries a region id and has no way to withhold one, so a location
 * the viewer cannot place is left out rather than given a region it does not
 * have. This is the rule the KB already applies when it builds a summary
 * itself - see `summarizeLocations` in packages/kb/src/projection/place.ts.
 */
function locationSummaryOf(projection: LocationProjection): LocationSummary | null {
  const region = projection.region.value;
  if (!region.disclosed) return null;
  return {
    id: projection.id,
    name: projection.name.value,
    regionId: region.entity.id,
    ...projection.kind.value,
  };
}

/**
 * The assertions this client makes, one builder per fact type.
 *
 * Each names its fact type concretely rather than taking it as a parameter.
 * A generic builder cannot be written without a type assertion - TypeScript
 * cannot prove a value it constructs satisfies a mapped union - and the
 * assertion would switch off exactly the payload checking the contract exists
 * to provide.
 *
 * The subject is given rather than inferred: a real character id begins with
 * `character-`, so any rule that guessed a batch-local reference from the text
 * would read every existing id as one.
 */
const asserted = { kind: "FactAsserted", factTypeVersion: 1 } as const;

const named = (subject: Subject, name: string): FactAsserted<"character.name"> => ({
  ...asserted,
  subject,
  factType: "character.name",
  effect: { name },
});

const gameDataPatched = (
  subject: Subject,
  patch: Record<string, unknown>,
): FactAsserted<"character.gameData"> => ({
  ...asserted,
  subject,
  factType: "character.gameData",
  effect: { patch },
});

const lifecycle = (
  subject: Subject,
  status: AssertableLifecycleStatus,
  rest: Partial<FactAsserted<"character.lifecycle">> = {},
): FactAsserted<"character.lifecycle"> => ({
  ...asserted,
  subject,
  factType: "character.lifecycle",
  effect: { status },
  ...rest,
});

const placedAt = (
  subject: Subject,
  locationId: LocationId,
): FactAsserted<"character.location"> => ({
  ...asserted,
  subject,
  factType: "character.location",
  effect: { locationId },
});

const discoverableBy = (
  subject: Subject,
  level: VisibilityLevel,
): FactAsserted<"entity.discoverability"> => ({
  ...asserted,
  subject,
  factType: "entity.discoverability",
  effect: { level },
});

/** The character this batch is about to create, before the KB names it. */
const newCharacter: Subject = { localRef: NEW_CHARACTER };

const existing = (characterId: CharacterId): Subject => ({ id: characterId });

function actorOf(context: ActorContext): AppendBatchRequest["actor"] {
  return { userId: context.userId, tier: context.viewerRole };
}

/** The KB's own words for the refusal, or a stand-in when it sent none. */
async function rejectionOf(response: Response): Promise<Rejection> {
  const body: unknown = await response.json().catch(() => null);
  if (
    typeof body === "object" &&
    body !== null &&
    "reason" in body &&
    typeof body.reason === "string" &&
    body.reason in ERROR_BY_REJECTION
  ) {
    return body as Rejection;
  }
  return {
    reason: "INVALID_ENTRY",
    message: `The KB refused the batch with ${String(response.status)}`,
  };
}

function rejectionError(rejection: Rejection): DomainError {
  return new DomainError(
    ERROR_BY_REJECTION[rejection.reason],
    rejection.message,
    "details" in rejection ? rejection.details : undefined,
  );
}
