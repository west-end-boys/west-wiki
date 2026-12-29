import type { Entry, FactAsserted } from "../batch.js";
import type { Actor, ReadContext } from "../context.js";
import type { AppendStep, Fixture } from "./fixture.js";

const PLAYER: Actor = { userId: "player-1", tier: "PLAYER" };
const GM: Actor = { userId: "gm-1", tier: "GM" };
const IMPORTER: Actor = { userId: "map-import", tier: "ADMINISTRATOR" };

const AS_OWNER: ReadContext = { kind: "viewer", ...PLAYER };
const AS_OTHER_PLAYER: ReadContext = { kind: "viewer", userId: "player-2", tier: "PLAYER" };
const AS_GM: ReadContext = { kind: "viewer", ...GM };
const AS_ANONYMOUS: ReadContext = { kind: "viewer", tier: "ANONYMOUS" };
const AS_SYSTEM: ReadContext = { kind: "system" };

const SUBJECT = { id: "$tordek" };
const RECORDED = { outcome: "recorded" } as const;
const NOT_FOUND = { outcome: "not-found" } as const;

/** Import two regions, a settlement anyone can find, and a ruin only GMs know of. */
const importWorld: AppendStep = {
  step: "import",
  append: {
    idempotencyKey: "import",
    actor: IMPORTER,
    source: { type: "IMPORT", ref: "fixture-map" },
    entries: [
      ...region("gloaming", "The Gloaming"),
      ...region("myre", "Myre Swamp"),
      ...location("marins-hold", "PUBLIC", [
        fact("location.name", "marins-hold", { name: "Marin's Hold" }),
        fact("location.kind", "marins-hold", { kind: "settlement", scale: "village" }),
        fact("location.position", "marins-hold", {
          hex: { column: 40, row: 29 },
          regionId: "gloaming",
        }),
      ]),
      ...location("castle-ruins", "GM_ONLY", [
        fact("location.name", "castle-ruins", { name: "Myre Castle Ruins" }),
        fact("location.kind", "castle-ruins", { kind: "point-of-interest" }),
        fact("location.position", "castle-ruins", {
          hex: { column: 12, row: 50 },
          regionId: "myre",
        }),
      ]),
    ],
  },
  expect: RECORDED,
};

const createDraft: AppendStep = {
  step: "create",
  append: {
    idempotencyKey: "create",
    actor: PLAYER,
    source: { type: "APP_WORKFLOW", ref: "create-character" },
    entries: [
      {
        kind: "EntityCreated",
        entityType: "character",
        localRef: "tordek",
        ownerUserId: PLAYER.userId,
        campaignId: "western-reaches",
        gameSystem: "shadowdark",
        discoverability: "OWNER",
      },
      {
        kind: "FactAsserted",
        subject: { localRef: "tordek" },
        factType: "character.name",
        factTypeVersion: 1,
        effect: { name: "Tordek" },
      },
      {
        kind: "FactAsserted",
        subject: { localRef: "tordek" },
        factType: "character.gameData",
        factTypeVersion: 1,
        effect: { patch: { strength: 16, gear: ["backpack"] } },
      },
    ],
  },
  expect: RECORDED,
};

const activate: AppendStep = {
  step: "activate",
  append: {
    idempotencyKey: "activate",
    actor: PLAYER,
    source: { type: "APP_WORKFLOW", ref: "activate-character" },
    expectedVersions: { $tordek: "$create.version" },
    entries: [
      fact("character.lifecycle", "$tordek", { status: "ACTIVE" }),
      fact("character.location", "$tordek", { locationId: "marins-hold" }),
      fact("entity.discoverability", "$tordek", { level: "CAMPAIGN" }),
    ],
  },
  expect: RECORDED,
};

const inPlay = [importWorld, createDraft, activate];

