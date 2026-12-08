import { DomainError } from "../domain/domain-error.js";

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

/**
 * Validates only activation-readiness fields that the Shadowdark rules clearly
 * require. Nested shapes (stats, gear, talents, spells, etc.) remain deliberately
 * flexible until the gameData schema is designed explicitly.
 */
export function validateGameSystemCharacterData(
  gameSystem: string,
  gameData: Record<string, unknown>,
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
}
