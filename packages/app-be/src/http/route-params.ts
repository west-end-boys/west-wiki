import type { Request, Response } from "express";

import type { ApiError } from "../index.js";

/**
 * The `:characterId` route parameter, or undefined after answering 400 when it
 * is missing. Callers return immediately on undefined.
 */
export function requireCharacterId(req: Request, res: Response): string | undefined {
  const { characterId } = req.params;
  if (typeof characterId !== "string" || characterId.length === 0) {
    res.status(400).json({
      code: "INVALID_REQUEST",
      message: "Missing characterId route parameter.",
    } satisfies ApiError);
    return undefined;
  }
  return characterId;
}
