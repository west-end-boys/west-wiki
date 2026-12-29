import type { FactType } from "@west-wiki/contract";

import type { AnyFactTypeDefinition } from "./fact-type.js";
import { DEFINITIONS } from "./fact-types.js";
import { InvalidFactError } from "./invalid-fact-error.js";

/** Every fact type the KB knows. */
export const FACT_TYPES: readonly AnyFactTypeDefinition[] = Object.values(DEFINITIONS);

const BY_NAME: ReadonlyMap<string, AnyFactTypeDefinition> = new Map(
  FACT_TYPES.map((definition) => [definition.factType, definition]),
);

/**
 * The definition a write at this version is checked against. Throws an
 * InvalidFactError if there is no such fact type, or this is not its current
 * version.
 */
export function findFactType(factType: string, version: number): AnyFactTypeDefinition {
  const definition = BY_NAME.get(factType);
  if (definition === undefined) throw new InvalidFactError(`There is no fact type ${factType}`);
  if (definition.version !== version) {
    throw new InvalidFactError(
      `${factType} cannot be written at version ${version}; its version is ${definition.version}`,
    );
  }
  return definition;
}

/** The definition behind a fact already recorded, whose type is therefore known. */
export function definitionOf(factType: FactType): AnyFactTypeDefinition {
  return DEFINITIONS[factType];
}
