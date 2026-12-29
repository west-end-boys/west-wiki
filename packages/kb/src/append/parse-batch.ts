/** The shape of a batch: everything that can be checked without reading the log. */
import {
  type Actor,
  ENTITY_TYPES,
  type EntityId,
  type EntityType,
  type EntryId,
  type Source,
  type SourceType,
  type Subject,
  TIERS,
  VERACITIES,
  VISIBILITY_LEVELS,
  type VisibilityLevel,
} from "@west-wiki/contract";

import type { AnyFactTypeDefinition } from "../registry/fact-type.js";
import { InvalidFactError } from "../registry/invalid-fact-error.js";
import {
  type Fields,
  parseFields,
  parseObject,
  parseOneOf,
  parseText,
  parseWholeNumber,
} from "../registry/parse.js";
import { findFactType } from "../registry/registry.js";
import { rejectingInvalid } from "./batch-rejected-error.js";

export interface ParsedCreation {
  kind: "EntityCreated";
  localRef?: string;
  entityType: EntityType;
  /** Given for an imported place; the KB assigns a character's. */
  entityId?: EntityId;
  effect: Fields;
}

export interface ParsedFact {
  kind: "FactAsserted";
  subject: Subject;
  definition: AnyFactTypeDefinition;
  effect: Fields;
  detail?: Fields;
  effectVisibility: VisibilityLevel;
  detailVisibility: VisibilityLevel;
  llmInvolved: boolean;
}

export interface ParsedRetraction {
  kind: "FactRetracted";
  subject: Subject;
  /** At least one. */
  supersedes: EntryId[];
}

export type ParsedEntry = ParsedCreation | ParsedFact | ParsedRetraction;

export interface ParsedBatch {
  actor: Actor;
  source: Source;
  expectedVersions: Record<EntityId, number>;
  entries: ParsedEntry[];
}

const ENTRY_KINDS = ["EntityCreated", "FactAsserted", "FactRetracted"] as const;

const TAKES_REF: Record<SourceType, boolean> = {
  APP_WORKFLOW: true,
  EXPEDITION_REPORT: true,
  IMPORT: true,
  GM_ACTION: false,
  PLAYER_SUBMISSION: false,
};
const SOURCE_TYPES = Object.keys(TAKES_REF) as SourceType[];

export function parseBatch(request: Fields): ParsedBatch {
  const envelope = rejectingInvalid(() => parseEnvelope(request));
  return {
    ...envelope,
    entries: envelope.entries.map((entry, index) =>
      rejectingInvalid(() => parseEntry(entry), index),
    ),
  };
}

function parseEnvelope(request: Fields) {
  const { actor, source, expectedVersions, entries } = parseFields(request, "batch", [
    "idempotencyKey",
    "actor",
    "source",
    "expectedVersions",
    "entries",
  ]);
  const envelope = {
    actor: parseActor(actor),
    source: parseSource(source),
    expectedVersions: parseExpectedVersions(expectedVersions),
  };
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new InvalidFactError("entries must be a list with at least one entry");
  }
  return { ...envelope, entries: entries as unknown[] };
}

function parseActor(input: unknown): Actor {
  const { userId, tier } = parseFields(input, "actor", ["userId", "tier"]);
  return { userId: parseText(userId, "actor userId"), tier: parseOneOf(tier, "actor tier", TIERS) };
}

function parseSource(input: unknown): Source {
  const fields = parseFields(input, "source", ["type", "ref"]);
  const type = parseOneOf(fields.type, "source type", SOURCE_TYPES);
  if (TAKES_REF[type]) return { type, ref: parseText(fields.ref, "source ref") } as Source;
  if (fields.ref !== undefined) throw new InvalidFactError(`source ${type} takes no ref`);
  return { type } as Source;
}

function parseExpectedVersions(input: unknown): Record<EntityId, number> {
  if (input === undefined) return {};
  return Object.fromEntries(
    Object.entries(parseObject(input, "expectedVersions")).map(([id, version]) => [
      id,
      parseWholeNumber(version, `expectedVersions ${id}`),
    ]),
  );
}

function parseEntry(input: unknown): ParsedEntry {
  const kind = parseOneOf(parseObject(input, "entry").kind, "entry kind", ENTRY_KINDS);
  if (kind === "EntityCreated") return parseCreation(input);
  if (kind === "FactAsserted") return parseFact(input);
  return parseRetraction(input);
}

