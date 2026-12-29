import type { CatalogItem } from "./api.js";
import { ABILITIES, type GearEntry } from "./gear.js";

/**
 * Convert a shadowdarklings.net character export into our game data.
 *
 * Pure, with no DOM: the only thing it needs from outside is the item catalog,
 * which the sheet already fetches from `GET /items`.
 *
 * shadowdarklings publishes no schema, so everything here was established from
 * real exports. Three of its shapes are actively misleading and each has a test
 * naming the character it was found on:
 *
 * - `spellsKnown` is a comma-separated string, and one Witch spell is called
 *   "Oak, Ash, Thorn". Spells are read from `bonuses[]` instead, where each is
 *   a discrete record.
 * - `quantity` counts purchases, `totalUnits` counts items. Rations are bought
 *   once and arrive three at a time.
 * - A "Bag of coins" gear entry is how their sheet renders loose change. We
 *   compute coin slots from `gold`/`silver`/`copper`, so importing it would
 *   count the same coins twice.
 *
 * Talents, boons and a patron are read from `bonuses[]` alone. The issue that
 * asked for them expected a join with `levels[]`, which carries each talent's
 * description - but ADR 008 forbids storing that wording, because talent tables
 * are not in the licence's verbatim carve-out. With the description out of
 * scope, `levels[]` adds nothing `bonuses[]` does not already have.
 */
const SOURCE = "shadowdarklings.net";

/** Their rendering of loose change, which we count from the coin fields. */
const COINS_ENTRY = "bag of coins";

/** `sourceCategory` values. "Ability" (class and ancestry features) is not read. */
const TALENT = "Talent";
const BOON = "Boon";
const PATRON = "Patron";
const ABILITY = "Ability";

/** A talent kind whose choice is the stat it was spent on, e.g. "CON:+2". */
const STAT_BONUS = "StatBonus";

/** Source keys we read and replace, so the converted data holds no stale copy. */
const CONSUMED = new Set([
  "name",
  "XP",
  "maxHitPoints",
  "armorClass",
  "gold",
  "silver",
  "copper",
  "spellsKnown",
  "gearSlotsTotal",
  "gearSlotsUsed",
]);

export interface ImportedCharacter {
  /** The export's own name. The create form asks for this separately. */
  name: string;
  gameData: Record<string, unknown>;
  /** What was brought in, what was not, and anything that looked wrong. */
  notes: string[];
}

/**
 * Whether this looks like a shadowdarklings export rather than our own data.
 *
 * Our game data carries none of these keys, so any one of them is enough. A
 * character we have already imported is excluded by its own marker: unmapped
 * keys are preserved, so it still carries `rolledStats`, and converting twice
 * would re-read gear that no longer has `totalUnits`.
 */
export function looksLikeShadowdarklings(parsed: Record<string, unknown>): boolean {
  if (parsed.importedFrom === SOURCE) return false;
  return "rolledStats" in parsed || "gearSlotsTotal" in parsed || "activeSources" in parsed;
}

export function importShadowdarklings(
  parsed: Record<string, unknown>,
  catalog: readonly CatalogItem[],
): ImportedCharacter {
  const carried = carriedFrom(parsed.gear, catalog);
  const spells = spellsFrom(parsed.bonuses);
  const languages = splitList(parsed.languages);
  const bonuses = bonusesFrom(parsed.bonuses);
  const talents = talentsFrom(bonuses);

  const gameData: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (!CONSUMED.has(key)) gameData[key] = value;
  }

  gameData.xp = asNumber(parsed.XP, 0);
  gameData.stats = statsFrom(parsed.stats);
  gameData.hp = { current: asNumber(parsed.maxHitPoints, 0), max: asNumber(parsed.maxHitPoints, 0) };
  gameData.ac = asNumber(parsed.armorClass, 10);
  gameData.coins = {
    gp: asNumber(parsed.gold, 0),
    sp: asNumber(parsed.silver, 0),
    cp: asNumber(parsed.copper, 0),
  };
  gameData.gear = carried.gear;
  gameData.freeToCarry = carried.freeToCarry;
  gameData.spells = spells;
  gameData.languages = languages;
  gameData.talents = talents;
  gameData.importedFrom = SOURCE;

  return {
    name: typeof parsed.name === "string" ? parsed.name : "",
    gameData,
    notes: notesFor(parsed, carried, spells, languages, bonuses, talents),
  };
}

