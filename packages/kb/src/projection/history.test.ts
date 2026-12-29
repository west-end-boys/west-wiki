import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EntityId, ReadContext } from "@west-wiki/contract";

import {
  ADMINISTRATOR,
  ANONYMOUS,
  as,
  fact,
  GM,
  OTHER_PLAYER,
  place,
  PLAYER,
  retraction,
  SYSTEM,
  TestKb,
} from "../test-support.js";
import { readHistory } from "./history.js";

describe("readHistory", () => {
  let kb: TestKb;
  let tordek: EntityId;

  beforeEach(async () => {
    kb = new TestKb();
    tordek = await kb.createCharacter();
  });
  afterEach(() => kb.log.close());

  const history = async (context: ReadContext, id = tordek) => {
    const entries = await readHistory(kb.log, context, id);
    if (entries === null) throw new Error("Expected the entity to be found");
    return entries;
  };
  const lastSeenBy = async (context: ReadContext) => (await history(context)).at(-1);

  it("shows both names after a rename is taken back, the rename superseded", async () => {
    const [renamed = ""] = await kb.record(
      PLAYER,
      "APP_WORKFLOW",
      fact(tordek, "character.name", { name: "Tordek Ironhand" }),
    );
    await kb.record(PLAYER, "PLAYER_SUBMISSION", retraction(tordek, renamed));

    expect(await history(as(PLAYER))).toMatchObject([
      { kind: "EntityCreated", superseded: false },
      {
        kind: "FactAsserted",
        factType: "character.name",
        effect: { name: "Tordek" },
        superseded: false,
      },
      { effect: { name: "Tordek Ironhand" }, superseded: true, provenance: { entryId: renamed } },
      { kind: "FactRetracted", effect: { supersedes: [renamed] }, superseded: false },
    ]);
  });

  it("gives detail only with full provenance", async () => {
    await kb.record(
      GM,
      "GM_ACTION",
      fact(tordek, "character.lifecycle", { status: "DEAD" }, { detail: { reason: "Poisoned." } }),
    );

    expect(await lastSeenBy(as(GM))).toMatchObject({
      detail: { reason: "Poisoned." },
      provenance: { redacted: false, author: GM },
    });
    const seen = await lastSeenBy(as(PLAYER));
    expect(seen).toMatchObject({ effect: { status: "DEAD" }, provenance: { redacted: true } });
    expect(seen).not.toHaveProperty("detail");
    expect(JSON.stringify(seen)).not.toMatch(/Poisoned|gm-1/);
  });

  it("leaves out a hidden entry, with nothing to show that it is there", async () => {
    const before = await history(as(PLAYER));
    await kb.record(GM, "GM_ACTION", fact(tordek, "character.note", { text: "Cursed." }));

    expect(await history(as(PLAYER))).toEqual(before);
    expect(await history(SYSTEM)).toHaveLength(before.length + 1);
  });

  it("names only the entries a viewer may see among those a retraction takes back", async () => {
    const [shown = "", hidden = ""] = await kb.record(
      GM,
      "GM_ACTION",
      fact(tordek, "character.note", { text: "Brave." }, { effectVisibility: "CAMPAIGN" }),
      fact(tordek, "character.note", { text: "Cursed." }),
    );
    await kb.record(GM, "GM_ACTION", retraction(tordek, shown, hidden));

    expect((await lastSeenBy(as(GM)))?.effect).toEqual({ supersedes: [shown, hidden] });
    expect((await lastSeenBy(as(PLAYER)))?.effect).toEqual({ supersedes: [shown] });
  });

  it("tells the discoverability an entity was created with to those who may know it", async () => {
    const created = async (context: ReadContext) => (await history(context))[0]?.effect;

    expect(await created(as(PLAYER))).toHaveProperty("discoverability", "CAMPAIGN");
    expect(await created(as(GM))).toHaveProperty("discoverability");
    expect(await created(as(OTHER_PLAYER))).not.toHaveProperty("discoverability");
    expect(await created(as(OTHER_PLAYER))).toHaveProperty("gameSystem", "shadowdark");
  });

  it("has no log positions", async () => {
    expect(JSON.stringify(await history(SYSTEM))).not.toMatch(/position/i);
  });

  it("does not find an entity that is missing or undiscoverable", async () => {
    const draft = await kb.createCharacter("OWNER");

    expect(await readHistory(kb.log, SYSTEM, "nobody")).toBeNull();
    expect(await readHistory(kb.log, as(GM), draft)).toBeNull();
    expect(await readHistory(kb.log, ANONYMOUS, tordek)).toBeNull();
  });

  describe("references", () => {
    beforeEach(async () => {
      const location = (id: EntityId, level: "PUBLIC" | "GM_ONLY", regionId: EntityId) => [
        place("location", id, level),
        fact(id, "location.name", { name: id }),
        fact(id, "location.kind", { kind: "point-of-interest" }),
        fact(id, "location.position", { hex: { column: 1, row: 2 }, regionId }),
      ];
      await kb.record(
        ADMINISTRATOR,
        "IMPORT",
        place("region", "gloaming"),
        fact("gloaming", "region.name", { name: "The Gloaming" }),
        ...location("inn", "PUBLIC", "gloaming"),
        ...location("lair", "GM_ONLY", "gloaming"),
      );
    });
    const moveTo = (locationId: EntityId) =>
      kb.record(GM, "GM_ACTION", fact(tordek, "character.location", { locationId }));

    it("are given to those who can discover the entity, and undisclosed to others", async () => {
      await moveTo("inn");
      await moveTo("lair");
      const places = async (context: ReadContext) =>
        (await history(context)).slice(-2).map(({ effect }) => effect.locationId);

      expect(await places(as(GM))).toEqual(["inn", "lair"]);
      expect(await places(as(PLAYER))).toEqual(["inn", { disclosed: false }]);
    });

    it("are undisclosed inside a larger effect too, leaving the rest", async () => {
      await kb.record(
        GM,
        "GM_ACTION",
        fact("gloaming", "entity.discoverability", { level: "GM_ONLY" }),
      );

      expect((await history(as(PLAYER), "inn")).at(-1)?.effect).toEqual({
        hex: { column: 1, row: 2 },
        regionId: { disclosed: false },
      });
    });

    it("do not cost a read each", async () => {
      await moveTo("inn");
      await moveTo("lair");
      const count = async () => {
        const spies = [vi.spyOn(kb.log, "readEntity"), vi.spyOn(kb.log, "readEntitiesOfType")];
        await history(SYSTEM);
        const calls = spies.reduce((total, spy) => total + spy.mock.calls.length, 0);
        for (const spy of spies) spy.mockRestore();
        return calls;
      };
      const few = await count();
      await moveTo("inn");
      await moveTo("lair");

      expect(few).toBeGreaterThan(0);
      expect(await count()).toBe(few);
    });
  });
});