/** Every fixture starts from an empty KB. The cases are listed in doc/contract/KB-API.md. */
export const FIXTURES: readonly Fixture[] = [
  {
    name: "a rename, retracted",
    steps: [
      createDraft,
      {
        step: "rename",
        append: {
          idempotencyKey: "rename",
          actor: PLAYER,
          source: { type: "APP_WORKFLOW", ref: "edit-character" },
          entries: [fact("character.name", "$tordek", { name: "Tordek Ironhand" })],
        },
        expect: RECORDED,
      },
      {
        step: "renamed",
        as: AS_OWNER,
        read: { character: "$tordek" },
        expect: { outcome: "found", matches: { name: { value: "Tordek Ironhand" } } },
      },
      {
        step: "retract",
        append: {
          idempotencyKey: "retract",
          actor: PLAYER,
          source: { type: "PLAYER_SUBMISSION" },
          entries: [{ kind: "FactRetracted", subject: SUBJECT, supersedes: ["$rename.0"] }],
        },
        expect: RECORDED,
      },
      {
        step: "restored",
        as: AS_OWNER,
        read: { character: "$tordek" },
        expect: {
          outcome: "found",
          matches: { name: { value: "Tordek", provenance: { entryId: "$create.1" } } },
        },
      },
      {
        step: "history",
        as: AS_OWNER,
        read: { historyOf: "$tordek" },
        expect: {
          outcome: "found",
          matches: [
            { kind: "EntityCreated", superseded: false },
            { factType: "character.name", effect: { name: "Tordek" }, superseded: false },
            { factType: "character.gameData", superseded: false },
            { factType: "character.name", effect: { name: "Tordek Ironhand" }, superseded: true },
            { kind: "FactRetracted", effect: { supersedes: ["$rename.0"] }, superseded: false },
          ],
        },
      },
    ],
  },
  {
    name: "a GM-only note",
    steps: [
      ...inPlay,
      gmNote("Owes the thieves' guild."),
      {
        step: "gm-reads",
        as: AS_GM,
        read: { character: "$tordek" },
        expect: { outcome: "found", matches: { notes: [{ value: "Owes the thieves' guild." }] } },
      },
      {
        step: "owner-reads",
        as: AS_OWNER,
        read: { character: "$tordek" },
        expect: { outcome: "found", matches: { notes: [] }, neverContains: ["thieves"] },
      },
      {
        step: "owner-history",
        as: AS_OWNER,
        read: { historyOf: "$tordek" },
        expect: {
          outcome: "found",
          matches: [
            { kind: "EntityCreated" },
            { factType: "character.name" },
            { factType: "character.gameData" },
            { factType: "character.lifecycle" },
            { factType: "character.location" },
            { factType: "entity.discoverability" },
          ],
          neverContains: ["thieves", "character.note"],
        },
      },
    ],
  },
  {
    name: "a lifecycle override with a GM-only reason",
    steps: [
      ...inPlay,
      {
        step: "override",
        append: {
          idempotencyKey: "override",
          actor: GM,
          source: { type: "GM_ACTION" },
          entries: [
            {
              kind: "FactAsserted",
              subject: SUBJECT,
              factType: "character.lifecycle",
              factTypeVersion: 1,
              effect: { status: "DEAD" },
              detail: { reason: "Poisoned by the abbot." },
            },
          ],
        },
        expect: RECORDED,
      },
      {
        step: "owner-reads",
        as: AS_OWNER,
        read: { character: "$tordek" },
        expect: {
          outcome: "found",
          matches: {
            lifecycleStatus: {
              value: "DEAD",
              provenance: { redacted: true, entryId: "$override.0" },
            },
            countsAgainstRosterLimit: false,
          },
          neverContains: ["abbot", GM.userId],
        },
      },
      {
        step: "gm-reads",
        as: AS_GM,
        read: { character: "$tordek" },
        expect: {
          outcome: "found",
          matches: {
            lifecycleStatus: { value: "DEAD", provenance: { redacted: false, author: GM } },
          },
        },
      },
    ],
  },
  {
    name: "a draft, then activated",
    steps: [
      importWorld,
      createDraft,
      {
        step: "owner-finds-draft",
        as: AS_OWNER,
        read: { character: "$tordek" },
        expect: {
          outcome: "found",
          matches: { lifecycleStatus: { value: "DRAFT" }, gameData: { strength: 16 } },
        },
      },
      {
        step: "gm-cannot",
        as: AS_GM,
        read: { character: "$tordek" },
        expect: NOT_FOUND,
      },
      {
        step: "other-player-cannot",
        as: AS_OTHER_PLAYER,
        read: { character: "$tordek" },
        expect: NOT_FOUND,
      },
      {
        step: "anonymous-cannot",
        as: AS_ANONYMOUS,
        read: { character: "$tordek" },
        expect: NOT_FOUND,
      },
      activate,
      {
        step: "other-player-finds-active",
        as: AS_OTHER_PLAYER,
        read: { character: "$tordek" },
        expect: {
          outcome: "found",
          matches: {
            name: { value: "Tordek" },
            lifecycleStatus: { value: "ACTIVE" },
            currentLocation: { value: { disclosed: true, entity: { id: "marins-hold" } } },
          },
          neverContains: ["strength", "backpack"],
        },
      },
      {
        step: "gm-reads-the-sheet",
        as: AS_GM,
        read: { character: "$tordek" },
        expect: { outcome: "found", matches: { gameData: { strength: 16, gear: ["backpack"] } } },
      },
      {
        step: "anonymous-still-cannot",
        as: AS_ANONYMOUS,
        read: { character: "$tordek" },
        expect: NOT_FOUND,
      },
    ],
  },
  {
    name: "a stale edit",
    steps: [
      createDraft,
      edit("first-edit", { strength: 17 }),
      {
        ...edit("stale-edit", { strength: 18 }),
        expect: { outcome: "rejected", reason: "VERSION_CONFLICT" },
      },
      {
        step: "unchanged",
        as: AS_OWNER,
        read: { character: "$tordek" },
        expect: {
          outcome: "found",
          matches: { gameData: { strength: 17 } },
          sameVersionAs: "first-edit",
        },
      },
    ],
  },
  {
    name: "a repeated batch",
    steps: [
      createDraft,
      { ...createDraft, step: "create-again", expect: { outcome: "repeated", of: "create" } },
      {
        step: "only-one",
        as: AS_OWNER,
        read: { charactersOwnedBy: PLAYER.userId },
        expect: { outcome: "found", matches: [{ id: "$tordek" }] },
      },
    ],
  },
  {
    name: "a reused idempotency key",
    steps: [
      createDraft,
      {
        step: "reuse",
        append: {
          idempotencyKey: createDraft.append.idempotencyKey,
          actor: PLAYER,
          source: { type: "APP_WORKFLOW", ref: "edit-character" },
          entries: [fact("character.name", "$tordek", { name: "Someone Else" })],
        },
        expect: { outcome: "rejected", reason: "IDEMPOTENCY_MISMATCH" },
      },
      {
        step: "unchanged",
        as: AS_OWNER,
        read: { character: "$tordek" },
        expect: {
          outcome: "found",
          matches: { name: { value: "Tordek" } },
          sameVersionAs: "create",
        },
      },
    ],
  },
  {
    name: "a hidden entry leaves the player's version alone",
    steps: [
      ...inPlay,
      {
        step: "before",
        as: AS_OWNER,
        read: { character: "$tordek" },
        expect: { outcome: "found", matches: {} },
      },
      gmNote("Secretly cursed."),
      {
        step: "after",
        as: AS_OWNER,
        read: { character: "$tordek" },
        expect: { outcome: "found", matches: { notes: [] }, sameVersionAs: "before" },
      },
      {
        step: "system-reads",
        as: AS_SYSTEM,
        read: { character: "$tordek" },
        expect: {
          outcome: "found",
          matches: { notes: [{ value: "Secretly cursed." }] },
          differentVersionFrom: "before",
        },
      },
      {
        step: "edit-is-not-a-conflict",
        append: {
          idempotencyKey: "edit",
          actor: PLAYER,
          source: { type: "APP_WORKFLOW", ref: "edit-character" },
          expectedVersions: { $tordek: "$before.version" },
          entries: [fact("character.gameData", "$tordek", { patch: { strength: 17 } })],
        },
        expect: RECORDED,
      },
    ],
  },
  {
    name: "a character at a GM-only location",
    steps: [
      ...inPlay,
      {
        step: "moved-by-gm",
        append: {
          idempotencyKey: "move",
          actor: GM,
          source: { type: "GM_ACTION" },
          entries: [fact("character.location", "$tordek", { locationId: "castle-ruins" })],
        },
        expect: RECORDED,
      },
      {
        step: "owner-reads",
        as: AS_OWNER,
        read: { character: "$tordek" },
        expect: {
          outcome: "found",
          matches: { currentLocation: { value: { disclosed: false } } },
          neverContains: ["castle-ruins", "Myre Castle Ruins"],
        },
      },
      {
        step: "owner-history",
        as: AS_OWNER,
        read: { historyOf: "$tordek" },
        expect: {
          outcome: "found",
          matches: [
            { kind: "EntityCreated" },
            { factType: "character.name" },
            { factType: "character.gameData" },
            { factType: "character.lifecycle" },
            { factType: "character.location", effect: { locationId: "marins-hold" } },
            { factType: "entity.discoverability" },
            { factType: "character.location", effect: { locationId: { disclosed: false } } },
          ],
          neverContains: ["castle-ruins"],
        },
      },
      {
        step: "gm-reads",
        as: AS_GM,
        read: { character: "$tordek" },
        expect: {
          outcome: "found",
          matches: {
            currentLocation: { value: { disclosed: true, entity: { id: "castle-ruins" } } },
          },
        },
      },
    ],
  },
  {
    name: "regions, and locations naming them",
    steps: [
      importWorld,
      {
        step: "regions",
        as: AS_ANONYMOUS,
        read: { all: "regions" },
        expect: {
          outcome: "found",
          matches: [
            { id: "gloaming", name: { value: "The Gloaming" } },
            { id: "myre", name: { value: "Myre Swamp" } },
          ],
        },
      },
      {
        step: "player-locations",
        as: AS_OTHER_PLAYER,
        read: { all: "locations" },
        expect: {
          outcome: "found",
          matches: [
            {
              id: "marins-hold",
              kind: { value: { kind: "settlement", scale: "village" } },
              hex: { value: { column: 40, row: 29 } },
              region: {
                value: { disclosed: true, entity: { id: "gloaming", name: "The Gloaming" } },
              },
            },
          ],
          neverContains: ["castle-ruins"],
        },
      },
      {
        step: "player-cannot-find-the-ruins",
        as: AS_OTHER_PLAYER,
        read: { location: "castle-ruins" },
        expect: NOT_FOUND,
      },
      {
        step: "gm-locations",
        as: AS_GM,
        read: { all: "locations" },
        expect: { outcome: "found", matches: [{ id: "marins-hold" }, { id: "castle-ruins" }] },
      },
    ],
  },
];

