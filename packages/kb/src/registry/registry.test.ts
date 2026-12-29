import { describe, expect, it } from "vitest";

import type { FactType } from "@west-wiki/contract";

import { InvalidFactError } from "./invalid-fact-error.js";
import { findFactType } from "./registry.js";

const parseEffect = (factType: FactType, effect: unknown) =>
  findFactType(factType, 1).parseEffect(effect);

const parseDetail = (factType: FactType, detail: unknown) =>
  findFactType(factType, 1).parseDetail?.(detail);

/** The error refusing this, so its type and message are checked together. */
function refusal(attempt: () => unknown): Error {
  try {
    attempt();
  } catch (error) {
    expect(error).toBeInstanceOf(InvalidFactError);
    return error as Error;
  }
  throw new Error("Expected a refusal");
}

const hex = { column: 0, row: 29 };
const position = { hex, regionId: "gloaming" };

describe("findFactType", () => {
  it("reports a fact type it does not know", () => {
    expect(refusal(() => findFactType("character.shoeSize", 1)).message).toMatch(
      /character\.shoeSize/,
    );
  });

  it("does not mistake an object's built-in members for fact types", () => {
    expect(refusal(() => findFactType("constructor", 1)).message).toMatch(/constructor/);
  });

  it.each([0, 2, 1.5])("reports version %s, which character.name does not have", (version) => {
    expect(refusal(() => findFactType("character.name", version)).message).toMatch(
      /character\.name.*version/,
    );
  });
});

describe("effects", () => {
  it.each<[FactType, Record<string, unknown>]>([
    ["entity.discoverability", { level: "CAMPAIGN" }],
    ["character.name", { name: "Tordek" }],
    ["character.gameData", { patch: {} }],
    ["character.gameData", { patch: { strength: 16, title: null, gear: [{ name: "axe" }] } }],
    ["character.lifecycle", { status: "RETIRED" }],
    ["character.location", { locationId: "marins-hold" }],
    ["character.note", { text: "Owes the guild." }],
    ["location.name", { name: "Marin's Hold" }],
    ["location.kind", { kind: "settlement", scale: "city-state" }],
    ["location.kind", { kind: "point-of-interest" }],
    ["location.position", position],
    ["region.name", { name: "The Gloaming" }],
  ])("%s accepts %j", (factType, effect) => {
    expect(parseEffect(factType, effect)).toEqual(effect);
  });

  it.each<[FactType, unknown, RegExp]>([
    ["entity.discoverability", { level: "EVERYONE" }, /level/],
    ["entity.discoverability", {}, /level/],
    ["character.name", { name: "  " }, /name/],
    ["character.name", { name: 7 }, /name/],
    ["character.name", {}, /name/],
    ["character.gameData", { patch: [] }, /patch/],
    ["character.gameData", { patch: null }, /patch/],
    ["character.gameData", {}, /patch/],
    ["character.lifecycle", { status: "DRAFT" }, /status/],
    ["character.lifecycle", {}, /status/],
    ["character.location", { locationId: "" }, /locationId/],
    ["character.location", {}, /locationId/],
    ["character.note", { text: "\n" }, /text/],
    ["location.name", { name: "" }, /name/],
    ["location.kind", { kind: "castle" }, /kind/],
    ["location.kind", { scale: "city" }, /kind/],
    ["location.kind", { kind: "settlement" }, /scale/],
    ["location.kind", { kind: "settlement", scale: "hamlet" }, /scale/],
    ["location.kind", { kind: "point-of-interest", scale: "city" }, /scale/],
    ["location.position", { hex }, /regionId/],
    ["location.position", { regionId: "gloaming" }, /hex/],
    ["location.position", { ...position, hex: { column: 1 } }, /row/],
    ["location.position", { ...position, hex: { column: -1, row: 0 } }, /column/],
    ["location.position", { ...position, hex: { column: 1, row: 0.5 } }, /row/],
    ["location.position", { ...position, hex: { column: "1", row: 0 } }, /column/],
    ["location.position", { ...position, hex: { ...hex, level: 2 } }, /level/],
    ["region.name", { name: "" }, /name/],
  ])("%s refuses %j", (factType, effect, message) => {
    expect(refusal(() => parseEffect(factType, effect)).message).toMatch(message);
  });

  it.each<[FactType, Record<string, unknown>]>([
    ["entity.discoverability", { level: "PUBLIC" }],
    ["character.name", { name: "Tordek" }],
    ["character.gameData", { patch: {} }],
    ["character.lifecycle", { status: "DEAD" }],
    ["character.location", { locationId: "marins-hold" }],
    ["character.note", { text: "Owes the guild." }],
    ["location.name", { name: "Marin's Hold" }],
    ["location.kind", { kind: "point-of-interest" }],
    ["location.position", position],
    ["region.name", { name: "The Gloaming" }],
  ])("%s refuses an unknown field, and anything but an object", (factType, effect) => {
    expect(refusal(() => parseEffect(factType, { ...effect, extra: 1 })).message).toMatch(/extra/);
    for (const input of [undefined, null, "text", [effect]]) {
      expect(refusal(() => parseEffect(factType, input)).message).toMatch(/object/);
    }
  });

  it.each(['{"__proto__":{}}', '{"a":{"__proto__":1}}', '{"a":[{"b":{"__proto__":1}}]}'])(
    "character.gameData refuses the patch %s",
    (json) => {
      const patch: unknown = JSON.parse(json);

      expect(refusal(() => parseEffect("character.gameData", { patch })).message).toMatch(
        /__proto__/,
      );
    },
  );
});

describe("details", () => {
  it.each([
    {},
    { reason: "Poisoned." },
    { narrative: "Bought a farm." },
    { reason: "Old age.", narrative: "Bought a farm." },
  ])("character.lifecycle accepts %j", (detail) => {
    expect(parseDetail("character.lifecycle", detail)).toEqual(detail);
  });

  it.each<[unknown, RegExp]>([
    [{ reason: "" }, /reason/],
    [{ narrative: 3 }, /narrative/],
    [{ culprit: "the abbot" }, /culprit/],
    ["Poisoned.", /object/],
  ])("character.lifecycle refuses %j", (detail, message) => {
    expect(refusal(() => parseDetail("character.lifecycle", detail)).message).toMatch(message);
  });
});
