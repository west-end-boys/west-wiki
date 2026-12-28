import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * The options a character sheet offers for fields the rules close off -
 * alignment today, ancestry and class once campaign availability is resolved
 * (#134). Application-owned reference data, like the item catalog, and for the
 * same reason: a vocabulary has no history, provenance or redaction worth
 * keeping, which is what separates it from world state
 * (doc/adr/008-game-system-item-catalog.md).
 *
 * A character stores the option's **name**, which is what a sheet shows and
 * what older free-text records already hold. The `id` is the stable handle for
 * code that has to recognise one particular option.
 */
export interface CharacterOption {
  id: string;
  name: string;
}

export interface CharacterOptions {
  gameSystem: string;
  source: string;
  alignments: CharacterOption[];
  ancestries: CharacterOption[];
  /**
   * The core classes only. The Player's Guide adds regional classes, but those
   * are conditional on where a character starts and what the campaign has
   * unlocked, so they belong behind the campaign eligibility service rather
   * than in a definition set every player is offered
   * (doc/app-be/adr/006-campaign-capabilities-and-unlockable-content.md).
   */
  classes: CharacterOption[];
}

/** Read an options file, such as data/game-systems/shadowdark/character-options.json. */
export function readCharacterOptions(path: string): CharacterOptions {
  return characterOptionsFrom(JSON.parse(readFileSync(path, "utf8")));
}

/**
 * Validate parsed options and return them typed.
 *
 * Bad data fails loudly at load rather than reaching a sheet as a dropdown
 * that is quietly wrong: an empty list the sheet could offer nothing from, an
 * option with no name to store, a duplicate id, or two options sharing a name
 * that a saved character could not be told apart by.
 */
export function characterOptionsFrom(parsed: unknown): CharacterOptions {
  if (!isRecord(parsed)) throw new Error("Character options must be an object.");
  const { gameSystem, source, alignments } = parsed;
  if (typeof gameSystem !== "string" || gameSystem === "") {
    throw new Error("Character options need a gameSystem.");
  }
  if (typeof source !== "string") throw new Error("Character options need a source.");

  return {
    gameSystem,
    source,
    alignments: parseOptionList(alignments, "alignments"),
    ancestries: parseOptionList(parsed.ancestries, "ancestries"),
    classes: parseOptionList(parsed.classes, "classes"),
  };
}

function parseOptionList(value: unknown, field: string): CharacterOption[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`Character options need ${field}.`);
  }

  const ids = new Set<string>();
  const names = new Set<string>();
  return value.map((option) => {
    if (!isRecord(option)) throw new Error(`Each entry in ${field} must be an object.`);
    const { id, name } = option;
    if (typeof id !== "string" || id === "") {
      throw new Error(`Each entry in ${field} needs an id.`);
    }
    if (typeof name !== "string" || name === "") {
      throw new Error(`Entry "${id}" in ${field} needs a name.`);
    }
    if (ids.has(id)) throw new Error(`Entry "${id}" in ${field} is declared twice.`);
    if (names.has(name)) throw new Error(`${field} is named "${name}" twice.`);
    ids.add(id);
    names.add(name);
    return { id, name };
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The Shadowdark options that ship with the application.
 *
 * Rules data that ships with the code, so it is read from a known location in
 * the repository rather than configured, and read once on first use - the same
 * reasoning as `shadowdarkCatalog()`.
 */
const OPTIONS_PATH = fileURLToPath(
  new URL("../../../../data/game-systems/shadowdark/character-options.json", import.meta.url),
);

let cached: CharacterOptions | undefined;

export function shadowdarkCharacterOptions(): CharacterOptions {
  cached ??= readCharacterOptions(OPTIONS_PATH);
  return cached;
}
