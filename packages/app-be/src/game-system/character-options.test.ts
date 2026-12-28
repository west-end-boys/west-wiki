import { describe, expect, it } from "vitest";

import {
  characterOptionsFrom,
  shadowdarkCharacterOptions,
  type CharacterOptions,
} from "./character-options.js";

/**
 * The options a character sheet offers for fields the rules close off.
 *
 * The shipped file is checked for what the rulebook actually says, and the
 * validator for the mistakes that would otherwise reach a sheet as a silently
 * wrong dropdown.
 */
function optionsWith(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    gameSystem: "shadowdark",
    source: "Shadowdark RPG p. 27",
    alignments: [
      { id: "lawful", name: "Lawful" },
      { id: "chaotic", name: "Chaotic" },
    ],
    ancestries: [{ id: "human", name: "Human" }],
    classes: [{ id: "fighter", name: "Fighter" }],
    ...overrides,
  };
}

describe("the shipped Shadowdark character options", () => {
  const options: CharacterOptions = shadowdarkCharacterOptions();

  it("offers exactly the three alignments the rules name", () => {
    expect(options.alignments.map((alignment) => alignment.name)).toEqual([
      "Lawful",
      "Neutral",
      "Chaotic",
    ]);
  });

  it("offers the six ancestries of the base rulebook", () => {
    expect(options.ancestries.map((ancestry) => ancestry.name)).toEqual([
      "Dwarf",
      "Elf",
      "Goblin",
      "Half-Orc",
      "Halfling",
      "Human",
    ]);
  });

  it("offers the four core classes", () => {
    expect(options.classes.map((characterClass) => characterClass.name)).toEqual([
      "Fighter",
      "Priest",
      "Thief",
      "Wizard",
    ]);
  });

  it("offers no regional class until campaign availability decides who may take one", () => {
    // app ADR 006: definitions describe what exists, campaign state determines
    // what is available. Shipping the Player's Guide classes here, with no
    // availability layer in front of them, would offer every player a Sea Wolf.
    const names = options.classes.map((characterClass) => characterClass.name);

    expect(names).not.toContain("Warlock");
    expect(names).not.toContain("Sea Wolf");
    expect(names).not.toContain("Ras-Godai");
  });

  it("names a class by the value the Hauler rule matches on", () => {
    // packages/app-fe/src/gear.ts compares the stored class, lowercased, to
    // "fighter". A dropdown storing this name is what makes that reliable.
    const fighter = options.classes.find((characterClass) => characterClass.id === "fighter");

    expect(fighter?.name.toLowerCase()).toBe("fighter");
  });

  it("names the game system and cites where the values come from", () => {
    expect(options.gameSystem).toBe("shadowdark");
    expect(options.source).toContain("Shadowdark");
  });

  it("is read once and handed back the same object", () => {
    expect(shadowdarkCharacterOptions()).toBe(options);
  });
});

describe("validating character options", () => {
  it("accepts a well-formed file", () => {
    const options = characterOptionsFrom(optionsWith());

    expect(options.alignments).toHaveLength(2);
    expect(options.ancestries).toHaveLength(1);
    expect(options.classes).toHaveLength(1);
  });

  it("rejects an empty ancestry list", () => {
    expect(() => characterOptionsFrom(optionsWith({ ancestries: [] }))).toThrow(/ancestries/);
  });

  it("rejects an empty class list", () => {
    expect(() => characterOptionsFrom(optionsWith({ classes: [] }))).toThrow(/classes/);
  });

  it("rejects a duplicate class id as readily as a duplicate alignment", () => {
    expect(() =>
      characterOptionsFrom(
        optionsWith({
          classes: [
            { id: "fighter", name: "Fighter" },
            { id: "fighter", name: "Pit Fighter" },
          ],
        }),
      ),
    ).toThrow(/declared twice/);
  });

  it("rejects a file that is not an object", () => {
    expect(() => characterOptionsFrom([])).toThrow(/must be an object/);
  });

  it("rejects a file with no game system", () => {
    expect(() => characterOptionsFrom(optionsWith({ gameSystem: "" }))).toThrow(/gameSystem/);
  });

  it("rejects a file with no source", () => {
    expect(() => characterOptionsFrom(optionsWith({ source: 7 }))).toThrow(/source/);
  });

  it("rejects an empty alignment list, which would leave the sheet nothing to offer", () => {
    expect(() => characterOptionsFrom(optionsWith({ alignments: [] }))).toThrow(/alignments/);
  });

  it("rejects an option with no name, because the name is what a character stores", () => {
    expect(() =>
      characterOptionsFrom(optionsWith({ alignments: [{ id: "lawful", name: "" }] })),
    ).toThrow(/needs a name/);
  });

  it("rejects an option with no id", () => {
    expect(() =>
      characterOptionsFrom(optionsWith({ alignments: [{ name: "Lawful" }] })),
    ).toThrow(/needs an id/);
  });

  it("rejects a duplicate id", () => {
    expect(() =>
      characterOptionsFrom(
        optionsWith({
          alignments: [
            { id: "lawful", name: "Lawful" },
            { id: "lawful", name: "Also lawful" },
          ],
        }),
      ),
    ).toThrow(/declared twice/);
  });

  it("rejects two options sharing a name, which a sheet could not tell apart", () => {
    expect(() =>
      characterOptionsFrom(
        optionsWith({
          alignments: [
            { id: "lawful", name: "Lawful" },
            { id: "lawful-good", name: "Lawful" },
          ],
        }),
      ),
    ).toThrow(/named "Lawful" twice/);
  });
});
