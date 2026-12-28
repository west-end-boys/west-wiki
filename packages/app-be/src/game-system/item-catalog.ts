import { readFileSync } from "node:fs";

/**
 * The catalog of item types for a game system - application-owned reference
 * data, not world state (doc/adr/008-game-system-item-catalog.md). An item
 * *type* has no history, provenance or redaction worth keeping, which is what
 * separates it from a specific item in the world.
 *
 * A character's gear carries its own copy of what it needs, with at most a
 * reference back to the entry it came from, so a character record still means
 * the same thing if this file is later corrected.
 */
export type ItemCategory = "gear" | "armor" | "weapon" | "kit";

export interface ArmorDetails {
  /** Armor class this sets, absent for a shield, which adds instead. */
  ac?: number;
  /** What a shield adds to armor class. */
  acBonus?: number;
  addsDexModifier: boolean;
  properties: string[];
}

export interface WeaponDetails {
  kind: "melee" | "ranged" | "melee-or-ranged";
  ranges: string[];
  damage: string;
  /** The larger die, when the weapon is used two-handed. */
  versatileDamage?: string;
  properties: string[];
}

export interface KitContent {
  itemId: string;
  quantity: number;
}

export interface KitDetails {
  contents: KitContent[];
}

export interface CatalogItem {
  id: string;
  name: string;
  category: ItemCategory;
  /**
   * The book's listed price in copper pieces, or null where the book gives no
   * fixed price - a gem's worth varies.
   */
  costCp: number | null;
  /** How many units `costCp` buys: arrows are priced in twenties. */
  costQuantity: number;
  /** Gear slots one unit fills. */
  slots: number;
  /** How many units share a single slot. */
  perSlot: number;
  /** Set only where the first one costs no slot - a backpack. */
  firstFree?: boolean;
  armor?: ArmorDetails;
  weapon?: WeaponDetails;
  kit?: KitDetails;
  description: string;
}

export interface ItemCatalog {
  gameSystem: string;
  source: string;
  items: CatalogItem[];
}

const CATEGORIES: ReadonlySet<string> = new Set<ItemCategory>([
  "gear",
  "armor",
  "weapon",
  "kit",
]);

/** Read a catalog file, such as data/game-systems/shadowdark/items.json. */
export function readItemCatalog(path: string): ItemCatalog {
  return itemCatalogFrom(JSON.parse(readFileSync(path, "utf8")));
}

/**
 * Validate a parsed catalog and return it typed.
 *
 * Bad data fails loudly at load rather than producing a sheet that counts
 * slots wrongly: a duplicate id, an unknown category, a negative cost, a
 * quantity or slot count below one, or a kit naming an item the catalog does
 * not have.
 */
export function itemCatalogFrom(parsed: unknown): ItemCatalog {
  if (!isRecord(parsed)) throw new Error("Item catalog must be an object.");
  const { gameSystem, source, items } = parsed;
  if (typeof gameSystem !== "string" || gameSystem === "") {
    throw new Error("Item catalog needs a gameSystem.");
  }
  if (typeof source !== "string") throw new Error("Item catalog needs a source.");
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error("Item catalog needs items.");
  }

  const seen = new Set<string>();
  const parsedItems = items.map((item) => parseItem(item, seen));

  for (const item of parsedItems) {
    for (const content of item.kit?.contents ?? []) {
      if (!seen.has(content.itemId)) {
        throw new Error(
          `Kit "${item.id}" contains "${content.itemId}", which the catalog does not have.`,
        );
      }
    }
  }

  return { gameSystem, source, items: parsedItems };
}

function parseItem(value: unknown, seen: Set<string>): CatalogItem {
  if (!isRecord(value)) throw new Error("Each catalog item must be an object.");
  const id = value.id;
  if (typeof id !== "string" || id === "") throw new Error("Each catalog item needs an id.");
  if (seen.has(id)) throw new Error(`Catalog item "${id}" is declared twice.`);
  seen.add(id);

  const where = `Catalog item "${id}"`;
  if (typeof value.name !== "string" || value.name === "") {
    throw new Error(`${where} needs a name.`);
  }
  if (typeof value.category !== "string" || !CATEGORIES.has(value.category)) {
    throw new Error(`${where} has category "${String(value.category)}", not one of ${[...CATEGORIES].join(", ")}.`);
  }
  if (value.costCp !== null && !isWholeAtLeast(value.costCp, 0)) {
    throw new Error(`${where} has cost "${String(value.costCp)}", not a whole number of copper pieces or null.`);
  }
  if (!isWholeAtLeast(value.costQuantity, 1)) {
    throw new Error(`${where} must have a costQuantity of at least 1.`);
  }
  if (!isWholeAtLeast(value.slots, 1)) throw new Error(`${where} must fill at least one slot.`);
  if (!isWholeAtLeast(value.perSlot, 1)) {
    throw new Error(`${where} must have at least one unit per slot.`);
  }
  if (typeof value.description !== "string" || value.description === "") {
    throw new Error(`${where} needs a description.`);
  }

  return value as unknown as CatalogItem;
}

function isWholeAtLeast(value: unknown, minimum: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= minimum;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
