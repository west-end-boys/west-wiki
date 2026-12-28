import { fileURLToPath } from "node:url";

import { readItemCatalog, type ItemCatalog } from "./item-catalog.js";

/**
 * The Shadowdark catalog that ships with the application.
 *
 * Unlike the map, which is campaign data and whose path is injected, the item
 * catalog is **rules data that ships with the code** - it changes when the
 * game system does, not when a deployment does. So it is read from a known
 * location in the repository rather than configured.
 *
 * Read once, on first use rather than at import, so merely importing a module
 * that mentions the catalog never touches the filesystem.
 */
const CATALOG_PATH = fileURLToPath(
  new URL("../../../../data/game-systems/shadowdark/items.json", import.meta.url),
);

let cached: ItemCatalog | undefined;

export function shadowdarkCatalog(): ItemCatalog {
  cached ??= readItemCatalog(CATALOG_PATH);
  return cached;
}
