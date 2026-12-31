import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { itemCatalogFrom, readItemCatalog } from "./item-catalog.js";

const CATALOG = readItemCatalog(
  fileURLToPath(new URL("../../../../data/game-systems/shadowdark/items.json", import.meta.url)),
);

const byId = (id: string) => CATALOG.items.find((item) => item.id === id);

/** A minimal valid catalog, so a teeth test cannot be fooled by the real one. */
const catalog = (...items: unknown[]) => ({
  gameSystem: "shadowdark",
  source: "test",
  items: items.length > 0 ? items : [item()],
});
const item = (overrides: Record<string, unknown> = {}) => ({
  id: "torch",
  name: "Torch",
  category: "gear",
  costCp: 50,
  costQuantity: 1,
  slots: 1,
  perSlot: 1,
  description: "Burns for an hour.",
  ...overrides,
});

describe("the Shadowdark item catalog", () => {
  it("loads", () => {
    expect(CATALOG.gameSystem).toBe("shadowdark");
    expect(CATALOG.items.length).toBeGreaterThan(30);
  });

  it("covers every category the sheet offers", () => {
    const categories = new Set(CATALOG.items.map((i) => i.category));
    expect([...categories].sort()).toEqual(["armor", "gear", "kit", "weapon"]);
  });

  it("gives every entry a unique id", () => {
    const ids = CATALOG.items.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  // Spot-checks against the book (Shadowdark RPG pp. 33-37). These are the
  // values a transcription slip would quietly get wrong, and a wrong slot
  // count means the sheet miscounts capacity for every character carrying it.
  it("matches the book on armor", () => {
    expect(byId("chainmail")).toMatchObject({ costCp: 6000, slots: 2 });
    expect(byId("chainmail")?.armor).toMatchObject({ ac: 13, addsDexModifier: true });
    expect(byId("plate-mail")).toMatchObject({ costCp: 13000, slots: 3 });
    expect(byId("plate-mail")?.armor).toMatchObject({ ac: 15, addsDexModifier: false });
    expect(byId("leather-armor")).toMatchObject({ costCp: 1000, slots: 1 });
    expect(byId("shield")?.armor).toMatchObject({ acBonus: 2 });
  });

  it("matches the book on what shares a slot", () => {
    expect(byId("arrows")).toMatchObject({ perSlot: 20, costCp: 100, costQuantity: 20 });
    expect(byId("crossbow-bolts")?.perSlot).toBe(20);
    expect(byId("rations")).toMatchObject({ perSlot: 3, costCp: 50, costQuantity: 3 });
    expect(byId("iron-spikes")?.perSlot).toBe(10);
    expect(byId("gem")?.perSlot).toBe(10);
  });

  it("makes the first backpack free to carry", () => {
    expect(byId("backpack")?.firstFree).toBe(true);
    // Nothing else is: coins are the other free-to-carry rule, and they are
    // not a catalog entry - that rule belongs to slot counting.
    const free = CATALOG.items.filter((i) => i.firstFree === true).map((i) => i.id);
    expect(free).toEqual(["backpack"]);
  });

  it("has no entry for coins", () => {
    expect(byId("coin")).toBeUndefined();
  });

  it("matches the book on weapons", () => {
    expect(byId("greatsword")).toMatchObject({ costCp: 1200, slots: 2 });
    expect(byId("greatsword")?.weapon).toMatchObject({ damage: "1d12" });
    expect(byId("bastard-sword")?.weapon).toMatchObject({
      damage: "1d8",
      versatileDamage: "1d10",
    });
    expect(byId("club")?.costCp).toBe(5);
    expect(byId("dagger")?.weapon).toMatchObject({ kind: "melee-or-ranged" });
  });

  it("gives the crawling kit the book's seven slots and seven gold", () => {
    const kit = byId("crawling-kit");
    expect(kit).toMatchObject({ costCp: 700, slots: 7, category: "kit" });
    expect(kit?.kit?.contents.map((c) => c.itemId)).toEqual([
      "backpack",
      "flint-and-steel",
      "torch",
      "rations",
      "iron-spikes",
      "grappling-hook",
      "rope",
    ]);
  });

  it("prices the crawling kit at what its contents cost", () => {
    // The book charges 7 gp for the kit and 7 gp for the same items bought
    // separately. If those disagree, one of the two transcriptions is wrong.
    const kit = byId("crawling-kit");
    const parts = (kit?.kit?.contents ?? []).reduce((total, content) => {
      const part = byId(content.itemId);
      if (!part?.costCp) return total;
      return total + Math.ceil(content.quantity / part.costQuantity) * part.costCp;
    }, 0);

    expect(parts).toBe(kit?.costCp);
  });

  it("fills the crawling kit's seven slots from its contents", () => {
    // The same arithmetic #119 will use - ceil(quantity / perSlot) x slots,
    // with the first backpack free - checked against a total the book states
    // separately. Two independent numbers from the book have to agree, so a
    // slip in either transcription shows up here.
    const kit = byId("crawling-kit");
    const used = (kit?.kit?.contents ?? []).reduce((total, content) => {
      const part = byId(content.itemId);
      if (!part) return total;
      const free = part.firstFree === true ? 1 : 0;
      const charged = Math.max(0, content.quantity - free);
      return total + Math.ceil(charged / part.perSlot) * part.slots;
    }, 0);

    expect(used).toBe(kit?.slots);
  });

  it("names only items it has, in every kit", () => {
    const ids = new Set(CATALOG.items.map((i) => i.id));
    for (const kit of CATALOG.items.filter((i) => i.category === "kit")) {
      for (const content of kit.kit?.contents ?? []) {
        expect(ids.has(content.itemId), `${kit.id} -> ${content.itemId}`).toBe(true);
      }
    }
  });

  it("describes every entry in its own words", () => {
    for (const entry of CATALOG.items) {
      expect(entry.description.length, entry.id).toBeGreaterThan(0);
    }
  });
});

describe("itemCatalogFrom", () => {
  it("accepts a well-formed catalog", () => {
    expect(itemCatalogFrom(catalog()).items).toHaveLength(1);
  });

  it("refuses a duplicate id", () => {
    expect(() => itemCatalogFrom(catalog(item(), item()))).toThrow(/declared twice/);
  });

  it("refuses an unknown category", () => {
    expect(() => itemCatalogFrom(catalog(item({ category: "relic" })))).toThrow(/relic/);
  });

  it("refuses a negative cost", () => {
    expect(() => itemCatalogFrom(catalog(item({ costCp: -1 })))).toThrow(/copper/);
  });

  it("allows a cost the book does not fix", () => {
    expect(() => itemCatalogFrom(catalog(item({ costCp: null })))).not.toThrow();
  });

  it("refuses fewer than one unit per slot, or per price", () => {
    expect(() => itemCatalogFrom(catalog(item({ perSlot: 0 })))).toThrow(/per slot/);
    expect(() => itemCatalogFrom(catalog(item({ costQuantity: 0 })))).toThrow(/costQuantity/);
  });

  it("refuses an item that fills no slot", () => {
    expect(() => itemCatalogFrom(catalog(item({ slots: 0 })))).toThrow(/at least one slot/);
  });

  it("refuses an entry with no description", () => {
    expect(() => itemCatalogFrom(catalog(item({ description: "" })))).toThrow(/description/);
  });

  it("refuses a kit naming an item the catalog does not have", () => {
    const kit = item({
      id: "kit",
      category: "kit",
      kit: { contents: [{ itemId: "ghost-lantern", quantity: 1 }] },
    });
    expect(() => itemCatalogFrom(catalog(item(), kit))).toThrow(/ghost-lantern/);
  });

  it("refuses a catalog with no items", () => {
    expect(() => itemCatalogFrom({ gameSystem: "x", source: "y", items: [] })).toThrow(/items/);
  });
});
