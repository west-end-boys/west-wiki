/** The contract's shared fixtures, run against the append and projection modules directly. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  type AppendStep,
  type Bindings,
  bindAppend,
  bindRead,
  FIXTURES,
  type ReadStep,
  resolvePlaceholders,
} from "@west-wiki/contract";

import { appendBatch } from "./append/append-batch.js";
import { BatchRejectedError } from "./append/batch-rejected-error.js";
import type { EventLog } from "./log/event-log.js";
import { openSqliteEventLog } from "./log/sqlite-event-log.js";
import { listCharactersOwnedBy, readCharacter } from "./projection/character.js";

const NOT_YET: Record<string, string> = {
  "a rename, retracted": "#154",
  "a draft, then activated": "#155",
  "a character at a GM-only location": "#155",
  "regions, and locations naming them": "#155",
};

describe("the shared fixtures", () => {
  let log: EventLog;
  let bindings: Bindings;

  beforeEach(() => {
    log = openSqliteEventLog(":memory:");
    bindings = {};
  });
  afterEach(() => log.close());

  for (const fixture of FIXTURES) {
    const issue = NOT_YET[fixture.name];
    it.skipIf(issue !== undefined)(`${fixture.name}${issue ? ` (${issue})` : ""}`, async () => {
      for (const unresolved of fixture.steps) {
        const step = resolvePlaceholders(unresolved, bindings);
        if ("append" in step) await runAppend(step);
        else await runRead(step);
      }
    });
  }

  async function runAppend({ step, append, expect: expected }: AppendStep): Promise<void> {
    try {
      const { repeated, result } = await appendBatch(log, append);
      expect(repeated ? "repeated" : "recorded", step).toBe(expected.outcome);
      bindings = { ...bindings, ...bindAppend(step, result) };
    } catch (error) {
      if (!(error instanceof BatchRejectedError)) throw error;
      expect({ outcome: "rejected", reason: error.rejection.reason }, step).toEqual(expected);
    }
  }

  async function runRead(step: ReadStep): Promise<void> {
    if ("historyOf" in step.read) return; // #156
    const { expect: expected } = step;
    const found = await read(step);
    if (expected.outcome === "not-found") {
      expect(found, step.step).toBeNull();
      return;
    }
    expect(found, step.step).toMatchObject(expected.matches);
    for (const text of expected.neverContains ?? []) {
      expect(JSON.stringify(found), step.step).not.toContain(text);
    }
    if (found === null || Array.isArray(found)) return;
    const { sameVersionAs, differentVersionFrom } = expected;
    if (sameVersionAs !== undefined) {
      expect(found.version, step.step).toBe(bindings[`${sameVersionAs}.version`]);
    }
    if (differentVersionFrom !== undefined) {
      expect(found.version, step.step).not.toBe(bindings[`${differentVersionFrom}.version`]);
    }
    bindings = { ...bindings, ...bindRead(step.step, found) };
  }

  async function read({ as, read: request }: ReadStep) {
    if ("character" in request) return readCharacter(log, as, request.character);
    if ("charactersOwnedBy" in request) {
      return listCharactersOwnedBy(log, as, request.charactersOwnedBy);
    }
    throw new Error(`Nothing reads ${JSON.stringify(request)} yet`);
  }
});
