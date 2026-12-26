/**
 * ADR 005's location taxonomy is enforced by the type, so its tests are
 * type-level: `npm run typecheck` fails if a valid location is rejected, or if
 * an invalid one is accepted (an unused `@ts-expect-error` is an error).
 */
import { describe, expect, it } from "vitest";

import type { LocationSummary } from "./index.js";

describe("LocationSummary (ADR 005 taxonomy)", () => {
  it("is a settlement with a scale, or a point of interest without one", () => {
    const village: LocationSummary = {
      id: "marins-hold",
      name: "Marin's Hold",
      kind: "settlement",
      scale: "village",
      regionId: "gloaming",
    };
    const ruin: LocationSummary = {
      id: "myre-castle-ruins",
      name: "Myre Castle Ruins",
      kind: "point-of-interest",
      regionId: "gloaming",
    };

    expect([village.kind, ruin.kind]).toEqual(["settlement", "point-of-interest"]);
  });

  it("does not allow a point of interest to have a scale", () => {
    // A flat { kind, scale? } would permit a dungeon with a population.
    const dungeon: LocationSummary = {
      id: "bone-cave",
      name: "Bone Cave",
      kind: "point-of-interest",
      regionId: "gloaming",
      // @ts-expect-error - scale applies only to a settlement
      scale: "town",
    };

    expect(dungeon.kind).toBe("point-of-interest");
  });

  it("does not allow a settlement without a scale", () => {
    // @ts-expect-error - a settlement must say how big it is
    const nowhere: LocationSummary = { id: "nowhere", name: "Nowhere", kind: "settlement", regionId: "gloaming" };

    expect(nowhere.kind).toBe("settlement");
  });
});
