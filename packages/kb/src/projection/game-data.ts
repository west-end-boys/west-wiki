import { applyMergePatch, type Provenance } from "@west-wiki/contract";

import type { ViewedFact } from "./entity-view.js";

type Fields = Record<string, unknown>;

export interface FoldedGameData {
  gameData: Fields;
  /** By JSON Pointer (RFC 6901), for each value that is not an object with members. */
  gameDataProvenance: Record<string, Provenance>;
}

/** Apply patches in order, remembering which was the last to set each value. */
export function foldGameData(patches: ViewedFact<"character.gameData">[]): FoldedGameData {
  let gameData: Fields = {};
  const setBy = new Map<string, Provenance>();
  for (const { effect, provenance } of patches) {
    gameData = applyMergePatch(gameData, effect.patch);
    for (const pointer of pointersIn(effect.patch)) setBy.set(pointer, provenance);
  }

  // `setBy` still names values that later patches removed, so ask only about what is left.
  const gameDataProvenance: Record<string, Provenance> = {};
  for (const pointer of leavesOf(gameData)) {
    const provenance = setBy.get(pointer);
    if (provenance === undefined) throw new Error(`No patch set the game data at ${pointer}`);
    gameDataProvenance[pointer] = provenance;
  }
  return { gameData, gameDataProvenance };
}

/** Everything a patch touches, objects included: emptying one makes it a value itself. */
function pointersIn(fields: Fields, parent = ""): string[] {
  return Object.entries(fields).flatMap(([key, value]) => {
    const pointer = `${parent}/${escape(key)}`;
    return isObject(value) ? [pointer, ...pointersIn(value, pointer)] : [pointer];
  });
}

function leavesOf(fields: Fields, parent = ""): string[] {
  return Object.entries(fields).flatMap(([key, value]) => {
    const pointer = `${parent}/${escape(key)}`;
    const hasMembers = isObject(value) && Object.keys(value).length > 0;
    return hasMembers ? leavesOf(value, pointer) : [pointer];
  });
}

const escape = (key: string) => key.replaceAll("~", "~0").replaceAll("/", "~1");

const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
