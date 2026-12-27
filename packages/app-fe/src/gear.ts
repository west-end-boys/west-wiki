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

/**
 * Both spellings of an ability score, because both exist in live data. The
 * sheet writes `stats.str` and `stats.con`; characters seeded by the dev
 * server (`packages/app-be/src/dev-server.ts`) carry `strength` and
 * `constitution`. Reading only one would silently give a 14-Strength Tordek
 * the 10-slot minimum, and capacity failing quietly is worse than either
 * spelling winning.
 */
const STRENGTH_KEYS = ["str", "strength"] as const;
const CONSTITUTION_KEYS = ["con", "constitution"] as const;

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

/** Shadowdark's ability modifier. A missing or unreadable score is a 0. */
export function abilityModifier(score: unknown): number {
  return typeof score === "number" && Number.isFinite(score)
    ? Math.floor((score - 10) / 2)
    : 0;
}

/**
 * How many gear slots this character has.
 *
 * Hauler only ever helps: a Fighter with a poor Constitution carries what
 * anyone of their Strength carries, rather than less.
 */
export function carryCapacity(gameData: Record<string, unknown>): number {
  const stats = asRecord(gameData.stats);
  const base = Math.max(MINIMUM_CAPACITY, score(stats, STRENGTH_KEYS) ?? 0);
  const isHauler =
    typeof gameData.class === "string" &&
    gameData.class.trim().toLowerCase() === HAULER_CLASS;
  const hauler = isHauler ? Math.max(0, abilityModifier(score(stats, CONSTITUTION_KEYS))) : 0;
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

/** An ability score under whichever of its names this character uses. */
function score(stats: Record<string, unknown>, keys: readonly string[]): number | undefined {
  for (const key of keys) {
    const value = stats[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return undefined;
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
