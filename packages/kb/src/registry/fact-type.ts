import type {
  EntityType,
  FactPayloads,
  FactType,
  SourceType,
  VisibilityLevel,
} from "@west-wiki/contract";

type Effect<T extends FactType> = FactPayloads[T]["effect"];

interface DefinitionBase<T extends FactType> {
  factType: T;
  /** The current version, and the only one a write may use. */
  version: number;
  subject: EntityType | "any";
  /** Return the payload, or throw an InvalidFactError saying what is wrong with it. */
  parseEffect(input: unknown): Effect<T>;
  /** A pinned effect is stored as PUBLIC and cannot be restricted. */
  effectVisibility: { pinned: true } | { pinned: false; default: VisibilityLevel };
  defaultDetailVisibility: VisibilityLevel;
  /** How entries of this type combine into the current value. */
  fold: "replace" | "mergePatch" | "append";
  /** The entity must always have a value of this type once it has had one. */
  required: boolean;
  /** Effect fields holding another entity's id, and the type each must be. */
  references: Partial<Record<keyof Effect<T>, EntityType>>;
  assertedBy: readonly SourceType[];
  /** Payload conversions, keyed by the version converted from. */
  upgrades: Record<number, (effect: unknown) => unknown>;
}

/** Everything the append and projection paths need to know about one fact type. */
export type FactTypeDefinition<T extends FactType> = DefinitionBase<T> &
  (FactPayloads[T] extends { detail: infer Detail }
    ? { parseDetail(input: unknown): Detail }
    : { parseDetail?: never });

export type AnyFactTypeDefinition = { [T in FactType]: FactTypeDefinition<T> }[FactType];
