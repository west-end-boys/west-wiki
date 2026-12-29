/** The fact types themselves. doc/kb/SPECS.md, Fact types, states the rules. */
import {
  ASSERTABLE_LIFECYCLE_STATUSES,
  type FactType,
  type LocationKind,
  SETTLEMENT_SCALES,
  VISIBILITY_LEVELS,
} from "@west-wiki/contract";

import type { FactTypeDefinition } from "./fact-type.js";
import { parseWholeNumber, parseFields, parseOneOf, parsePatch, parseText } from "./parse.js";

const FIRST_VERSION = { version: 1, upgrades: {} } as const;
const PINNED = { pinned: true } as const;
const LOCATION_KINDS = ["settlement", "point-of-interest"] as const;

const parseName = (input: unknown): { name: string } => {
  const { name } = parseFields(input, "effect", ["name"]);
  return { name: parseText(name, "name") };
};

/** What every fact about a location or region has in common. */
const PLACE_FACT = {
  ...FIRST_VERSION,
  effectVisibility: PINNED,
  defaultDetailVisibility: "PUBLIC",
  fold: "replace",
  required: true,
  assertedBy: ["IMPORT", "GM_ACTION"],
} as const;

export const DEFINITIONS: { readonly [T in FactType]: FactTypeDefinition<T> } = {
  "entity.discoverability": {
    ...FIRST_VERSION,
    factType: "entity.discoverability",
    subject: "any",
    parseEffect(input) {
      const { level } = parseFields(input, "effect", ["level"]);
      return { level: parseOneOf(level, "level", VISIBILITY_LEVELS) };
    },
    effectVisibility: { pinned: false, default: "CAMPAIGN" },
    defaultDetailVisibility: "GM_ONLY",
    fold: "replace",
    required: false,
    references: {},
    assertedBy: ["APP_WORKFLOW", "GM_ACTION"],
  },
  "character.name": {
    ...FIRST_VERSION,
    factType: "character.name",
    subject: "character",
    parseEffect: parseName,
    effectVisibility: PINNED,
    defaultDetailVisibility: "PUBLIC",
    fold: "replace",
    required: true,
    references: {},
    assertedBy: ["APP_WORKFLOW", "GM_ACTION", "PLAYER_SUBMISSION"],
  },
  "character.gameData": {
    ...FIRST_VERSION,
    factType: "character.gameData",
    subject: "character",
    parseEffect(input) {
      const { patch } = parseFields(input, "effect", ["patch"]);
      return { patch: parsePatch(patch, "patch") };
    },
    effectVisibility: { pinned: false, default: "OWNER" },
    defaultDetailVisibility: "OWNER",
    fold: "mergePatch",
    required: false,
    references: {},
    assertedBy: ["APP_WORKFLOW", "GM_ACTION", "PLAYER_SUBMISSION"],
  },
  "character.lifecycle": {
    ...FIRST_VERSION,
    factType: "character.lifecycle",
    subject: "character",
    parseEffect(input) {
      const { status } = parseFields(input, "effect", ["status"]);
      return { status: parseOneOf(status, "status", ASSERTABLE_LIFECYCLE_STATUSES) };
    },
    parseDetail(input) {
      const { reason, narrative } = parseFields(input, "detail", ["reason", "narrative"]);
      return {
        ...(reason !== undefined && { reason: parseText(reason, "reason") }),
        ...(narrative !== undefined && { narrative: parseText(narrative, "narrative") }),
      };
    },
    effectVisibility: PINNED,
    defaultDetailVisibility: "GM_ONLY",
    fold: "replace",
    required: false,
    references: {},
    assertedBy: ["APP_WORKFLOW", "GM_ACTION"],
  },
  "character.location": {
    ...FIRST_VERSION,
    factType: "character.location",
    subject: "character",
    parseEffect(input) {
      const { locationId } = parseFields(input, "effect", ["locationId"]);
      return { locationId: parseText(locationId, "locationId") };
    },
    effectVisibility: { pinned: false, default: "PUBLIC" },
    defaultDetailVisibility: "PUBLIC",
    fold: "replace",
    required: false,
    references: { locationId: "location" },
    assertedBy: ["APP_WORKFLOW", "GM_ACTION"],
  },
  "character.note": {
    ...FIRST_VERSION,
    factType: "character.note",
    subject: "character",
    parseEffect(input) {
      const { text } = parseFields(input, "effect", ["text"]);
      return { text: parseText(text, "text") };
    },
    effectVisibility: { pinned: false, default: "GM_ONLY" },
    defaultDetailVisibility: "GM_ONLY",
    fold: "append",
    required: false,
    references: {},
    assertedBy: ["GM_ACTION"],
  },
  "location.name": {
    ...PLACE_FACT,
    factType: "location.name",
    subject: "location",
    parseEffect: parseName,
    references: {},
  },
  "location.kind": {
    ...PLACE_FACT,
    factType: "location.kind",
    subject: "location",
    parseEffect: parseLocationKind,
    references: {},
  },
  "location.position": {
    ...PLACE_FACT,
    factType: "location.position",
    subject: "location",
    parseEffect(input) {
      const { hex, regionId } = parseFields(input, "effect", ["hex", "regionId"]);
      const { column, row } = parseFields(hex, "hex", ["column", "row"]);
      return {
        hex: { column: parseWholeNumber(column, "column"), row: parseWholeNumber(row, "row") },
        regionId: parseText(regionId, "regionId"),
      };
    },
    references: { regionId: "region" },
  },
  "region.name": {
    ...PLACE_FACT,
    factType: "region.name",
    subject: "region",
    parseEffect: parseName,
    references: {},
  },
};

function parseLocationKind(input: unknown): LocationKind {
  const fields = parseFields(input, "effect", ["kind", "scale"]);
  const kind = parseOneOf(fields.kind, "kind", LOCATION_KINDS);
  if (kind === "settlement") {
    return { kind, scale: parseOneOf(fields.scale, "scale", SETTLEMENT_SCALES) };
  }
  // Only a settlement has a scale, so here the field is as unknown as any other.
  parseFields(input, kind, ["kind"]);
  return { kind };
}
