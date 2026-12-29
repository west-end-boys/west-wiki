/** doc/kb/SPECS.md, Retraction. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { EntityId, EntryId, VisibilityLevel } from "@west-wiki/contract";

import { readCharacter } from "../projection/character.js";
import {
  ADMINISTRATOR,
  as,
  fact,
  GM,
  OTHER_PLAYER,
  place,
  PLAYER,
  retraction,
  TestKb,
  type Write,
} from "../test-support.js";

describe("retraction", () => {
  let kb: TestKb;
  let tordek: EntityId;

  beforeEach(async () => {
    kb = new TestKb();
    tordek = await kb.createCharacter();
  });
  afterEach(() => kb.log.close());

  const read = async (context = as(PLAYER)) => {
    const character = await readCharacter(kb.log, context, tordek);
    if (character === null) throw new Error("Expected the character to be found");
    return character;
  };
  const rename = (name: string) =>
    kb.record(PLAYER, "APP_WORKFLOW", fact(tordek, "character.name", { name }));
  const patch = (change: Record<string, unknown>, effectVisibility: VisibilityLevel = "OWNER") =>
    fact(tordek, "character.gameData", { patch: change }, { effectVisibility });
  const note = () => kb.record(GM, "GM_ACTION", fact(tordek, "character.note", { text: "Cursed." }));
  const retract = (...ids: EntryId[]): Write => ({
    by: PLAYER,
    source: "PLAYER_SUBMISSION",
    entries: [retraction(tordek, ...ids)],
  });
  const lastEntry = async () => (await kb.log.readEntity(tordek)).at(-1);

  it("restores the name before a rename", async () => {
    const original = await read();
    const [renamed = ""] = await rename("Tordek Ironhand");

    await kb.append(retract(renamed));

    const restored = await read();
    expect(restored.name).toEqual(original.name);
    expect(restored.version).toBeGreaterThan(original.version);
  });

  it("folds game data again without the patch", async () => {
    const [first = ""] = await kb.record(
      PLAYER,
      "APP_WORKFLOW",
      patch({ hp: 9, title: "squire" }),
      patch({ hp: 4 }),
    );

    await kb.append(retract(first));

    expect((await read()).gameData).toEqual({ hp: 4 });
  });

  it("can take back several entries at once", async () => {
    const [a = "", b = ""] = await kb.record(
      PLAYER,
      "APP_WORKFLOW",
      patch({ hp: 9 }),
      patch({ gold: 5 }),
    );

    await kb.append(retract(a, b));

    expect((await read()).gameData).toEqual({});
  });

  it("allows a narrower value once the wider one is gone", async () => {
    const [wide = ""] = await kb.record(PLAYER, "APP_WORKFLOW", patch({ hp: 9 }, "CAMPAIGN"));

    await kb.append({ ...retract(wide), entries: [retraction(tordek, wide), patch({ hp: 9 })] });

    expect((await read(as(OTHER_PLAYER))).gameData).toEqual({});
    expect((await read()).gameData).toEqual({ hp: 9 });
  });

  it("is invisible to those who could not see what it takes back", async () => {
    const [noted = ""] = await note();
    const before = await read();

    await kb.record(GM, "GM_ACTION", retraction(tordek, noted));

    expect((await read(as(GM))).notes).toEqual([]);
    expect(await read()).toEqual(before);
  });

  it("is as visible as the widest effect and the narrowest detail it takes back", async () => {
    const [wide = "", narrow = ""] = await kb.record(
      PLAYER,
      "APP_WORKFLOW",
      fact(
        tordek,
        "character.gameData",
        { patch: { hp: 9 } },
        { effectVisibility: "CAMPAIGN", detailVisibility: "CAMPAIGN" },
      ),
      fact(tordek, "character.lifecycle", { status: "ACTIVE" }, { detailVisibility: "GM_ONLY" }),
    );

    await kb.append({ ...retract(wide, narrow), source: "APP_WORKFLOW" });

    expect(await lastEntry()).toMatchObject({
      kind: "FactRetracted",
      effect: { supersedes: [wide, narrow] },
      effectVisibility: "PUBLIC",
      detailVisibility: "GM_ONLY",
    });
  });

  describe("refuses, recording nothing,", () => {
    afterEach(async () => {
      expect((await lastEntry())?.kind).not.toBe("FactRetracted");
    });

    it("a hidden, missing or unrelated entry, all in the same words", async () => {
      const [hidden = ""] = await note();
      const other = await kb.createCharacter();
      const unrelated = (await kb.log.readEntity(other)).at(-1)?.entryId ?? "";

      const messages = await Promise.all(
        [hidden, "entry-nothing", unrelated].map(async (id) => {
          const rejection = await kb.rejection(retract(id));
          expect(rejection).toMatchObject({ reason: "INVALID_ENTRY", entryIndex: 0 });
          return rejection.message.replaceAll(id, "<id>");
        }),
      );

      expect(new Set(messages).size).toBe(1);
    });

    it("an entity's creation", async () => {
      const [creation] = await kb.log.readEntity(tordek);

      expect(await kb.rejection(retract(creation?.entryId ?? ""))).toMatchObject({
        reason: "INVALID_ENTRY",
      });
    });

    it("the only value of a fact its entity must have", async () => {
      const name = (await read()).name.provenance.entryId;

      const rejection = await kb.rejection(retract(name));

      expect(rejection.reason).toBe("INVALID_ENTRY");
      expect(rejection.message).toMatch(/character\.name/);
    });

    it("every value of such a fact at once", async () => {
      const original = (await read()).name.provenance.entryId;
      const [renamed = ""] = await rename("Tordek Ironhand");

      expect((await kb.rejection(retract(original, renamed))).reason).toBe("INVALID_ENTRY");
    });

    it("the same entry named twice", async () => {
      const [renamed = ""] = await rename("Tordek Ironhand");

      expect((await kb.rejection(retract(renamed, renamed))).reason).toBe("INVALID_ENTRY");
    });

    it.each<[string, unknown]>([
      ["nothing to take back", []],
      ["something that is not a list", "entry-1"],
      ["an id that is not text", [7]],
    ])("%s", async (_, supersedes) => {
      const entries = [{ ...retraction(tordek), supersedes }];

      expect((await kb.rejection({ ...retract(), entries })).reason).toBe("INVALID_ENTRY");
    });

    it("a visibility, which is derived", async () => {
      const [renamed = ""] = await rename("Tordek Ironhand");
      const entries = [{ ...retraction(tordek, renamed), effectVisibility: "GM_ONLY" }];

      expect((await kb.rejection({ ...retract(), entries })).message).toMatch(/effectVisibility/);
    });

    it("a source that could not have asserted every entry", async () => {
      const [renamed = "", active = ""] = await kb.record(
        PLAYER,
        "APP_WORKFLOW",
        fact(tordek, "character.name", { name: "Tordek Ironhand" }),
        fact(tordek, "character.lifecycle", { status: "ACTIVE" }),
      );

      expect((await kb.rejection(retract(renamed, active))).reason).toBe("NOT_AUTHORIZED");
    });

    it("a player's submission about someone else's character", async () => {
      const [renamed = ""] = await rename("Tordek Ironhand");

      expect((await kb.rejection({ ...retract(renamed), by: OTHER_PLAYER })).reason).toBe(
        "NOT_AUTHORIZED",
      );
    });
  });

  it("happens once to an entry, even within a batch", async () => {
    const [renamed = ""] = await rename("Tordek Ironhand");
    const twice = [retraction(tordek, renamed), retraction(tordek, renamed)];

    expect(await kb.rejection({ ...retract(), entries: twice })).toMatchObject({
      reason: "INVALID_ENTRY",
      entryIndex: 1,
    });
    await kb.append(retract(renamed));
    expect((await kb.rejection(retract(renamed))).reason).toBe("INVALID_ENTRY");
  });

  it("may take back a required value once the batch has given another", async () => {
    const original = (await read()).name.provenance.entryId;

    await kb.append({
      ...retract(),
      entries: [
        fact(tordek, "character.name", { name: "Tordek Ironhand" }),
        retraction(tordek, original),
      ],
    });

    expect((await read()).name.value).toBe("Tordek Ironhand");
  });

  it("works on places too", async () => {
    await kb.record(
      ADMINISTRATOR,
      "IMPORT",
      place("region", "myre"),
      fact("myre", "region.name", { name: "Myre Swamp" }),
    );
    const [renamed = ""] = await kb.record(
      GM,
      "GM_ACTION",
      fact("myre", "region.name", { name: "The Mire" }),
    );

    await expect(
      kb.record(GM, "GM_ACTION", retraction("myre", renamed)),
    ).resolves.toHaveLength(1);
  });
});
