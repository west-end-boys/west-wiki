/**
 * The registry is described in two documents, for two audiences. These tests
 * fail if either stops matching the code.
 */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import type { SourceType } from "@west-wiki/contract";

import type { AnyFactTypeDefinition } from "./fact-type.js";
import { FACT_TYPES } from "./registry.js";

const SOURCES: Record<string, SourceType> = {
  "application workflows": "APP_WORKFLOW",
  workflow: "APP_WORKFLOW",
  GMs: "GM_ACTION",
  GM: "GM_ACTION",
  owner: "PLAYER_SUBMISSION",
  player: "PLAYER_SUBMISSION",
  imports: "IMPORT",
  import: "IMPORT",
};

/** The rows of the document's fact-type table: cells without their backticks. */
function tableRows(document: string): string[][] {
  const text = readFileSync(new URL(`../../../../doc/${document}`, import.meta.url), "utf8");
  return text
    .split("\n")
    .filter((line) => /^\| `(entity|character|location|region)\.\w+` \|/.test(line))
    .map((line) =>
      line
        .slice(1, -1)
        .split("|")
        .map((cell) => cell.replaceAll("`", "").trim()),
    );
}

const sources = (cell = "") => cell.split(", ").map((name) => SOURCES[name] ?? name).sort();
const effectVisibility = ({ effectVisibility: visibility }: AnyFactTypeDefinition) =>
  visibility.pinned ? "pinned" : visibility.default;

describe("the documented fact types", () => {
  it("match the registry in doc/contract/KB-API.md", () => {
    const documented = tableRows("contract/KB-API.md").map(
      ([factType, subject, , detail, visibility, assertedBy]) => ({
        factType,
        subject,
        takesDetail: detail !== "--",
        visibility,
        assertedBy: sources(assertedBy),
      }),
    );

    expect(documented).toHaveLength(10);
    expect(documented).toEqual(
      FACT_TYPES.map((definition) => ({
        factType: definition.factType,
        subject: definition.subject,
        takesDetail: definition.parseDetail !== undefined,
        visibility: `${effectVisibility(definition)} / ${definition.defaultDetailVisibility}`,
        assertedBy: [...definition.assertedBy].sort(),
      })),
    );
  });

  it("match the registry in doc/kb/SPECS.md", () => {
    const documented = tableRows("kb/SPECS.md").map(
      ([factType, , detail, effect, detailDefault, fold, required, assertedBy]) => ({
        factType,
        takesDetail: detail !== "--",
        effect,
        detailDefault,
        fold,
        required,
        assertedBy: sources(assertedBy),
      }),
    );

    expect(documented).toHaveLength(10);
    expect(documented).toEqual(
      FACT_TYPES.map((definition) => ({
        factType: definition.factType,
        takesDetail: definition.parseDetail !== undefined,
        effect: effectVisibility(definition),
        detailDefault: definition.defaultDetailVisibility,
        fold: definition.fold,
        required: definition.required ? "yes" : "no",
        assertedBy: [...definition.assertedBy].sort(),
      })),
    );
  });

  it("name the entity type each reference must be", () => {
    const references = FACT_TYPES.filter(
      (definition) => Object.keys(definition.references).length > 0,
    ).map((definition) => [definition.factType, definition.references]);

    expect(references).toEqual([
      ["character.location", { locationId: "location" }],
      ["location.position", { regionId: "region" }],
    ]);
  });
});
