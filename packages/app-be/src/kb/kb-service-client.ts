import {
  CONTEXT_HEADERS,
  type CharacterProjection,
  type HistoryEntry,
  type LocationProjection,
  type RegionProjection,
} from "@west-wiki/contract";

import type {
  CharacterDetail,
  CharacterId,
  CharacterSummary,
  LocationSummary,
  RegionSummary,
  UserId,
} from "../index.js";
import type { ViewerContext } from "./knowledge-base-gateway.js";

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
export class KbServiceClient {
  constructor(private readonly baseUrl: string) {}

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

  /** A hidden entity and a missing one both answer 404, and both read as null. */
  private async read<T>(path: string, context: ViewerContext): Promise<T | null> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      headers: headersFor(context),
    });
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
