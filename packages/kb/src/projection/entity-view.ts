import type {
  EntityId,
  EntityType,
  FactPayloads,
  FactType,
  Projected,
  Provenance,
  ReadContext,
  UserId,
  VisibilityLevel,
} from "@west-wiki/contract";

import { type EventLog, factsInForce, type StoredEntry } from "../log/event-log.js";
import { definitionOf } from "../registry/registry.js";
import { canDiscover, canSee, discoverabilityOf, ownerOf } from "../visibility/visibility.js";

type Effect<T extends FactType> = FactPayloads[T]["effect"];

/** A fact in force, with the provenance its viewer may have. */
export interface ViewedFact<T extends FactType> {
  effect: Effect<T>;
  recordedAt: string;
  provenance: Provenance;
}

/**
 * One entity as one read context may see it. Entries the context may not see
 * are dropped here, before anything is computed from them, so no projection can
 * leak one.
 */
export class EntityView {
  /** The latest entry the context may see, whether or not it is still in force. */
  readonly version: number;

  private constructor(
    private readonly context: ReadContext,
    private readonly owner: UserId | undefined,
    private readonly currentDiscoverability: VisibilityLevel,
    /** Every entry the context may see, in recorded order, superseded ones included. */
    readonly visible: readonly StoredEntry[],
    readonly creation: StoredEntry,
  ) {
    this.version = visible.at(-1)?.position ?? creation.position;
  }

  /** View all of an entity's entries, or null if the context cannot discover it. */
  static of(entries: readonly StoredEntry[], context: ReadContext): EntityView | null {
    const creation = entries.find((entry) => entry.kind === "EntityCreated");
    if (creation === undefined) return null;
    const owner = ownerOf(entries);
    const discoverability = discoverabilityOf(entries);
    if (!canDiscover(context, discoverability, owner)) return null;
    const visible = entries.filter((entry) => canSee(context, entry.effectVisibility, owner));
    return new EntityView(context, owner, discoverability, visible, creation);
  }

  get id(): EntityId {
    return this.creation.entityId;
  }

  /** The entity's level, for those who may know it: its owner and GMs. */
  get discoverability(): VisibilityLevel | undefined {
    return canSee(this.context, "OWNER", this.owner) ? this.currentDiscoverability : undefined;
  }

  /** The facts of a type that make up its current value: one, unless they accumulate. */
  facts<T extends FactType>(factType: T): ViewedFact<T>[] {
    const current = factsInForce(this.visible).filter((fact) => fact.factType === factType);
    const inForce = definitionOf(factType).fold === "replace" ? current.slice(-1) : current;
    return inForce.map((entry) => ({
      effect: entry.effect as Effect<T>,
      recordedAt: entry.recordedAt,
      provenance: this.provenanceOf(entry),
    }));
  }

  /** The value of a fact type every such entity has. */
  required<T extends FactType, V>(factType: T, pick: (effect: Effect<T>) => V): Projected<V> {
    const [fact] = this.facts(factType);
    if (fact === undefined) throw new Error(`${this.id} has no ${factType}`);
    return { value: pick(fact.effect), provenance: fact.provenance };
  }

  /** Who recorded an entry and why, or as much as whoever may not see its detail is told. */
  provenanceOf(entry: StoredEntry): Provenance {
    const { entryId, recordedAt, veracity } = entry;
    if (!canSee(this.context, entry.detailVisibility, this.owner)) {
      return { redacted: true, entryId, recordedAt, veracity };
    }
    return {
      redacted: false,
      entryId,
      ...(entry.kind === "FactAsserted" && { factType: entry.factType }),
      author: entry.actor,
      llmInvolved: entry.llmInvolved,
      recordedAt,
      veracity,
      source: entry.source,
    };
  }
}

/** View one entity, or null if it is missing, of another type, or undiscoverable. */
export async function viewEntity(
  log: EventLog,
  context: ReadContext,
  type: EntityType,
  id: EntityId,
): Promise<EntityView | null> {
  const entries = await log.readEntity(id);
  return entries[0]?.entityType === type ? EntityView.of(entries, context) : null;
}

/**
 * View those of these entities that the context can discover, by id. Reads the
 * log at most once, however many there are.
 */
export async function viewEntities(
  log: EventLog,
  context: ReadContext,
  type: EntityType,
  ids: readonly EntityId[],
): Promise<ReadonlyMap<EntityId, EntityView>> {
  const wanted = new Set(ids);
  const [only] = wanted;
  if (only === undefined) return new Map();
  if (wanted.size === 1) {
    const view = await viewEntity(log, context, type, only);
    return new Map(view === null ? [] : [[only, view]]);
  }
  const views = await viewEntitiesOfType(log, context, type);
  return new Map(views.filter(({ id }) => wanted.has(id)).map((view) => [view.id, view]));
}

/** View every entity of a type the context can discover, oldest first. */
export async function viewEntitiesOfType(
  log: EventLog,
  context: ReadContext,
  type: EntityType,
): Promise<EntityView[]> {
  const byEntity = new Map<EntityId, StoredEntry[]>();
  for (const entry of await log.readEntitiesOfType(type)) {
    const entries = byEntity.get(entry.entityId);
    if (entries === undefined) byEntity.set(entry.entityId, [entry]);
    else entries.push(entry);
  }
  return [...byEntity.values()]
    .map((entries) => EntityView.of(entries, context))
    .filter((view) => view !== null);
}
