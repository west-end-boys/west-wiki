/**
 * The application's own types and the KB contract's must describe the same
 * things until the gateway speaks the contract directly (#59). These tests are
 * type-level: `npm run typecheck` fails if the two drift apart.
 */
import { describe, expectTypeOf, it } from "vitest";

import type * as Contract from "@west-wiki/contract";

import type {
  CharacterLifecycleStatus,
  LifecycleOverrideTarget,
  LocationSummary,
  MembershipRole,
  RegionSummary,
} from "../index.js";
import type { ActorContext } from "./knowledge-base-gateway.js";

describe("the application's types agree with the KB contract", () => {
  it("on tiers and who a write is for", () => {
    expectTypeOf<Contract.Tier>().toEqualTypeOf<MembershipRole>();
    expectTypeOf<ActorContext["viewerRole"]>().toEqualTypeOf<
      Contract.AppendBatchRequest["actor"]["tier"]
    >();
  });

  it("on lifecycle states, each override being one the KB accepts", () => {
    expectTypeOf<
      Contract.CharacterProjection["lifecycleStatus"]["value"]
    >().toEqualTypeOf<CharacterLifecycleStatus>();
    expectTypeOf<LifecycleOverrideTarget>().toExtend<Contract.AssertableLifecycleStatus>();
  });

  it("on places", () => {
    expectTypeOf<Contract.LocationSummary>().toExtend<LocationSummary>();
    expectTypeOf<LocationSummary>().toExtend<Contract.LocationSummary>();
    expectTypeOf<Contract.RegionSummary>().toEqualTypeOf<RegionSummary>();
  });

  it("that a redacted value names no author", () => {
    expectTypeOf<Extract<Contract.Provenance, { redacted: true }>>().not.toHaveProperty("author");
  });
});
