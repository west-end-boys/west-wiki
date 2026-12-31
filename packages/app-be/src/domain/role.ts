import type { MembershipRole, ViewerRole } from "../index.js";

/** The tiers a membership can hold, lowest first. ANONYMOUS is the absence of one. */
const MEMBERSHIP_ROLES: readonly MembershipRole[] = ["PLAYER", "GM", "ADMINISTRATOR"];

export function isMembershipRole(value: unknown): value is MembershipRole {
  return typeof value === "string" && (MEMBERSHIP_ROLES as readonly string[]).includes(value);
}

const ROLE_RANK: Record<ViewerRole, number> = {
  ANONYMOUS: 0,
  PLAYER: 1,
  GM: 2,
  ADMINISTRATOR: 3,
};

/**
 * Rank comparison per doc/app-be/adr/004-role-based-permission-tiers.md:
 * each tier includes every tier below it. Prefer this over comparing role
 * names directly so "GM or higher" checks stay correct as tiers are added.
 */
export function hasAtLeast(role: ViewerRole, required: ViewerRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[required];
}

/** Sort order for lists of people: higher tiers first. */
export function byRankDescending(a: ViewerRole, b: ViewerRole): number {
  return ROLE_RANK[b] - ROLE_RANK[a];
}
