import type { LocationSummary, ViewerRole } from "../index.js";
import { hasAtLeast } from "../domain/role.js";
import type { ViewerContext } from "./knowledge-base-gateway.js";

const VIEWER_ROLES: ReadonlySet<string> = new Set<ViewerRole>([
  "ANONYMOUS",
  "PLAYER",
  "GM",
  "ADMINISTRATOR",
]);

/**
 * A location as the stand-in KBs are seeded with it: the projection, plus the
 * lowest viewer tier that may see it (the map's `visibleTo`; app ADR 004's
 * tiers). Absent means everyone, for hand-written test seeds; the map loader
 * requires it (data/maps/README.md: "There is no default").
 *
 * This stands in for the real KB's per-viewer visibility (system ADR 004),
 * which can say one party has found a ruin and another has not. A tier floor
 * cannot; it only decides who may ever see a place.
 */
export type SeedLocation = LocationSummary & { visibleTo?: ViewerRole };

/**
 * The locations `context` may see, without their floors. Shared by both
 * stand-in KBs so they cannot disagree. A floor that is not a known tier hides
 * the place from everyone: a typo conceals rather than reveals.
 */
export function visibleLocations(
  locations: SeedLocation[],
  context: ViewerContext,
): LocationSummary[] {
  return locations.filter((location) => mayView(location, context)).map(withoutFloor);
}

function mayView(location: SeedLocation, context: ViewerContext): boolean {
  // The system context reads on the application's behalf: no floor applies.
  if (context.viewerRole === "SYSTEM") return true;
  if (location.visibleTo === undefined) return true;
  if (!VIEWER_ROLES.has(location.visibleTo)) return false;
  return hasAtLeast(context.viewerRole, location.visibleTo);
}

function withoutFloor(location: SeedLocation): LocationSummary {
  const summary = structuredClone(location);
  delete summary.visibleTo;
  return summary;
}
