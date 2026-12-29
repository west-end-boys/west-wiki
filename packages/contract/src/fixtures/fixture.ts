import type { AppendBatchRequest, AppendBatchResult, RejectionReason } from "../batch.js";
import type { ReadContext } from "../context.js";
import type {
  CharacterProjection,
  HistoryEntry,
  LocationProjection,
  RegionProjection,
} from "../projection.js";
import type { EntityId, UserId } from "../vocabulary.js";

/**
 * A fixture is a story told to an empty KB: batches to append and reads to
 * make, with what each must produce. Both sides of the boundary run the same
 * ones.
 *
 * Ids and positions are only known once the KB assigns them, so a fixture
 * names them with placeholders, strings of the form `$name`:
 *
 * - `$tordek`          the id given to the entity created as `localRef: "tordek"`
 * - `$rename.0`        the id of the first entry in the step named `rename`
 * - `$rename.version`  the version of the one entity that step touched or read
 *
 * `bindAppend` and `bindRead` give the values a step makes available, and
 * `resolvePlaceholders` substitutes them.
 */
export type Placeholder = `$${string}`;
export type Bindings = Record<string, string | number>;

export type FixtureBatch = Omit<AppendBatchRequest, "expectedVersions"> & {
  expectedVersions?: Record<Placeholder, Placeholder>;
};

export interface AppendStep {
  step: string;
  append: FixtureBatch;
  expect:
    | { outcome: "recorded" }
    /** The same result as the named earlier step, with nothing new recorded. */
    | { outcome: "repeated"; of: string }
    | { outcome: "rejected"; reason: RejectionReason };
}

/** Matches when every member given is present and equal. Arrays match whole. */
export type Partially<T> = T extends readonly (infer Item)[]
  ? Partially<Item>[]
  : T extends object
    ? { [K in keyof T]?: Partially<T[K]> }
    : T;

interface ReadStepOf<Request, Projection> {
  step: string;
  as: ReadContext;
  read: Request;
  expect:
    | { outcome: "not-found" }
    | {
        outcome: "found";
        matches: Partially<Projection>;
        /** Text that must appear nowhere in the response. */
        neverContains?: string[];
        sameVersionAs?: string;
        differentVersionFrom?: string;
      };
}

export type ReadStep =
  | ReadStepOf<{ character: EntityId }, CharacterProjection>
  | ReadStepOf<{ charactersOwnedBy: UserId }, CharacterProjection[]>
  | ReadStepOf<{ location: EntityId }, LocationProjection>
  | ReadStepOf<{ all: "locations" }, LocationProjection[]>
  | ReadStepOf<{ all: "regions" }, RegionProjection[]>
  | ReadStepOf<{ historyOf: EntityId }, HistoryEntry[]>;

export interface Fixture {
  name: string;
  steps: (AppendStep | ReadStep)[];
}

/** What an accepted append makes available to later steps. */
export function bindAppend(step: string, result: AppendBatchResult): Bindings {
  const bindings: Bindings = { ...result.created };
  result.entries.forEach((entry, index) => {
    bindings[`${step}.${index}`] = entry.entryId;
  });
  const [version, ...others] = Object.values(result.versions);
  if (version !== undefined && others.length === 0) bindings[`${step}.version`] = version;
  return bindings;
}

/** What reading a single projection makes available to later steps. */
export function bindRead(step: string, projection: { version: number }): Bindings {
  return { [`${step}.version`]: projection.version };
}

/** Copy `value` with every placeholder, in keys and values, replaced by what it is bound to. */
export function resolvePlaceholders<T>(value: T, bindings: Bindings): T {
  return resolve(value, bindings) as T;
}

function resolve(value: unknown, bindings: Bindings): unknown {
  if (typeof value === "string") return lookUp(value, bindings);
  if (Array.isArray(value)) return value.map((item) => resolve(item, bindings));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, member]) => [lookUp(key, bindings), resolve(member, bindings)]),
  );
}

function lookUp(text: string, bindings: Bindings): string | number {
  if (!text.startsWith("$")) return text;
  const bound = bindings[text.slice(1)];
  if (bound === undefined) throw new Error(`Nothing has bound the fixture placeholder ${text}`);
  return bound;
}
