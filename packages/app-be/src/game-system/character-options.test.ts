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
    expect(characterOptionsFrom(optionsWith()).alignments).toHaveLength(2);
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
