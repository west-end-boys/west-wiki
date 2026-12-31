import { describe, expect, it } from "vitest";

import {
  ABILITIES,
  abilityModifier,
  abilityScore,
  carryCapacity,
  readGear,
  slotsUsed,
  type GearEntry,
} from "./gear.js";

const entry = (overrides: Partial<GearEntry> = {}): GearEntry => ({
  name: "Torch",
  quantity: 1,
  slots: 1,
  perSlot: 1,
  ...overrides,
});

/** The canonical spelling the sheet writes after #131. */
const stats = (strength: number, constitution = 10) => ({
  stats: { strength, constitution },
});

describe("abilityModifier", () => {
  it("follows Shadowdark's stats table", () => {
    expect(abilityModifier(3)).toBe(-4);
    expect(abilityModifier(4)).toBe(-3);
    expect(abilityModifier(5)).toBe(-3);
    expect(abilityModifier(9)).toBe(-1);
    expect(abilityModifier(10)).toBe(0);
    expect(abilityModifier(11)).toBe(0);
    expect(abilityModifier(12)).toBe(1);
    expect(abilityModifier(17)).toBe(3);
    expect(abilityModifier(18)).toBe(4);
  });

  it("is capped at -4 and +4", () => {
    expect(abilityModifier(1)).toBe(-4);
    expect(abilityModifier(20)).toBe(4);
    expect(abilityModifier(24)).toBe(4);
  });

  it("is zero for a score that is missing or not a number", () => {
    expect(abilityModifier(undefined)).toBe(0);
    expect(abilityModifier(Number.NaN)).toBe(0);
  });
});

describe("abilityScore", () => {
  it("reads the canonical long name", () => {
    expect(abilityScore({ stats: { strength: 14 } }, "strength")).toBe(14);
  });

  it("reads the three-letter form a sheet saved before #131", () => {
    expect(abilityScore({ stats: { str: 14 } }, "strength")).toBe(14);
  });

  it("reads the upper-case form typed into the raw game-data box", () => {
    expect(abilityScore({ stats: { STR: 17 } }, "strength")).toBe(17);
  });

  it("prefers the canonical name when a character carries more than one", () => {
    // Every character in the dev log carries two sets that disagree. Until a
    // save cleans them up, the canonical one is the answer.
    expect(abilityScore({ stats: { strength: 14, str: 12, STR: 9 } }, "strength")).toBe(14);
  });

  it("is undefined when the character has no such score", () => {
    expect(abilityScore({ stats: {} }, "strength")).toBeUndefined();
    expect(abilityScore({}, "charisma")).toBeUndefined();
  });

  it("names all six abilities, in sheet order", () => {
    expect(ABILITIES).toEqual([
      "strength",
      "dexterity",
      "constitution",
      "intelligence",
      "wisdom",
      "charisma",
    ]);
  });
});

describe("carryCapacity", () => {
  it("is the Strength score when that is above 10", () => {
    expect(carryCapacity({ ...stats(14), class: "wizard" })).toBe(14);
  });

  it("is 10 when Strength is lower", () => {
    expect(carryCapacity({ ...stats(8), class: "wizard" })).toBe(10);
    expect(carryCapacity({ ...stats(10), class: "wizard" })).toBe(10);
  });

  it("adds a Fighter's Constitution modifier when it is positive (Hauler)", () => {
    expect(carryCapacity({ ...stats(14, 16), class: "fighter" })).toBe(17);
  });

  it("does not subtract a Fighter's negative Constitution modifier", () => {
    // Hauler is a benefit, not a penalty: a frail Fighter carries what anyone
    // of their Strength carries.
    expect(carryCapacity({ ...stats(14, 6), class: "fighter" })).toBe(14);
    expect(carryCapacity({ ...stats(14, 10), class: "fighter" })).toBe(14);
  });

  it("gives Hauler to no other class", () => {
    expect(carryCapacity({ ...stats(14, 16), class: "wizard" })).toBe(14);
  });

  it("recognises a Fighter however the player capitalised it", () => {
    // `class` is free text on the sheet, so the rule cannot depend on casing.
    expect(carryCapacity({ ...stats(14, 16), class: "Fighter" })).toBe(17);
    expect(carryCapacity({ ...stats(14, 16), class: "  FIGHTER " })).toBe(17);
  });

  it("falls back to 10 for a character with no stats recorded", () => {
    expect(carryCapacity({})).toBe(10);
  });

  it("reads a character the sheet has not saved since #131", () => {
    // Their only scores are the short form. Capacity must still be right, or
    // the sheet would show every unmigrated character the 10-slot minimum.
    expect(carryCapacity({ stats: { str: 14 }, class: "wizard" })).toBe(14);
    expect(carryCapacity({ stats: { str: 14, con: 16 }, class: "fighter" })).toBe(17);
    expect(carryCapacity({ stats: { STR: 17 }, class: "wizard" })).toBe(17);
  });
});

