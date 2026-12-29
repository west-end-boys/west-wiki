import type {
  EntityId,
  EntityType,
  EntryId,
  HistoryEntry,
  ReadContext,
} from "@west-wiki/contract";

import type { EventLog, StoredEntry } from "../log/event-log.js";
import { definitionOf } from "../registry/registry.js";
import { EntityView, viewEntities } from "./entity-view.js";

const UNDISCLOSED = { disclosed: false } as const;

interface EntityReference {
  field: string;
  type: EntityType;
  id: EntityId;
}

/**
 * An entity's entries as the context may see them, oldest first. Null if there
 * is no such entity, or the context cannot discover it.
 */
export async function readHistory(
  log: EventLog,
  context: ReadContext,
  id: EntityId,
): Promise<HistoryEntry[] | null> {
  const view = EntityView.of(await log.readEntity(id), context);
  if (view === null) return null;
  const disclosed = await findDisclosed(log, context, view.visible.flatMap(referencesIn));
  const seen = new Set(view.visible.map(({ entryId }) => entryId));
  return view.visible.map((entry) => {
    const provenance = view.provenanceOf(entry);
    return {
      kind: entry.kind,
      ...(entry.kind === "FactAsserted" && { factType: entry.factType }),
      effect: presentEffect(entry, view, seen, disclosed),
      ...(!provenance.redacted && entry.detail !== undefined && { detail: entry.detail }),
      superseded: entry.supersededBy !== null,
      provenance,
    };
  });
}

/** The entry's effect, without anything in it that is hidden though the entry is not. */
function presentEffect(
  entry: StoredEntry,
  view: EntityView,
  seen: ReadonlySet<EntryId>,
  disclosed: ReadonlySet<EntityId>,
): Record<string, unknown> {
  switch (entry.kind) {
    case "EntityCreated": {
      const { discoverability, ...effect } = entry.effect;
      return view.discoverability === undefined ? effect : { ...effect, discoverability };
    }
    case "FactRetracted":
      return { supersedes: entry.effect.supersedes.filter((id) => seen.has(id)) };
    case "FactAsserted": {
      const withheld = referencesIn(entry).filter(({ id }) => !disclosed.has(id));
      return {
        ...entry.effect,
        ...Object.fromEntries(withheld.map(({ field }) => [field, UNDISCLOSED])),
      };
    }
  }
}

function referencesIn(entry: StoredEntry): EntityReference[] {
  if (entry.kind !== "FactAsserted") return [];
  return Object.entries(definitionOf(entry.factType).references).map(([field, type]) => ({
    field,
    type,
    id: entry.effect[field] as EntityId,
  }));
}

/** Which of the entities referred to the context can discover, in one read for each type. */
async function findDisclosed(
  log: EventLog,
  context: ReadContext,
  references: readonly EntityReference[],
): Promise<ReadonlySet<EntityId>> {
  const disclosed = new Set<EntityId>();
  for (const type of new Set(references.map((reference) => reference.type))) {
    const ids = references.filter((reference) => reference.type === type).map(({ id }) => id);
    for (const id of (await viewEntities(log, context, type, ids)).keys()) disclosed.add(id);
  }
  return disclosed;
}
