import type { Express, Request, Response } from "express";

import type { CharacterOptions } from "../../game-system/character-options.js";

/**
 * The options a character sheet offers for fields the rules close off.
 *
 * Registered **before** the auth middleware, for the same reason `GET /items`
 * is (#120): this is rulebook vocabulary - the three alignments a character may
 * hold - with nothing private in it and nothing specific to a campaign or a
 * character. It is application-owned reference data, not world state, so it is
 * not a KB gateway call either (doc/adr/008-game-system-item-catalog.md).
 *
 * Ancestry and class will be served from here too, but only once campaign
 * availability is resolved (#134) - a definition set with no availability layer
 * in front of it would offer every player a regional class. See
 * doc/app-be/adr/006-campaign-capabilities-and-unlockable-content.md.
 */
export function registerCharacterOptionRoutes(app: Express, options: CharacterOptions): void {
  app.get("/character-options", (_req: Request, res: Response) => {
    res.status(200).json(options);
  });
}
