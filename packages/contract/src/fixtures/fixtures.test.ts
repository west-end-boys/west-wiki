/**
 * Checks the fixtures hold together. Whether a KB satisfies them is for the KB
 * to prove by running them (#159).
 */
import { describe, expect, it } from "vitest";

import type { AppendBatchResult } from "../batch.js";
import { type AppendStep, bindAppend, bindRead, resolvePlaceholders } from "./fixture.js";
import { FIXTURES } from "./fixtures.js";

/** What a KB that accepted this step might return. */
function plausibleResult(step: AppendStep): AppendBatchResult {
  const created: Record<string, string> = {};
  const touched = new Set<string>();
  step.append.entries.forEach((entry, index) => {
    if (entry.kind === "EntityCreated") {
      const id = "entityId" in entry ? entry.entityId : `character-${index}`;
      if (entry.localRef !== undefined) created[entry.localRef] = id;
      touched.add(id);
    } else {
      touched.add("id" in entry.subject ? entry.subject.id : (created[entry.subject.localRef] ?? "?"));
    }
  });
  return {
    entries: step.append.entries.map((_, position) => ({ entryId: `entry-${position}`, position })),
    versions: Object.fromEntries([...touched].map((id) => [id, 1])),
    created,
  };
}

describe("FIXTURES", () => {
  it("covers each case doc/contract/KB-API.md lists", () => {
    expect(FIXTURES.map((fixture) => fixture.name).sort()).toEqual([
      "a GM-only note",
      "a character at a GM-only location",
      "a draft, then activated",
      "a hidden entry leaves the player's version alone",
      "a lifecycle override with a GM-only reason",
      "a rename, retracted",
      "a repeated batch",
      "a reused idempotency key",
      "a stale edit",
      "regions, and locations naming them",
    ]);
  });

  describe.each(FIXTURES.map((fixture) => [fixture.name, fixture] as const))("%s", (_, fixture) => {
    it("names each step once and refers only to earlier ones", () => {
      const earlier = new Set<string>();
      for (const step of fixture.steps) {
        expect(earlier).not.toContain(step.step);
        const { expect: expected } = step;
        if (expected.outcome === "repeated") expect(earlier).toContain(expected.of);
        if (expected.outcome === "found") {
          for (const name of [expected.sameVersionAs, expected.differentVersionFrom]) {
            if (name !== undefined) expect(earlier).toContain(name);
          }
        }
        earlier.add(step.step);
      }
    });

    it("uses only placeholders an earlier step has bound", () => {
      let bindings = {};
      for (const step of fixture.steps) {
        const resolved = resolvePlaceholders(step, bindings);
        if ("append" in resolved) {
          if (resolved.expect.outcome !== "recorded") continue;
          bindings = { ...bindings, ...bindAppend(step.step, plausibleResult(resolved)) };
        } else {
          bindings = { ...bindings, ...bindRead(step.step, { version: 1 }) };
        }
      }
    });
  });
});
