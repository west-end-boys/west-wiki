import type {
  CharacterLifecycleStatus,
  CharacterProjection,
  EntityId,
  LocationId,
  LocationSummary,
  ReadContext,
  UserId,
} from "@west-wiki/contract";

import type { EventLog } from "../log/event-log.js";
import { type EntityView, viewEntitiesOfType, viewEntity } from "./entity-view.js";
import { foldGameData } from "./game-data.js";
import { referTo, summarizeLocations } from "./place.js";

const ON_THE_ROSTER: readonly CharacterLifecycleStatus[] = ["ACTIVE", "MISSING"];

/** Null if there is no such character, or the context cannot discover it. */
export async function readCharacter(
  log: EventLog,
  context: ReadContext,
  id: EntityId,
): Promise<CharacterProjection | null> {
  const view = await viewEntity(log, context, "character", id);
  if (view === null) return null;
  const [character] = await projectCharacters(log, context, [view]);
  return character ?? null;
}

/** The owner's characters that the context can discover, oldest first. */
export async function listCharactersOwnedBy(
  log: EventLog,
  context: ReadContext,
  owner: UserId,
): Promise<CharacterProjection[]> {
  const views = await viewEntitiesOfType(log, context, "character");
  return projectCharacters(
    log,
    context,
    views.filter((view) => creationOf(view).ownerUserId === owner),
  );
}

async function projectCharacters(
  log: EventLog,
  context: ReadContext,
  views: readonly EntityView[],
): Promise<CharacterProjection[]> {
  const locationIds = views.flatMap((view) =>
    view.facts("character.location").map(({ effect }) => effect.locationId),
  );
  const locations = await summarizeLocations(log, context, locationIds);
  return views.map((view) => projectCharacter(view, locations));
}

function projectCharacter(
  view: EntityView,
  locations: ReadonlyMap<LocationId, LocationSummary>,
): CharacterProjection {
  const [location] = view.facts("character.location");
  const { ownerUserId, campaignId, gameSystem } = creationOf(view);
  const { discoverability } = view;
  const { retiredAt, ...lifecycle } = projectLifecycle(view);
  return {
    id: view.id,
    version: view.version,
    ownerUserId,
    campaignId,
    gameSystem,
    createdAt: view.creation.recordedAt,
    ...(retiredAt !== undefined && { retiredAt }),
    ...(discoverability !== undefined && { discoverability }),
    name: view.required("character.name", ({ name }) => name),
    ...lifecycle,
    ...(location !== undefined && {
      currentLocation: {
        value: referTo(locations, location.effect.locationId),
        provenance: location.provenance,
      },
    }),
    ...foldGameData(view.facts("character.gameData")),
    notes: view
      .facts("character.note")
      .map(({ effect, provenance }) => ({ value: effect.text, provenance })),
  };
}

function projectLifecycle(
  view: EntityView,
): Pick<CharacterProjection, "lifecycleStatus" | "countsAgainstRosterLimit" | "retiredAt"> {
  const [fact] = view.facts("character.lifecycle");
  const status = fact?.effect.status ?? "DRAFT";
  return {
    lifecycleStatus: {
      value: status,
      provenance: fact?.provenance ?? view.provenanceOf(view.creation),
    },
    countsAgainstRosterLimit: ON_THE_ROSTER.includes(status),
    ...(fact !== undefined && status === "RETIRED" && { retiredAt: fact.recordedAt }),
  };
}

const creationOf = (view: EntityView) =>
  view.creation.effect as Pick<
    CharacterProjection,
    "ownerUserId" | "campaignId" | "gameSystem"
  >;