function parseRetraction(input: unknown): ParsedRetraction {
  const { subject, supersedes } = parseFields(input, "retraction", [
    "kind",
    "subject",
    "supersedes",
  ]);
  if (!Array.isArray(supersedes) || supersedes.length === 0) {
    throw new InvalidFactError("supersedes must be a list with at least one entry id");
  }
  return {
    kind: "FactRetracted",
    subject: parseSubject(subject),
    supersedes: supersedes.map((id: unknown) => parseText(id, "supersedes")),
  };
}

const CREATION_FIELDS = ["kind", "localRef", "entityType", "discoverability"];
const CHARACTER_FIELDS = ["ownerUserId", "campaignId", "gameSystem"];

function parseCreation(input: unknown): ParsedCreation {
  const entityType = parseOneOf(
    parseObject(input, "entry").entityType,
    "entityType",
    ENTITY_TYPES,
  );
  const own = entityType === "character" ? CHARACTER_FIELDS : ["entityId"];
  const fields = parseFields(input, `${entityType} creation`, [...CREATION_FIELDS, ...own]);
  const ownValues = Object.fromEntries(own.map((name) => [name, parseText(fields[name], name)]));
  const { entityId, ...ownEffect } = ownValues;
  return {
    kind: "EntityCreated",
    entityType,
    ...(fields.localRef !== undefined && { localRef: parseText(fields.localRef, "localRef") }),
    ...(entityId !== undefined && { entityId }),
    effect: {
      entityType,
      ...ownEffect,
      discoverability: parseVisibility(fields.discoverability, "discoverability"),
    },
  };
}

function parseFact(input: unknown): ParsedFact {
  const fields = parseFields(input, "fact", [
    "kind",
    "subject",
    "factType",
    "factTypeVersion",
    "effect",
    "detail",
    "effectVisibility",
    "detailVisibility",
    "veracity",
    "llmInvolved",
    "effectiveFrom",
  ]);
  refuseUnsupported(fields);
  const definition = findFactType(
    parseText(fields.factType, "factType"),
    parseWholeNumber(fields.factTypeVersion, "factTypeVersion"),
  );
  return {
    kind: "FactAsserted",
    subject: parseSubject(fields.subject),
    definition,
    effect: definition.parseEffect(fields.effect),
    ...(fields.detail !== undefined && { detail: parseDetail(definition, fields.detail) }),
    ...parseVisibilities(definition, fields),
    llmInvolved: parseFlag(fields.llmInvolved, "llmInvolved"),
  };
}

/** Recording these without acting on them would misreport what the sender meant. */
function refuseUnsupported({ veracity, effectiveFrom }: Fields): void {
  if (veracity !== undefined && parseOneOf(veracity, "veracity", VERACITIES) === "RUMOR") {
    throw new InvalidFactError("veracity RUMOR is not supported yet");
  }
  if (effectiveFrom !== undefined) {
    throw new InvalidFactError("effectiveFrom is not supported yet (#160)");
  }
}

function parseSubject(input: unknown): Subject {
  const { id, localRef } = parseFields(input, "subject", ["id", "localRef"]);
  if ((id === undefined) === (localRef === undefined)) {
    throw new InvalidFactError("subject must have either an id or a localRef");
  }
  if (id !== undefined) return { id: parseText(id, "subject id") };
  return { localRef: parseText(localRef, "subject localRef") };
}

function parseDetail(definition: AnyFactTypeDefinition, detail: unknown): Fields {
  if (definition.parseDetail === undefined) {
    throw new InvalidFactError(`${definition.factType} takes no detail`);
  }
  return definition.parseDetail(detail);
}

/** What was given, or the fact type's defaults, with detail defaulting no wider than effect. */
function parseVisibilities(definition: AnyFactTypeDefinition, fields: Fields) {
  const bounds = definition.effectVisibility;
  const defaultEffectVisibility = bounds.pinned ? "PUBLIC" : bounds.default;
  const effectVisibility =
    fields.effectVisibility === undefined
      ? defaultEffectVisibility
      : parseVisibility(fields.effectVisibility, "effectVisibility");
  const detailVisibility =
    fields.detailVisibility === undefined
      ? narrower(definition.defaultDetailVisibility, effectVisibility)
      : parseVisibility(fields.detailVisibility, "detailVisibility");
  return { effectVisibility, detailVisibility };
}

const parseVisibility = (input: unknown, what: string): VisibilityLevel =>
  parseOneOf(input, what, VISIBILITY_LEVELS);

const narrower = (a: VisibilityLevel, b: VisibilityLevel): VisibilityLevel =>
  VISIBILITY_LEVELS.indexOf(a) > VISIBILITY_LEVELS.indexOf(b) ? a : b;

function parseFlag(input: unknown, what: string): boolean {
  if (input === undefined) return false;
  if (typeof input !== "boolean") throw new InvalidFactError(`${what} must be true or false`);
  return input;
}
