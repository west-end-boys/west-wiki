import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Actor, EntityId } from "@west-wiki/contract";

import { readCharacter } from "../projection/character.js";
import { as, fact, GM, OTHER_PLAYER, PLAYER, SYSTEM, TestKb, type Write } from "../test-support.js";

describe("expected versions", () => {
  let kb: TestKb;
  let tordek: EntityId;

  beforeEach(async () => {
    kb = new TestKb();
    tordek = await kb.createCharacter();
  });
  afterEach(() => kb.log.close());

  const versionFor = async (context: Parameters<typeof readCharacter>[1]) =>
    (await readCharacter(kb.log, context, tordek))?.version ?? 0;
  const edit = (expectedVersion: number, more: Partial<Write> = {}): Write => ({
    by: PLAYER,
    source: "APP_WORKFLOW",
    entries: [fact(tordek, "character.gameData", { patch: { hp: 4 } })],
    expectedVersions: { [tordek]: expectedVersion },
    ...more,
  });
  const note = () => kb.record(GM, "GM_ACTION", fact(tordek, "character.note", { text: "Cursed." }));

  it("accepts an edit made against the current version", async () => {
    const { versions } = await kb.append(edit(await versionFor(as(PLAYER))));

    expect(versions).toEqual({ [tordek]: await versionFor(as(PLAYER)) });
  });

  it("refuses a stale one, naming the actual version, and records nothing", async () => {
    const stale = await versionFor(as(PLAYER));
    await kb.append(edit(stale));
    const before = await kb.log.readEntity(tordek);

    expect(await kb.rejection(edit(stale))).toEqual({
      reason: "VERSION_CONFLICT",
      message: expect.any(String),
      details: {
        entityId: tordek,
        expectedVersion: stale,
        actualVersion: await versionFor(as(PLAYER)),
      },
    });
    expect(await kb.log.readEntity(tordek)).toEqual(before);
  });

  it("does not let a hidden note change the player's version or fail their next edit", async () => {
    const [player, gm, system] = [as(PLAYER), as(GM), SYSTEM];
    const before = [await versionFor(player), await versionFor(gm), await versionFor(system)];
    await note();
    const after = [await versionFor(player), await versionFor(gm), await versionFor(system)];

    expect(after[0]).toBe(before[0]);
    expect(after[1]).toBeGreaterThan(before[1] ?? Infinity);
    expect(after[2]).toBe(after[1]);
    await expect(kb.append(edit(before[0] ?? 0))).resolves.toBeDefined();
  });

  it("counts a hidden note against a GM, who can see it", async () => {
    const stale = await versionFor(as(GM));
    await note();

    expect((await kb.rejection(edit(stale, { by: GM }))).reason).toBe("VERSION_CONFLICT");
  });

  it("returns the version as its actor sees it, even when the entry is hidden from them", async () => {
    const before = await versionFor(as(OTHER_PLAYER));

    // Another player's workflow records game data that only the owner and GMs may see.
    const { versions } = await kb.append(edit(before, { by: OTHER_PLAYER }));

    expect(versions).toEqual({ [tordek]: before });
    expect(await versionFor(as(PLAYER))).toBeGreaterThan(before);
  });

  it("returns the original result to a retry, not a conflict", async () => {
    const request = edit(await versionFor(as(PLAYER)), { idempotencyKey: "retried" });
    const first = await kb.append(request);

    expect(await kb.append(request)).toEqual(first);
  });

  it("checks an entity the batch does not otherwise touch", async () => {
    const other = await kb.createCharacter();
    const write = edit(0, { entries: [fact(other, "character.name", { name: "Rogar" })] });

    expect((await kb.rejection(write)).reason).toBe("VERSION_CONFLICT");
  });

  it("does not know an entity its actor cannot discover, or that does not exist", async () => {
    const draft = await kb.createCharacter("OWNER");
    const reasonFor = async (by: Actor, id: EntityId) =>
      (await kb.rejection(edit(0, { by, expectedVersions: { [id]: 999 } }))).reason;

    expect(await reasonFor(GM, draft)).toBe("UNKNOWN_ENTITY");
    expect(await reasonFor(GM, "nobody")).toBe("UNKNOWN_ENTITY");
  });
});
