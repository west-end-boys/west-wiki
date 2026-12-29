import { describe, expect, it } from "vitest";

import type { AppendBatchResult } from "../batch.js";
import { bindAppend, bindRead, resolvePlaceholders } from "./fixture.js";

const result: AppendBatchResult = {
  entries: [
    { entryId: "entry-a", position: 7 },
    { entryId: "entry-b", position: 8 },
  ],
  versions: { "character-1": 8 },
  created: { tordek: "character-1" },
};

describe("bindAppend", () => {
  it("names created entities, entries by index, and the version", () => {
    expect(bindAppend("create", result)).toEqual({
      tordek: "character-1",
      "create.0": "entry-a",
      "create.1": "entry-b",
      "create.version": 8,
    });
  });

  it("gives no version when the batch touched several entities", () => {
    const several = { ...result, versions: { "character-1": 8, "character-2": 9 } };

    expect(bindAppend("create", several)).not.toHaveProperty(["create.version"]);
  });
});

describe("bindRead", () => {
  it("names the version read", () => {
    expect(bindRead("before", { version: 12 })).toEqual({ "before.version": 12 });
  });
});

describe("resolvePlaceholders", () => {
  it("replaces placeholders at any depth, in keys as well as values", () => {
    const batch = {
      expectedVersions: { $tordek: "$create.version" },
      entries: [{ subject: { id: "$tordek" }, supersedes: ["$create.1"] }],
    };

    expect(resolvePlaceholders(batch, bindAppend("create", result))).toEqual({
      expectedVersions: { "character-1": 8 },
      entries: [{ subject: { id: "character-1" }, supersedes: ["entry-b"] }],
    });
  });

  it("leaves everything else alone, and does not modify its input", () => {
    const value = { name: "Tordek", cost: "5 $gp", n: 3, none: null, flag: true, id: "$tordek" };

    expect(resolvePlaceholders(value, { tordek: "character-1" })).toEqual({
      ...value,
      id: "character-1",
    });
    expect(value.id).toBe("$tordek");
  });

  it("refuses a placeholder nothing has bound, naming it", () => {
    expect(() => resolvePlaceholders({ id: "$nobody" }, {})).toThrow(/\$nobody/);
  });
});
