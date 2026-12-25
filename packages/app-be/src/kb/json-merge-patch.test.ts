import { describe, expect, it } from "vitest";

import { applyMergePatch } from "./json-merge-patch.js";

describe("applyMergePatch", () => {
  it("sets and replaces members, keeping the rest", () => {
    expect(applyMergePatch({ hp: 8, level: 1 }, { hp: 6, xp: 10 })).toEqual({
      hp: 6,
      level: 1,
      xp: 10,
    });
  });

  it("removes a member whose patch value is null", () => {
    expect(applyMergePatch({ hp: 8, title: "squire" }, { title: null })).toEqual({ hp: 8 });
  });

  it("merges nested objects member by member", () => {
    const target = { stats: { strength: 14, dexterity: 10 } };

    expect(applyMergePatch(target, { stats: { dexterity: 12, wisdom: null } })).toEqual({
      stats: { strength: 14, dexterity: 12 },
    });
  });

  it("replaces an array whole rather than merging it", () => {
    expect(applyMergePatch({ gear: ["longsword", "shield"] }, { gear: ["axe"] })).toEqual({
      gear: ["axe"],
    });
  });

  it("replaces a scalar with an object, and an object with a scalar", () => {
    expect(applyMergePatch({ notes: "text" }, { notes: { a: 1 } })).toEqual({ notes: { a: 1 } });
    expect(applyMergePatch({ notes: { a: 1 } }, { notes: "text" })).toEqual({ notes: "text" });
  });

  it("leaves both the target and the patch unchanged", () => {
    const target = { stats: { strength: 14 }, gear: ["longsword"] };
    const patch = { stats: { strength: 16 }, gear: ["axe"] };

    const result = applyMergePatch(target, patch);
    (result.gear as string[]).push("added later");

    expect(target).toEqual({ stats: { strength: 14 }, gear: ["longsword"] });
    expect(patch).toEqual({ stats: { strength: 16 }, gear: ["axe"] });
  });
});
