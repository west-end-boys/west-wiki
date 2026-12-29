import type {
  EntityId,
  LocationId,
  LocationProjection,
  LocationSummary,
  ReadContext,
  Reference,
  RegionId,
  RegionProjection,
  RegionSummary,
} from "@west-wiki/contract";

import type { EventLog } from "../log/event-log.js";
import { type EntityView, viewEntities, viewEntitiesOfType, viewEntity } from "./entity-view.js";

/** Null if there is no such location, or the context cannot discover it. */
export async function readLocation(
  log: EventLog,
  context: ReadContext,
  id: LocationId,
): Promise<LocationProjection | null> {
  const view = await viewEntity(log, context, "location", id);
  if (view === null) return null;
  const [location] = await projectLocations(log, context, [view]);
  return location ?? null;
}

/** The locations the context can discover, in the order they were recorded. */
export async function listLocations(
  log: EventLog,
  context: ReadContext,
): Promise<LocationProjection[]> {
  return projectLocations(log, context, await viewEntitiesOfType(log, context, "location"));
}

/** The regions the context can discover, in the order they were recorded. */
export async function listRegions(
  log: EventLog,
  context: ReadContext,
): Promise<RegionProjection[]> {
  const views = await viewEntitiesOfType(log, context, "region");
  return views.map((view) => ({ id: view.id, version: view.version, name: nameOfRegion(view) }));
}

/**
 * Summaries of those of these locations the context can discover.
 *
 * A summary carries its region's id, and has no way to withhold it. So a
 * location in a region the context cannot discover is left out as well.
 */
export async function summarizeLocations(
  log: EventLog,
  context: ReadContext,
  ids: readonly LocationId[],
): Promise<ReadonlyMap<LocationId, LocationSummary>> {
  const locations = await viewEntities(log, context, "location", ids);
  const regions = await viewEntities(log, context, "region", [...locations.values()].map(regionOf));
  return new Map(
    [...locations]
      .filter(([, view]) => regions.has(regionOf(view)))
      .map(([id, view]) => [
        id,
        {
          id,
          name: view.required("location.name", ({ name }) => name).value,
          regionId: regionOf(view),
          ...view.required("location.kind", (kind) => kind).value,
        },
      ]),
  );
}

/** The entity, or only that there is one, if it is not among those disclosed. */
export function referTo<T>(disclosed: ReadonlyMap<EntityId, T>, id: EntityId): Reference<T> {
  const entity = disclosed.get(id);
  return entity === undefined ? { disclosed: false } : { disclosed: true, entity };
}

async function projectLocations(
  log: EventLog,
  context: ReadContext,
  views: readonly EntityView[],
): Promise<LocationProjection[]> {
  const regionViews = await viewEntities(log, context, "region", views.map(regionOf));
  const regions = new Map<RegionId, RegionSummary>(
    [...regionViews].map(([id, view]) => [id, { id, name: nameOfRegion(view).value }]),
  );
  return views.map((view) => {
    const { discoverability } = view;
    return {
      id: view.id,
      version: view.version,
      ...(discoverability !== undefined && { discoverability }),
      name: view.required("location.name", ({ name }) => name),
      kind: view.required("location.kind", (kind) => kind),
      hex: view.required("location.position", ({ hex }) => hex),
      region: view.required("location.position", ({ regionId }) => referTo(regions, regionId)),
    };
  });
}

const regionOf = (location: EntityView): RegionId =>
  location.required("location.position", ({ regionId }) => regionId).value;

const nameOfRegion = (region: EntityView) => region.required("region.name", ({ name }) => name);
