import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import type { CatalogItem } from "./api.js";
import { carryCapacity, readGear, slotsUsed } from "./gear.js";
import { importShadowdarklings, looksLikeShadowdarklings } from "./shadowdarklings.js";
import { ALL_EXPORTS, CALTHAL, CYNDARA, FELDSPAR, RAIN, THISTLE, type Export } from "./shadowdarklings.fixtures.js";

const CATALOG: CatalogItem[] = (
  JSON.parse(
    readFileSync("data/game-systems/shadowdark/items.json", "utf8"),
  ) as { items: CatalogItem[] }
).items;

const importOf = (source: Export) => importShadowdarklings(source, CATALOG);
const dataOf = (source: Export) => importOf(source).gameData;
const strings = (value: unknown): string[] => (Array.isArray(value) ? (value as string[]) : []);

describe("recognising a shadowdarklings export", () => {
  it("recognises every real export", () => {
    for (const [who, source] of ALL_EXPORTS) {
      expect(looksLikeShadowdarklings(source), who).toBe(true);
    }
  });

  it("leaves our own game data alone", () => {
    // The paste box accepts hand-written game data too, and must not mangle it.
    const ours = {
      ancestry: "Elf", class: "Wizard", level: 2, xp: 0,
      stats: { strength: 10, intelligence: 16 },
      hp: { current: 3, max: 3 }, ac: 12,
      gear: [{ name: "Dagger", quantity: 1, slots: 1, perSlot: 1 }],
      coins: { gp: 24, sp: 0, cp: 0 },
    };

    expect(looksLikeShadowdarklings(ours)).toBe(false);
  });

  it("does not recognise a character it has already imported", () => {
    // Unmapped keys are preserved, so an imported character still carries
    // rolledStats and levels. Without a marker, re-pasting would convert gear
    // that no longer has totalUnits.
    expect(looksLikeShadowdarklings(dataOf(RAIN))).toBe(false);
  });
});

describe("importing identity", () => {
  it("carries the fields that already worked", () => {
    expect(dataOf(THISTLE)).toMatchObject({
      ancestry: "Human", class: "Witch", level: 5,
      title: "Soothsayer", alignment: "Neutral", background: "Orphaned", deity: "Ord",
    });
  });

  it("offers the character's name, which the create form asks for separately", () => {
    expect(importOf(FELDSPAR).name).toBe("Feldspar");
  });

  it("reads XP, whose key differs in case", () => {
    expect(dataOf(RAIN).xp).toBe(0);
  });

  it("stores stats under the canonical long names", () => {
    expect(dataOf(CYNDARA).stats).toEqual({
      strength: 10, dexterity: 14, constitution: 8,
      intelligence: 16, wisdom: 10, charisma: 11,
    });
  });

  it("takes the final stats, never the rolled ones", () => {
    // Cyndara rolled INT 14 and has 16 after her talent. rolledStats is history.
    expect((dataOf(CYNDARA).stats as Record<string, number>).intelligence).toBe(16);
  });

  it("reads hit points from maxHitPoints rather than recomputing them", () => {
    // Feldspar is a dwarf: advantage rolls, CON per level and a +2 ancestry
    // bonus do not sum back to 25 in any obvious way. The export is the truth.
    expect(dataOf(FELDSPAR).hp).toEqual({ current: 25, max: 25 });
  });

  it("reads armor class", () => {
    expect(dataOf(FELDSPAR).ac).toBe(13);
  });

  it("reads coins", () => {
    expect(dataOf(THISTLE).coins).toEqual({ gp: 85, sp: 5, cp: 0 });
  });

  it("carries attacks verbatim", () => {
    expect(strings(dataOf(CALTHAL).attacks)).toEqual(["LONGSWORD: +3, 1d8"]);
  });
});

