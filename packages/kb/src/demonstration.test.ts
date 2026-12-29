/**
 * The end state K1 promises (doc/kb/REQUIREMENTS.md, Initial Slice), over HTTP
 * and in the world the real map describes. Its last sentence, about the
 * application's own tests, is demonstrated at integration.
 */
import { readFile } from "node:fs/promises";

import { afterAll, beforeAll, expect, it } from "vitest";

import type {
  Actor,
  AppendBatchResult,
  CharacterProjection,
  Entry,
  HistoryEntry,
  Provenance,
  ReadContext,
  Rejection,
  Source,
} from "@west-wiki/contract";

import { type ServedKb, serveKb } from "./http/test-client.js";
import { importMap } from "./import/import-map.js";
import { ANONYMOUS, as, GM, OTHER_PLAYER, PLAYER, SYSTEM } from "./test-support.js";

const MAP = new URL("../../../data/maps/western-reaches-surface.json", import.meta.url);
const START = "marins-hold";
const NOTE = "Marked by the thing in the mire.";
const REASON = "Swallowed whole at the ford.";

let kb: ServedKb;

beforeAll(async () => {
  kb = await serveKb();
  await importMap(kb.log, JSON.parse(await readFile(MAP, "utf8")));
});
afterAll(() => kb.stop());

let batches = 0;
const batch = (actor: Actor, source: Source, entries: Entry[], expected?: [string, number]) => ({
  idempotencyKey: `demonstration-${batches++}`,
  actor,
  source,
  entries,
  ...(expected !== undefined && { expectedVersions: { [expected[0]]: expected[1] } }),
});
const workflow = (ref: string): Source => ({ type: "APP_WORKFLOW", ref });

async function record(request: ReturnType<typeof batch>): Promise<AppendBatchResult> {
  const { status, body } = await kb.append(request);
  expect(body).not.toHaveProperty("reason");
  expect(status).toBe(201);
  return body as AppendBatchResult;
}

const statusFor = async (context: ReadContext, id: string) =>
  (await kb.read(`/characters/${id}`, context)).status;

async function characterFor(context: ReadContext, id: string): Promise<CharacterProjection> {
  const { status, body } = await kb.read(`/characters/${id}`, context);
  expect(status).toBe(200);
  return body as CharacterProjection;
}

const historyFor = async (context: ReadContext, id: string) =>
  (await kb.read(`/entities/${id}/history`, context)).body as HistoryEntry[];

