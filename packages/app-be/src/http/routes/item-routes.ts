import type { Express, Request, Response } from "express";

import type { ItemCatalog } from "../../game-system/item-catalog.js";

/**
 * The game system's item catalog.
 *
 * Registered **before** the auth middleware, so it answers an anonymous
 * request. That is deliberate and is what the catalog is: rulebook reference
 * data - what a torch costs and how many arrows share a slot - with nothing
 * private in it and nothing specific to a campaign or a character. It is
 * application-owned reference data, not world state, so it is not a KB
 * gateway call either (doc/adr/008-game-system-item-catalog.md).
 */
export function registerItemRoutes(app: Express, catalog: ItemCatalog): void {
  app.get("/items", (_req: Request, res: Response) => {
    res.status(200).json(catalog);
  });
}
