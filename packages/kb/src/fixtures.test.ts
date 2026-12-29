/** The contract's shared fixtures, run against the KB over HTTP. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  type AppendBatchResult,
  type AppendStep,
  type Bindings,
  bindAppend,
  bindRead,
  FIXTURES,
  type ReadStep,
  REJECTION_STATUS,
  resolvePlaceholders,
} from "@west-wiki/contract";

import { type ServedKb, serveKb } from "./http/test-client.js";

describe("the shared fixtures, over HTTP", () => {
  let kb: ServedKb;
  let bindings: Bindings;
  /** What each append returned, for a repeat to be compared with. */
  let results: Map<string, unknown>;

  beforeEach(async () => {
    kb = await serveKb();
    bindings = {};
    results = new Map();
  });
  afterEach(() => kb.stop());

  it.each(FIXTURES.map((fixture) => [fixture.name, fixture] as const))("%s", async (_, fixture) => {
    for (const unresolved of fixture.steps) {
      const step = resolvePlaceholders(unresolved, bindings);
      if ("append" in step) await runAppend(step);
      else await runRead(step);
    }
  });

  async function runAppend({ step, append, expect: expected }: AppendStep): Promise<void> {
    const { status, body } = await kb.append(append);
    switch (expected.outcome) {
      case "recorded":
        expect(status, step).toBe(201);
        results.set(step, body);
        bindings = { ...bindings, ...bindAppend(step, body as AppendBatchResult) };
        return;
      case "repeated":
        expect(status, step).toBe(200);
        expect(body, step).toEqual(results.get(expected.of));
        return;
      case "rejected":
        expect(status, step).toBe(REJECTION_STATUS[expected.reason]);
        expect(body, step).toMatchObject({ reason: expected.reason });
    }
  }

  async function runRead({ step, as, read, expect: expected }: ReadStep): Promise<void> {
    const { status, body } = await kb.read(pathOf(read), as);
    if (expected.outcome === "not-found") {
      expect(status, step).toBe(404);
      return;
    }
    expect(status, step).toBe(200);
    expect(body, step).toMatchObject(expected.matches);
    for (const text of expected.neverContains ?? []) {
      expect(JSON.stringify(body), step).not.toContain(text);
    }
    if (Array.isArray(body)) return;
    const { version } = body as { version: number };
    const { sameVersionAs, differentVersionFrom } = expected;
    if (sameVersionAs !== undefined) {
      expect(version, step).toBe(bindings[`${sameVersionAs}.version`]);
    }
    if (differentVersionFrom !== undefined) {
      expect(version, step).not.toBe(bindings[`${differentVersionFrom}.version`]);
    }
    bindings = { ...bindings, ...bindRead(step, { version }) };
  }
});

function pathOf(request: ReadStep["read"]): string {
  if ("character" in request) return `/characters/${request.character}`;
  if ("charactersOwnedBy" in request) return `/characters?ownerUserId=${request.charactersOwnedBy}`;
  if ("location" in request) return `/locations/${request.location}`;
  if ("historyOf" in request) return `/entities/${request.historyOf}/history`;
  return `/${request.all}`;
}