it("demonstrates the K1 end state", async () => {
  // A player creates a draft that only they can see,
  const creation = batch(PLAYER, workflow("create-character"), [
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
      effect: { patch: { strength: 16, hp: 5, gear: ["backpack"] } },
    },
  ]);
  const id = (await record(creation)).created.tordek ?? "";
  const subject = { id };
  const draft = await characterFor(as(PLAYER), id);
  expect(draft.lifecycleStatus.value).toBe("DRAFT");
  for (const context of [as(OTHER_PLAYER), as(GM), ANONYMOUS]) {
    expect(await statusFor(context, id)).toBe(404);
  }

  // edits it,
  const edit = (hp: number, version: number) =>
    batch(
      PLAYER,
      workflow("edit-character"),
      [
        {
          kind: "FactAsserted",
          subject,
          factType: "character.gameData",
          factTypeVersion: 1,
          effect: { patch: { hp } },
        },
      ],
      [id, version],
    );
  await record(edit(7, draft.version));
  const edited = await characterFor(as(PLAYER), id);
  expect(edited.gameData).toEqual({ strength: 16, hp: 7, gear: ["backpack"] });

  // and activates it at a starting location,
  await record(
    batch(
      PLAYER,
      workflow("activate-character"),
      [
        {
          kind: "FactAsserted",
          subject,
          factType: "character.lifecycle",
          factTypeVersion: 1,
          effect: { status: "ACTIVE" },
        },
        {
          kind: "FactAsserted",
          subject,
          factType: "character.location",
          factTypeVersion: 1,
          effect: { locationId: START },
        },
        {
          kind: "FactAsserted",
          subject,
          factType: "entity.discoverability",
          factTypeVersion: 1,
          effect: { level: "CAMPAIGN" },
        },
      ],
      [id, edited.version],
    ),
  );

  // after which campaign members can see it and anonymous visitors cannot.
  expect(await characterFor(as(OTHER_PLAYER), id)).toMatchObject({
    lifecycleStatus: { value: "ACTIVE" },
    currentLocation: { value: { disclosed: true, entity: { id: START } } },
    gameData: {},
  });
  expect(await statusFor(ANONYMOUS, id)).toBe(404);

  // A GM records a GM-only note and overrides the lifecycle with a GM-only reason;
  const beforeNote = await characterFor(as(PLAYER), id);
  await record(
    batch(GM, { type: "GM_ACTION" }, [
      {
        kind: "FactAsserted",
        subject,
        factType: "character.note",
        factTypeVersion: 1,
        effect: { text: NOTE },
      },
    ]),
  );
  expect(await characterFor(as(PLAYER), id)).toEqual(beforeNote);
  await record(
    batch(GM, { type: "GM_ACTION" }, [
      {
        kind: "FactAsserted",
        subject,
        factType: "character.lifecycle",
        factTypeVersion: 1,
        effect: { status: "MISSING" },
        detail: { reason: REASON },
      },
    ]),
  );

  // the player sees the new status but neither the note nor the reason.
  const overridden = await characterFor(as(PLAYER), id);
  expect(overridden.lifecycleStatus).toMatchObject({
    value: "MISSING",
    provenance: { redacted: true },
  });
  const playersView = JSON.stringify([overridden, await historyFor(as(PLAYER), id)]);
  expect(playersView).not.toContain(NOTE);
  expect(playersView).not.toContain(REASON);
  expect((await characterFor(as(GM), id)).notes).toMatchObject([{ value: NOTE }]);
  expect(JSON.stringify(await historyFor(as(GM), id))).toContain(REASON);

  // A rename is retracted, after which the projection shows the original name
  const [renamed] = (
    await record(
      batch(PLAYER, workflow("edit-character"), [
        {
          kind: "FactAsserted",
          subject,
          factType: "character.name",
          factTypeVersion: 1,
          effect: { name: "Tordek Ironhand" },
        },
      ]),
    )
  ).entries;
  expect((await characterFor(as(PLAYER), id)).name.value).toBe("Tordek Ironhand");
  await record(
    batch(PLAYER, { type: "PLAYER_SUBMISSION" }, [
      { kind: "FactRetracted", subject, supersedes: [renamed?.entryId ?? ""] },
    ]),
  );
  expect((await characterFor(as(PLAYER), id)).name.value).toBe("Tordek");

  // while history shows both.
  const names = (await historyFor(as(PLAYER), id)).filter(
    ({ factType }) => factType === "character.name",
  );
  expect(names).toMatchObject([
    { effect: { name: "Tordek" }, superseded: false },
    { effect: { name: "Tordek Ironhand" }, superseded: true },
  ]);

  // A stale edit is rejected,
  const beforeStale = await historyFor(SYSTEM, id);
  const stale = await kb.append(edit(99, edited.version));
  expect(stale.status).toBe(409);
  expect((stale.body as Rejection).reason).toBe("VERSION_CONFLICT");

  // a repeated batch records nothing twice,
  const repeated = await kb.append(creation);
  expect(repeated).toMatchObject({ status: 200, body: { created: { tordek: id } } });
  expect(await historyFor(SYSTEM, id)).toEqual(beforeStale);
  expect((await kb.read(`/characters?ownerUserId=${PLAYER.userId}`, SYSTEM)).body).toHaveLength(1);

  // and every projected value traces to the entry that asserted it.
  expectEveryValueTraced(await characterFor(SYSTEM, id), await historyFor(SYSTEM, id));
});

function expectEveryValueTraced(character: CharacterProjection, history: HistoryEntry[]): void {
  const effectOf = ({ entryId }: Provenance) => {
    const entry = history.find(({ provenance }) => provenance.entryId === entryId);
    expect(entry).toMatchObject({ superseded: false });
    return entry?.effect;
  };
  const { name, lifecycleStatus, currentLocation, notes, gameData, gameDataProvenance } = character;

  expect(effectOf(name.provenance)).toEqual({ name: name.value });
  expect(effectOf(lifecycleStatus.provenance)).toEqual({ status: lifecycleStatus.value });
  if (currentLocation === undefined) throw new Error("Expected a location");
  expect(effectOf(currentLocation.provenance)).toEqual({ locationId: START });
  expect(notes).toHaveLength(1);
  for (const note of notes) expect(effectOf(note.provenance)).toEqual({ text: note.value });
  // This character's game data is one level deep, so each pointer is just a key.
  expect(Object.keys(gameDataProvenance).sort()).toEqual(
    Object.keys(gameData)
      .map((key) => `/${key}`)
      .sort(),
  );
  for (const [pointer, provenance] of Object.entries(gameDataProvenance)) {
    const key = pointer.slice(1);
    expect(effectOf(provenance)).toMatchObject({ patch: { [key]: gameData[key] } });
  }
}
