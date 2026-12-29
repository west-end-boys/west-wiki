import type { Tier, UserId } from "./vocabulary.js";

/** Who a write is on behalf of. Always a campaign member. */
export interface Actor {
  userId: UserId;
  tier: Tier;
}

/**
 * Who a read is resolved for.
 *
 * `system` sees every entry, hidden or not, and exists for validating
 * application workflows. Its results must never reach a person: not an HTTP
 * response, a notification, or an LLM prompt built for a player (ADR 006).
 */
export type ReadContext =
  | { kind: "system" }
  | { kind: "viewer"; tier: "ANONYMOUS" }
  | { kind: "viewer"; tier: Tier; userId: UserId };

/** The HTTP headers a read context travels in. */
export const CONTEXT_HEADERS = {
  context: "X-KB-Context",
  viewerTier: "X-KB-Viewer-Tier",
  viewerUserId: "X-KB-Viewer-User-Id",
} as const;