interface Carried {
  gear: GearEntry[];
  freeToCarry: string[];
}

/**
 * Split the export's gear into what fills slots and what rides along free.
 *
 * Their zero-slot entries are the official sheet's FREE TO CARRY box: the
 * backpack, a priest's holy symbol, loose change. Ours is a plain list, which
 * is what those need.
 */
function carriedFrom(raw: unknown, catalog: readonly CatalogItem[]): Carried {
  const carried: Carried = { gear: [], freeToCarry: [] };
  if (!Array.isArray(raw)) return carried;

  for (const item of raw) {
    if (!isRecord(item)) continue;
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (name === "") continue;
    if (withoutParenthetical(name).toLowerCase() === COINS_ENTRY) continue;

    const slots = asNumber(item.slots, 1);
    if (slots <= 0) {
      carried.freeToCarry.push(name);
      continue;
    }
    carried.gear.push(entryFor(name, unitsOf(item), slots, catalog));
  }
  return carried;
}

/** How many of the thing there are: three rations bought as one purchase. */
function unitsOf(item: Record<string, unknown>): number {
  return Math.max(1, asNumber(item.totalUnits, asNumber(item.quantity, 1)));
}

/**
 * One gear row.
 *
 * The catalog is preferred, because it carries `perSlot` and `firstFree`, which
 * the export does not. Failing that, the export's `slots` is the whole stack's
 * cost, so it has to be reshaped into our per-unit model to count the same.
 */
function entryFor(
  name: string,
  units: number,
  slots: number,
  catalog: readonly CatalogItem[],
): GearEntry {
  const match = matchFor(name, catalog);
  if (match) {
    const entry: GearEntry = {
      name: match.name,
      quantity: units,
      slots: match.slots,
      perSlot: match.perSlot,
      catalogId: match.id,
    };
    if (match.firstFree === true) entry.firstFree = true;
    return entry;
  }
  return units > slots
    ? { name, quantity: units, slots: 1, perSlot: Math.ceil(units / slots) }
    : { name, quantity: units, slots: Math.max(1, Math.round(slots / units)), perSlot: 1 };
}

/** Exact name first, then without a trailing note: "Caltrops (one bag)". */
function matchFor(name: string, catalog: readonly CatalogItem[]): CatalogItem | undefined {
  const exact = name.toLowerCase();
  const stripped = withoutParenthetical(name).toLowerCase();
  return (
    catalog.find((item) => item.name.toLowerCase() === exact) ??
    catalog.find((item) => item.name.toLowerCase() === stripped)
  );
}

function withoutParenthetical(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*$/, "").trim();
}

/** The six scores under our canonical names; the export abbreviates them. */
function statsFrom(raw: unknown): Record<string, number> {
  const source = isRecord(raw) ? raw : {};
  const stats: Record<string, number> = {};
  for (const ability of ABILITIES) {
    const value = source[ability.slice(0, 3).toUpperCase()] ?? source[ability];
    if (typeof value === "number" && Number.isFinite(value)) stats[ability] = value;
  }
  return stats;
}

/**
 * Spells, read from the bonus records rather than `spellsKnown`.
 *
 * Each is its own record, so a name containing a comma survives.
 */
function spellsFrom(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((bonus): bonus is Record<string, unknown> => isRecord(bonus))
    .filter((bonus) => typeof bonus.name === "string" && bonus.name.startsWith("Spell:"))
    .map((bonus) => (typeof bonus.bonusName === "string" ? bonus.bonusName.trim() : ""))
    .filter((name) => name !== "");
}

interface Bonus {
  name: string;
  bonusName: string;
  bonusTo: string;
  sourceName: string;
  sourceCategory: string;
  gainedAtLevel: number;
}

function bonusesFrom(raw: unknown): Bonus[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).map((bonus) => ({
    name: asText(bonus.name),
    bonusName: asText(bonus.bonusName),
    bonusTo: asText(bonus.bonusTo),
    sourceName: asText(bonus.sourceName),
    sourceCategory: asText(bonus.sourceCategory),
    gainedAtLevel: asNumber(bonus.gainedAtLevel, 1),
  }));
}

