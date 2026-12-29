import type {
  CharacterLifecycleStatus,
  CharacterProjection,
  EntityId,
  ReadContext,
  UserId,
} from "@west-wiki/contract";

import type { EventLog } from "../log/event-log.js";
import { type EntityView, viewEntitiesOfType, viewEntity } from "./entity-view.js";
import { foldGameData } from "./game-data.js";

const ON_THE_ROSTER: readonly CharacterLifecycleStatus[] = ["ACTIVE", "MISSING"];

/** Null if there is no such character, or the context cannot discover it. */
export async function readCharacter(
  log: EventLog,
  context: ReadContext,
  id: EntityId,
): Promise<CharacterProjection | null> {
  const view = await viewEntity(log, context, "character", id);
  return view === null ? null : projectCharacter(view);
}

/** The owner's characters that the context can discover, oldest first. */
export async function listCharactersOwnedBy(
  log: EventLog,
  context: ReadContext,
  owner: UserId,
): Promise<CharacterProjection[]> {
  const views = await viewEntitiesOfType(log, context, "character");
  return views
    .filter((view) => creationOf(view).ownerUserId === owner)
    .map((view) => projectCharacter(view));
}

/** `currentLocation` is left out until locations can be projected (#155). */
function projectCharacter(view: EntityView): CharacterProjection {
  const { ownerUserId, campaignId, gameSystem } = creationOf(view);
  const { discoverability } = view;
  const { retiredAt, ...lifecycle } = projectLifecycle(view);
  return {
    id: view.creation.entityId,
    version: view.version,
    ownerUserId,
    campaignId,
    gameSystem,
    createdAt: view.creation.recordedAt,
    ...(retiredAt !== undefined && { retiredAt }),
    ...(discoverability !== undefined && { discoverability }),
    name: view.required("character.name", ({ name }) => name),
    ...lifecycle,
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
