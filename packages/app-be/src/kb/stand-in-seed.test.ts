import { describe, expect, it } from "vitest";

import type { ViewerContext } from "./knowledge-base-gateway.js";
import { canSeeDetail } from "./stand-in-seed.js";

/**
 * The rule is tested directly, not only through the gateways, because its
 * CAMPAIGN branch is unreachable from `getCharacterHistory` — an anonymous
 * viewer cannot discover a character, so history returns null before visibility
 * is consulted. Mutation testing found that branch unexercised, and "it mirrors
 * the KB's canSee" is not a claim a test suite can check.
 *
 * Mirrors packages/kb/src/visibility/visibility.ts; both go away with #181.
 */
describe("canSeeDetail", () => {
  const OWNER_ID = "player-1";
  const owner: ViewerContext = { userId: OWNER_ID, viewerRole: "PLAYER" };
  const otherPlayer: ViewerContext = { userId: "player-2", viewerRole: "PLAYER" };
  const gm: ViewerContext = { userId: "gm-1", viewerRole: "GM" };
  const admin: ViewerContext = { userId: "admin-1", viewerRole: "ADMINISTRATOR" };
  const anonymous: ViewerContext = { viewerRole: "ANONYMOUS" };
  const system: ViewerContext = { viewerRole: "SYSTEM" };

  it("shows PUBLIC detail to everyone, signed in or not", () => {
    for (const context of [owner, otherPlayer, gm, admin, anonymous]) {
      expect(canSeeDetail("PUBLIC", context, OWNER_ID), context.viewerRole).toBe(true);
    }
  });

  it("shows CAMPAIGN detail to any member but not to an anonymous viewer", () => {
    for (const context of [owner, otherPlayer, gm, admin]) {
      expect(canSeeDetail("CAMPAIGN", context, OWNER_ID), context.viewerRole).toBe(true);
    }
    expect(canSeeDetail("CAMPAIGN", anonymous, OWNER_ID)).toBe(false);
  });

  it("shows OWNER detail to the owner and to GMs, and to nobody else", () => {
    expect(canSeeDetail("OWNER", owner, OWNER_ID)).toBe(true);
    expect(canSeeDetail("OWNER", gm, OWNER_ID)).toBe(true);
    expect(canSeeDetail("OWNER", admin, OWNER_ID)).toBe(true);
    expect(canSeeDetail("OWNER", otherPlayer, OWNER_ID)).toBe(false);
    expect(canSeeDetail("OWNER", anonymous, OWNER_ID)).toBe(false);
  });

  it("shows GM_ONLY detail to GMs alone, not even to the owner", () => {
    expect(canSeeDetail("GM_ONLY", gm, OWNER_ID)).toBe(true);
    expect(canSeeDetail("GM_ONLY", admin, OWNER_ID)).toBe(true);
    expect(canSeeDetail("GM_ONLY", owner, OWNER_ID)).toBe(false);
    expect(canSeeDetail("GM_ONLY", otherPlayer, OWNER_ID)).toBe(false);
    expect(canSeeDetail("GM_ONLY", anonymous, OWNER_ID)).toBe(false);
  });

  it("shows every level to the system context, which reads on no one's behalf", () => {
    // ADR 006: the system context sees every entry so a workflow can validate
    // against what is really there. Its results must never reach a person.
    for (const level of ["PUBLIC", "CAMPAIGN", "OWNER", "GM_ONLY"] as const) {
      expect(canSeeDetail(level, system, OWNER_ID), level).toBe(true);
    }
  });
});