describe("slotsUsed", () => {
  it("counts one slot for one ordinary item", () => {
    expect(slotsUsed([entry()], {})).toBe(1);
  });

  it("counts nothing for no gear", () => {
    expect(slotsUsed([], {})).toBe(0);
  });

  it("counts a bulky item's slots", () => {
    expect(slotsUsed([entry({ name: "Chainmail", slots: 2 })], {})).toBe(2);
  });

  it("packs a bundle into one slot until it overflows", () => {
    const arrows = (quantity: number) =>
      slotsUsed([entry({ name: "Arrows", quantity, perSlot: 20 })], {});

    expect(arrows(1)).toBe(1);
    expect(arrows(20)).toBe(1);
    expect(arrows(21)).toBe(2);
    expect(arrows(40)).toBe(2);
  });

  it("multiplies a bulky item by how many are carried", () => {
    expect(slotsUsed([entry({ name: "Chainmail", slots: 2, quantity: 2 })], {})).toBe(4);
  });

  it("carries the first backpack for free", () => {
    const backpacks = (quantity: number) =>
      slotsUsed([entry({ name: "Backpack", quantity, firstFree: true })], {});

    expect(backpacks(1)).toBe(0);
    expect(backpacks(2)).toBe(1);
    expect(backpacks(3)).toBe(2);
  });

  it("carries the first hundred coins for free, then one slot per hundred", () => {
    const coins = (gp: number, sp = 0, cp = 0) => slotsUsed([], { coins: { gp, sp, cp } });

    expect(coins(0)).toBe(0);
    expect(coins(99)).toBe(0);
    expect(coins(100)).toBe(0);
    expect(coins(101)).toBe(1);
    expect(coins(200)).toBe(1);
    expect(coins(250)).toBe(2);
  });

  it("counts coins of every denomination together", () => {
    // The book charges by the coin, not by what it is worth.
    expect(slotsUsed([], { coins: { gp: 40, sp: 40, cp: 40 } })).toBe(1);
  });

  it("adds gear and coins together", () => {
    expect(slotsUsed([entry({ name: "Chainmail", slots: 2 })], { coins: { gp: 250 } })).toBe(4);
  });

  it("ignores an entry with no quantity", () => {
    expect(slotsUsed([entry({ quantity: 0 })], {})).toBe(0);
  });
});

describe("readGear", () => {
  it("reads structured entries", () => {
    const gear = readGear({
      gear: [{ name: "Chainmail", quantity: 1, slots: 2, perSlot: 1, catalogId: "chainmail" }],
    });

    expect(gear).toEqual([
      { name: "Chainmail", quantity: 1, slots: 2, perSlot: 1, catalogId: "chainmail" },
    ]);
  });

  it("reads a legacy list of plain lines as one-slot items", () => {
    // Drafts created before gear was structured still have to open.
    const gear = readGear({ gear: ["longsword", "shield"] });

    expect(gear).toEqual([
      { name: "longsword", quantity: 1, slots: 1, perSlot: 1 },
      { name: "shield", quantity: 1, slots: 1, perSlot: 1 },
    ]);
  });

  it("reads a mixed list, so a half-converted character still opens", () => {
    const gear = readGear({
      gear: ["torch", { name: "Chainmail", quantity: 1, slots: 2, perSlot: 1 }],
    });

    expect(gear.map((item) => item.name)).toEqual(["torch", "Chainmail"]);
    expect(gear[1]?.slots).toBe(2);
  });

  it("reads no gear at all", () => {
    expect(readGear({})).toEqual([]);
    expect(readGear({ gear: [] })).toEqual([]);
  });

  it("skips a blank line rather than inventing an item", () => {
    expect(readGear({ gear: ["torch", "", "  "] }).map((i) => i.name)).toEqual(["torch"]);
  });

  it("defends against an entry missing its numbers", () => {
    const gear = readGear({ gear: [{ name: "Mystery" }] });

    expect(gear).toEqual([{ name: "Mystery", quantity: 1, slots: 1, perSlot: 1 }]);
  });
});
