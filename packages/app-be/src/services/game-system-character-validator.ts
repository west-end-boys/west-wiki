import { DomainError } from "../domain/domain-error.js";
import type { CharacterOption, CharacterOptions } from "../game-system/character-options.js";

const SHADOWDARK_COMMON_REQUIRED_FIELDS = [
  "level",
  "xp",
  "ancestry",
  "stats",
  "hp",
  "background",
  "alignment",
  "gear",
] as const;

const SHADOWDARK_LEVEL_ONE_REQUIRED_FIELDS = [
  "class",
  "talents",
  "title",
] as const;

function hasValue(gameData: Record<string, unknown>, field: string): boolean {
  if (!(field in gameData)) return false;

  const value = gameData[field];
  if (value === null || value === undefined) return false;
  if (typeof value === "string" && value.trim().length === 0) return false;

  return true;
}

/** The fields whose values the rules close off, and where each one's options live. */
const OPTION_FIELDS: ReadonlyArray<{
  field: string;
  offered: (options: CharacterOptions) => readonly CharacterOption[];
}> = [
  { field: "ancestry", offered: (options) => options.ancestries },
  { field: "class", offered: (options) => options.classes },
  { field: "alignment", offered: (options) => options.alignments },
];

/** A stored name and an offered one are the same option if they differ only in case or spacing. */
function sameOption(stored: string, offered: string): boolean {
  return stored.trim().toLowerCase() === offered.trim().toLowerCase();
}

/**
 * Refuse a character whose ancestry, class or alignment is not one of the game
 * system's options (#211). Checked at activation rather than on every save, so
 * a draft may hold older free text or an import while it is being edited.
 * Campaign-specific options (regional classes) wait on #61.
 */
function validateClosedOptions(
  gameSystem: string,
  gameData: Record<string, unknown>,
  options: CharacterOptions,
): void {
  const unlistedFields = OPTION_FIELDS.flatMap(({ field, offered }) => {
    // An empty field is the completeness check's business: a 0-level
    // character rightly has no class yet.
    if (!hasValue(gameData, field)) return [];
    const value = gameData[field];
    const isListed =
      typeof value === "string" && offered(options).some((option) => sameOption(value, option.name));
    return isListed ? [] : [{ field, value }];
  });

  if (unlistedFields.length > 0) {
    throw new DomainError(
      "INVALID_GAME_DATA",
      "Shadowdark character data uses values that are not among the game's options.",
      { gameSystem, unlistedFields },
    );
  }
}

/**
 * Validates the activation-readiness fields that the Shadowdark rules clearly
 * require, and - when the game system's options are given - that ancestry,
 * class and alignment are among them. Nested shapes (stats, gear, talents,
 * spells, etc.) remain deliberately flexible until the gameData schema is
 * designed explicitly.
 */
export function validateGameSystemCharacterData(
  gameSystem: string,
  gameData: Record<string, unknown>,
  options?: CharacterOptions,
): void {
  if (gameSystem !== "shadowdark") return;

  const missingFields: string[] = SHADOWDARK_COMMON_REQUIRED_FIELDS.filter(
    (field) => !hasValue(gameData, field),
  );

  const level = gameData.level;
  if (
    typeof level === "number" &&
    Number.isInteger(level) &&
    level >= 1
  ) {
    missingFields.push(
      ...SHADOWDARK_LEVEL_ONE_REQUIRED_FIELDS.filter(
        (field) => !hasValue(gameData, field),
      ),
    );
  }

  if (missingFields.length > 0) {
    throw new DomainError(
      "INVALID_GAME_DATA",
      "Shadowdark character data is incomplete for activation.",
      { gameSystem, missingFields },
    );
  }

  if (
    typeof level !== "number" ||
    !Number.isInteger(level) ||
    level < 0 ||
    level > 10
  ) {
    throw new DomainError(
      "INVALID_GAME_DATA",
      "Shadowdark character level must be an integer from 0 through 10.",
      { gameSystem, field: "level", value: level },
    );
  }

  const xp = gameData.xp;
  if (typeof xp !== "number" || !Number.isInteger(xp) || xp < 0) {
    throw new DomainError(
      "INVALID_GAME_DATA",
      "Shadowdark character XP must be a non-negative integer.",
      { gameSystem, field: "xp", value: xp },
    );
  }

  if (options) validateClosedOptions(gameSystem, gameData, options);
}
