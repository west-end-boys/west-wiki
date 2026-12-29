import type { NextFunction, Request, Response } from "express";

import { hasAtLeast } from "../domain/role.js";
import type { ApiError, MembershipRole } from "../index.js";

/**
 * Requires an authenticated campaign member at or above the requested role.
 * Authentication middleware must run first.
 *
 * The ranking is `hasAtLeast`'s, which is ADR 004's single ordering. This
 * check used to keep its own table; beyond the risk of the two drifting, they
 * disagreed about a role in neither - the local one admitted it, because
 * `undefined < 1` is false. `hasAtLeast` denies it, because `undefined >= 1`
 * is false too. Same missing entry, opposite answers, and only one of them is
 * safe.
 */
export function requireRole(minimum: MembershipRole) {
  return function roleMiddleware(
    req: Request,
    res: Response,
    next: NextFunction,
  ): void {
    const context = req.viewerContext;
    if (!context) {
      throw new Error("viewerContext missing - auth middleware did not run");
    }

    if (!hasAtLeast(context.viewerRole, minimum)) {
      res.status(403).json({
        code: "FORBIDDEN",
        message: `This action requires ${minimum} authority or higher.`,
      } satisfies ApiError);
      return;
    }

    next();
  };
}
