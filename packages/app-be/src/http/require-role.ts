import type { NextFunction, Request, Response } from "express";

import type { ApiError, MembershipRole } from "../index.js";

const ROLE_RANK: Record<MembershipRole, number> = {
  PLAYER: 1,
  GM: 2,
  ADMINISTRATOR: 3,
};

/**
 * Requires an authenticated campaign member at or above the requested role.
 * Authentication middleware must run first.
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

    if (ROLE_RANK[context.viewerRole] < ROLE_RANK[minimum]) {
      res.status(403).json({
        code: "FORBIDDEN",
        message: `This action requires ${minimum} authority or higher.`,
      } satisfies ApiError);
      return;
    }

    next();
  };
}
