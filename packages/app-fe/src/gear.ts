/**
 * Shadowdark gear slots.
 *
 * A character carries a number of items equal to their Strength or 10,
 * whichever is higher; a Fighter adds their Constitution modifier when it is
 * positive (Hauler). Most items fill one slot, bulky ones more, and some share
 * one - 20 arrows, 3 rations, 10 iron spikes. The first backpack and the first
 * 100 coins cost nothing to carry. Shadowdark RPG pp. 33-37.
 *
 * Kept apart from the page because these are rules, not presentation: the
 * awkward cases - coins at exactly 100 against 101, a Fighter whose
 * Constitution modifier is negative, a bundle that does not divide evenly -
 * are worth testing directly rather than through a rendered sheet.
 */

/** The fewest items anyone can carry, however weak (Shadowdark p. 35). */
const MINIMUM_CAPACITY = 10;

/** Coins are counted by the coin, whatever it is worth. */
const COINS_PER_SLOT = 100;

/** The class that gets Hauler (Shadowdark p. 18). `class` is free text. */
const HAULER_CLASS = "fighter";

/** No ability modifier goes beyond +4 or below -4 (Shadowdark p. 15). */
const MAX_ABILITY_MODIFIER = 4;

/** The six ability scores, in the order the sheet shows them. */
export const ABILITIES = [
  "strength",
  "dexterity",
  "constitution",
  "intelligence",
  "wisdom",
  "charisma",
] as const;

export type Ability = (typeof ABILITIES)[number];

/**
 * One item a character carries. Self-contained by ADR 008: it holds what is
 * needed to count it, so a character record still means the same thing if the
 * catalog is later corrected. `catalogId` is where it came from, if anywhere.
 */
export interface GearEntry {
  name: string;
  quantity: number;
  /** Slots one unit fills. */
  slots: number;
  /** How many units share a slot. */
  perSlot: number;
  /** True where the first one costs no slot - a backpack. */
  firstFree?: boolean;
  catalogId?: string;
}

/**
 * One ability score, under whichever of its names this character carries.
 *
 * The canonical key is the long name, written by the sheet since #131. Two
 * older spellings are still in stored data and are read, never written: the
 * three-letter form the sheet used to save, and the upper-case form that the
 * raw game-data box let people type. A character is corrected the first time
 * anyone saves them, so this fallback shrinks over time rather than being a
 * permanent second vocabulary.
 */
export function abilityScore(
  gameData: Record<string, unknown>,
  ability: Ability,
): number | undefined {
  const stats = asRecord(gameData.stats);
  const short = ability.slice(0, 3);
  for (const key of [ability, short, short.toUpperCase()]) {
    const value = stats[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return undefined;
}

/**
 * Shadowdark's ability modifier, from the stats table (Shadowdark RPG p. 15):
 * (score - 10) / 2 rounded down, capped at -4 and +4. A missing or unreadable
 * score is a 0.
 */
export function abilityModifier(score: unknown): number {
  if (typeof score !== "number" || !Number.isFinite(score)) return 0;
  const modifier = Math.floor((score - 10) / 2);
  return Math.min(MAX_ABILITY_MODIFIER, Math.max(-MAX_ABILITY_MODIFIER, modifier));
}

/**
 * How many gear slots this character has.
 *
 * Hauler only ever helps: a Fighter with a poor Constitution carries what
 * anyone of their Strength carries, rather than less.
 */
export function carryCapacity(gameData: Record<string, unknown>): number {
  const base = Math.max(MINIMUM_CAPACITY, abilityScore(gameData, "strength") ?? 0);
  const isHauler =
    typeof gameData.class === "string" &&
    gameData.class.trim().toLowerCase() === HAULER_CLASS;
  const hauler = isHauler
    ? Math.max(0, abilityModifier(abilityScore(gameData, "constitution")))
    : 0;
  return base + hauler;
}

/**
 * How many slots this character's gear and coins take.
 *
 * One rule covers bundles, the free backpack and the free first hundred coins:
 * take away what is carried free, then round what remains up to whole slots.
 */
export function slotsUsed(
  gear: readonly GearEntry[],
  gameData: Record<string, unknown>,
): number {
  const carried = gear.reduce(
    (total, item) =>
      total + slotsFor(item.quantity, item.perSlot, item.slots, item.firstFree === true ? 1 : 0),
    0,
  );
  return carried + slotsFor(coinCount(gameData), COINS_PER_SLOT, 1, COINS_PER_SLOT);
}

/** Read a character's gear, accepting both the structured and the legacy shapes. */
export function readGear(gameData: Record<string, unknown>): GearEntry[] {
  const raw = gameData.gear;
  if (!Array.isArray(raw)) return [];

  const entries: GearEntry[] = [];
  for (const item of raw) {
    // Gear used to be one plain line per item, and those drafts still open.
    if (typeof item === "string") {
      const name = item.trim();
      if (name !== "") entries.push({ name, quantity: 1, slots: 1, perSlot: 1 });
      continue;
    }
    if (!isRecord(item)) continue;
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (name === "") continue;

    const entry: GearEntry = {
      name,
      quantity: asNumber(item.quantity, 1),
      slots: asNumber(item.slots, 1),
      perSlot: asNumber(item.perSlot, 1),
    };
    if (item.firstFree === true) entry.firstFree = true;
    if (typeof item.catalogId === "string") entry.catalogId = item.catalogId;
    entries.push(entry);
  }
  return entries;
}

/** Every coin the character carries, of any denomination. */
function coinCount(gameData: Record<string, unknown>): number {
  const coins = asRecord(gameData.coins);
  return asNumber(coins.gp, 0) + asNumber(coins.sp, 0) + asNumber(coins.cp, 0);
}

/** Slots for `quantity` units, after `free` of them are carried for nothing. */
function slotsFor(quantity: number, perSlot: number, slots: number, free: number): number {
  const charged = Math.max(0, quantity - free);
  if (charged === 0) return 0;
  return Math.ceil(charged / Math.max(1, perSlot)) * Math.max(0, slots);
}

function asNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