/**
 * Talents, patron boons and the patron, as lines for the sheet.
 *
 * A warlock carries the same talent twice - once as a Boon from his patron,
 * once as the Talent he rolled - and both apply, so the categories stay apart
 * rather than being deduplicated by name. A character may also roll one talent
 * at several levels and spend it differently each time, so nothing is grouped
 * by name either.
 *
 * Skipped: `TalentOrBoon`, which only records which branch a warlock took, and
 * any Talent record with an empty `bonusTo`, which states no effect. That
 * second rule is the only thing making one wizard talent look like two.
 */
function talentsFrom(bonuses: readonly Bonus[]): string[] {
  const lines: string[] = [];
  const patron = bonuses.find((bonus) => bonus.sourceCategory === PATRON);
  if (patron) lines.push(`Patron: ${choiceOf(patron)}`);

  for (const bonus of bonuses) {
    if (bonus.sourceCategory !== TALENT && bonus.sourceCategory !== BOON) continue;
    if (bonus.bonusTo === "") continue;
    const kind = bonus.sourceCategory === BOON ? " boon" : "";
    lines.push(
      `${bonus.sourceName} ${bonus.gainedAtLevel}${kind}: ${bonus.name} (${choiceOf(bonus)})`,
    );
  }
  return lines;
}

/**
 * What the player chose, which is not in a consistent field.
 *
 * A stat bonus spends itself on a stat, named in `bonusTo` ("CON:+2"). Where
 * `bonusName` merely repeats the record's own name it is noise and `bonusTo`
 * carries the choice - a fighter's Armor Mastery spent on a shield. Otherwise
 * `bonusName` holds it: a witch spending her fifth-level roll on casting
 * rather than Charisma, or a human naming the spell her Ambition applies to.
 */
function choiceOf(bonus: Bonus): string {
  if (bonus.bonusName === STAT_BONUS) return bonus.bonusTo;
  if (bonus.bonusName === bonus.name) return bonus.bonusTo;
  return bonus.bonusName;
}

function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** A comma-separated list, with "None" meaning empty. Safe for languages. */
function splitList(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "None") return [];
  return trimmed
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
}

/** Talents are recorded per level, and only odd levels grant one. */
function talentCount(parsed: Record<string, unknown>): number {
  const levels = Array.isArray(parsed.levels) ? parsed.levels : [];
  const rolls = [...levels, parsed.ambitionTalentLevel];
  return rolls.filter(
    (entry) =>
      isRecord(entry) && typeof entry.talentRolledName === "string" && entry.talentRolledName !== "",
  ).length;
}

function notesFor(
  parsed: Record<string, unknown>,
  carried: Carried,
  spells: string[],
  languages: string[],
  bonuses: readonly Bonus[],
  talents: readonly string[],
): string[] {
  const items = carried.gear.length + carried.freeToCarry.length;
  const imported = talents.filter((line) => !line.startsWith("Patron:")).length;
  const notes = [
    `Imported ${items} items, ${spells.length} spells, ${languages.length} languages, ` +
      `${imported} talents.`,
  ];

  // Spells and extra languages are "Ability" records too, and both are
  // imported, so counting the category wholesale would claim they were not.
  const abilities = bonuses.filter(
    (bonus) =>
      bonus.sourceCategory === ABILITY &&
      !bonus.name.startsWith("Spell:") &&
      bonus.bonusTo !== "Languages",
  ).length;
  if (abilities > 0) {
    notes.push(`${abilities} class and ancestry abilities were not imported.`);
  }

  const rolls = talentCount(parsed);
  if (rolls !== imported) {
    notes.push(
      `The export records ${rolls} talent rolls but describes ${imported}; ` +
        `the ${imported} described were used.`,
    );
  }

  const declared = splitList(parsed.spellsKnown).length;
  if (declared !== spells.length) {
    notes.push(
      `The export's spell list reads as ${declared} names but describes ${spells.length} spells, ` +
        `because a spell name contains a comma. The ${spells.length} were used.`,
    );
  }
  return notes;
}

function asNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