type FactTypes = FactAsserted["factType"];

function fact<T extends FactTypes>(
  factType: T,
  subjectId: string,
  effect: FactAsserted<T>["effect"],
): FactAsserted {
  // The compiler cannot see that a generic T picks one arm of the union.
  return {
    kind: "FactAsserted",
    subject: { id: subjectId },
    factType,
    factTypeVersion: 1,
    effect,
  } as FactAsserted;
}

function region(id: string, name: string): Entry[] {
  return [
    { kind: "EntityCreated", entityType: "region", entityId: id, discoverability: "PUBLIC" },
    fact("region.name", id, { name }),
  ];
}

function location(
  id: string,
  discoverability: "PUBLIC" | "GM_ONLY",
  facts: FactAsserted[],
): Entry[] {
  return [
    { kind: "EntityCreated", entityType: "location", entityId: id, discoverability },
    ...facts,
  ];
}

function gmNote(text: string): AppendStep {
  return {
    step: "note",
    append: {
      idempotencyKey: "note",
      actor: GM,
      source: { type: "GM_ACTION" },
      entries: [fact("character.note", "$tordek", { text })],
    },
    expect: RECORDED,
  };
}

/** Edit game data as if last seen when the character was created. */
function edit(step: string, patch: Record<string, unknown>): AppendStep {
  return {
    step,
    append: {
      idempotencyKey: step,
      actor: PLAYER,
      source: { type: "APP_WORKFLOW", ref: "edit-character" },
      expectedVersions: { $tordek: "$create.version" },
      entries: [fact("character.gameData", "$tordek", { patch })],
    },
    expect: RECORDED,
  };
}