describe("importing gear", () => {
  it("reproduces the slot arithmetic of every real export", () => {
    for (const [who, source] of ALL_EXPORTS) {
      const data = dataOf(source);
      expect(slotsUsed(readGear(data), data), `${who} used`).toBe(source.gearSlotsUsed);
      expect(carryCapacity(data), `${who} capacity`).toBe(source.gearSlotsTotal);
    }
  });

  it("counts a bundle by its units, not its purchases", () => {
    // Rations are quantity 1, totalUnits 3: three days' food, bought once.
    const rations = readGear(dataOf(RAIN)).find((entry) => entry.name === "Rations");

    expect(rations).toMatchObject({ quantity: 3, slots: 1, perSlot: 3 });
  });

  it("links an item the catalog knows", () => {
    const arrows = readGear(dataOf(RAIN)).find((entry) => entry.name === "Arrows");

    expect(arrows).toMatchObject({ catalogId: "arrows", quantity: 20, perSlot: 20 });
  });

  it("matches a name the catalog spells without its parenthetical", () => {
    // "Caltrops (one bag)" against our "Caltrops".
    const names = readGear(dataOf(CYNDARA)).map((entry) => entry.catalogId);

    expect(names).toContain("caltrops");
    expect(names).not.toContain(undefined);
  });

  it("moves a zero-slot item to the free-to-carry list", () => {
    const data = dataOf(RAIN);

    expect(strings(data.freeToCarry)).toContain("Backpack");
    expect(readGear(data).map((entry) => entry.name)).not.toContain("Backpack");
  });

  it("drops a bag-of-coins entry, which would count the same coins twice", () => {
    const withBag: Export = {
      ...RAIN,
      gear: [...(RAIN.gear as Export[]), { name: "Bag of coins (7)", type: "sundry", quantity: 1, totalUnits: 1, slots: 0 }],
    };
    const data = dataOf(withBag);

    expect(strings(data.freeToCarry).join(" ")).not.toContain("Bag of coins");
    expect(slotsUsed(readGear(data), data)).toBe(RAIN.gearSlotsUsed);
  });

  it("keeps an item the catalog does not know, counting it as the export did", () => {
    const withOddity: Export = {
      ...RAIN,
      gear: [{ name: "Grandfather's pipe", type: "sundry", quantity: 1, totalUnits: 1, slots: 1 }],
    };
    const pipe = readGear(dataOf(withOddity))[0];

    expect(pipe).toMatchObject({ name: "Grandfather's pipe", slots: 1 });
    expect(pipe?.catalogId).toBeUndefined();
  });
});

describe("importing spells and languages", () => {
  it("reads spells from the bonus records, not the comma-separated string", () => {
    // Thistle knows seven spells. spellsKnown lists nine comma-separated names
    // because "Oak, Ash, Thorn" is one spell.
    const spells = strings(dataOf(THISTLE).spells);

    expect(spells).toHaveLength(7);
    expect(spells).toContain("Oak, Ash, Thorn");
    expect(spells).not.toContain("Ash");
  });

  it("reads an ordinary spell list", () => {
    expect(strings(dataOf(CYNDARA).spells)).toEqual([
      "Light", "Magic Missile", "Sleep", "Detect Magic",
    ]);
  });

  it("gives a character with no spells an empty list", () => {
    expect(strings(dataOf(FELDSPAR).spells)).toEqual([]);
  });

  it("does not mistake an extra language for a spell", () => {
    expect(strings(dataOf(CYNDARA).spells)).not.toContain("Giant");
  });

  it("splits the language list", () => {
    expect(strings(dataOf(FELDSPAR).languages)).toEqual(["Common", "Dwarvish"]);
  });
});

describe("what the import does not take", () => {
  it("leaves talents for later and says so", () => {
    const result = importOf(FELDSPAR);

    expect(strings(result.gameData.talents)).toEqual([]);
    expect(result.notes.join(" ")).toMatch(/talent/i);
  });

  it("drops the export's own slot counts, which go stale the moment gear changes", () => {
    const data = dataOf(RAIN);

    expect(data).not.toHaveProperty("gearSlotsTotal");
    expect(data).not.toHaveProperty("gearSlotsUsed");
  });

  it("preserves everything it does not map", () => {
    const data = dataOf(CYNDARA);

    expect(data.rolledStats).toEqual(CYNDARA.rolledStats);
    expect(data.bonuses).toEqual(CYNDARA.bonuses);
    expect(data.levels).toEqual(CYNDARA.levels);
    expect(data.edits).toEqual(CYNDARA.edits);
  });

  it("records where the character came from", () => {
    expect(dataOf(RAIN).importedFrom).toBe("shadowdarklings.net");
  });
});

describe("the import summary", () => {
  it("counts what it brought in", () => {
    const notes = importOf(THISTLE).notes.join(" ");

    expect(notes).toContain("12 items");
    expect(notes).toContain("7 spells");
    expect(notes).toContain("5 languages");
  });

  it("flags the spell list disagreeing with the bonus records", () => {
    // The signal that spellsKnown cannot be trusted for this character.
    expect(importOf(THISTLE).notes.join(" ")).toMatch(/9.*7|7.*9/);
  });

  it("says nothing about a mismatch when the two agree", () => {
    expect(importOf(CYNDARA).notes.join(" ")).not.toMatch(/spellsKnown/i);
  });
});
