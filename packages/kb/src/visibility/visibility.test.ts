import { describe, expect, it } from "vitest";

import {
  type ReadContext,
  VISIBILITY_LEVELS,
  type VisibilityLevel,
} from "@west-wiki/contract";

import type { StoredEntry } from "../log/event-log.js";
import { canDiscover, canSee, discoverabilityOf, isWider, ownerOf } from "./visibility.js";

const OWNER = "player-1";
const viewer = (userId: string, tier: "PLAYER" | "GM" | "ADMINISTRATOR"): ReadContext => ({
  kind: "viewer",
  userId,
  tier,
});
const CONTEXTS = {
  anonymous: { kind: "viewer", tier: "ANONYMOUS" },
  member: viewer("player-2", "PLAYER"),
  owner: viewer(OWNER, "PLAYER"),
  "owning GM": viewer(OWNER, "GM"),
  GM: viewer("gm-1", "GM"),
  administrator: viewer("admin-1", "ADMINISTRATOR"),
  system: { kind: "system" },
} satisfies Record<string, ReadContext>;
type Who = keyof typeof CONTEXTS;

/** Who a rule lets in at each level, out of everyone above. */
const allowed = (
  rule: (context: ReadContext, level: VisibilityLevel, owner?: string) => boolean,
  owner?: string,
) =>
  Object.fromEntries(
    VISIBILITY_LEVELS.map((level) => [
      level,
      (Object.keys(CONTEXTS) as Who[]).filter((who) => rule(CONTEXTS[who], level, owner)),
    ]),
  );

const EVERYONE = Object.keys(CONTEXTS);
const MEMBERS = EVERYONE.filter((who) => who !== "anonymous");
const GMS = ["owning GM", "GM", "administrator", "system"];

const entry = (overrides: Partial<StoredEntry>): StoredEntry =>
  ({ kind: "FactAsserted", supersededBy: null, effect: {}, ...overrides }) as StoredEntry;
const creation = entry({
  kind: "EntityCreated",
  effect: { ownerUserId: OWNER, discoverability: "OWNER" },
});
const setTo = (level: VisibilityLevel, supersededBy: string | null = null) =>
  entry({ factType: "entity.discoverability", effect: { level }, supersededBy });

describe("canDiscover", () => {
  it("lets in whom the table says, and at OWNER the owner alone", () => {
    expect(allowed(canDiscover, OWNER)).toEqual({
      PUBLIC: EVERYONE,
      CAMPAIGN: MEMBERS,
      OWNER: ["owner", "owning GM", "system"],
      GM_ONLY: GMS,
    });
  });

  it("reads OWNER as GM_ONLY when there is no owner", () => {
    expect(allowed(canDiscover).OWNER).toEqual(GMS);
  });
});

describe("canSee", () => {
  it("lets in whom the table says, and at OWNER the owner and GMs", () => {
    expect(allowed(canSee, OWNER)).toEqual({
      PUBLIC: EVERYONE,
      CAMPAIGN: MEMBERS,
      OWNER: ["owner", ...GMS],
      GM_ONLY: GMS,
    });
  });

  it("reads OWNER as GM_ONLY when there is no owner", () => {
    expect(allowed(canSee).OWNER).toEqual(GMS);
  });
});

describe("isWider", () => {
  it("orders the levels from PUBLIC to GM_ONLY", () => {
    expect(isWider("PUBLIC", "CAMPAIGN", OWNER)).toBe(true);
    expect(isWider("CAMPAIGN", "OWNER", OWNER)).toBe(true);
    expect(isWider("OWNER", "GM_ONLY", OWNER)).toBe(true);
    expect(isWider("OWNER", "OWNER", OWNER)).toBe(false);
    expect(isWider("GM_ONLY", "PUBLIC", OWNER)).toBe(false);
  });

  it("counts OWNER as GM_ONLY when there is no owner", () => {
    expect(isWider("OWNER", "GM_ONLY", undefined)).toBe(false);
  });
});

describe("ownerOf", () => {
  it("is the owner a character was created with; a place has none", () => {
    expect(ownerOf([creation])).toBe(OWNER);
    expect(ownerOf([entry({ kind: "EntityCreated", effect: { discoverability: "PUBLIC" } })])).toBe(
      undefined,
    );
  });
});

describe("discoverabilityOf", () => {
  it("is what the entity was created with, until a fact changes it", () => {
    expect(discoverabilityOf([creation])).toBe("OWNER");
    expect(discoverabilityOf([creation, setTo("CAMPAIGN"), setTo("PUBLIC")])).toBe("PUBLIC");
  });

  it("passes over a fact that has been superseded", () => {
    expect(discoverabilityOf([creation, setTo("CAMPAIGN"), setTo("PUBLIC", "entry-9")])).toBe(
      "CAMPAIGN",
    );
  });
});
