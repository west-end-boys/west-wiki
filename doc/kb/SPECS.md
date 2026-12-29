# Knowledge Base Specifications

Status: Draft
Last updated: December 28, 2026

## Purpose

The KB's schemas and rules, precise enough to implement directly. The reasoning is in
[`ARCHITECTURE.md`](ARCHITECTURE.md). The operations and their meaning are in
[`KB-API.md`](../contract/KB-API.md), which wins where the two disagree.

Types shown here that cross the boundary belong in `packages/contract`. Once that package exists it
is authoritative for them, and they should be removed from this document.

## Vocabulary

```ts
type VisibilityLevel = 'PUBLIC' | 'CAMPAIGN' | 'OWNER' | 'GM_ONLY'; // widest to narrowest
type Tier = 'PLAYER' | 'GM' | 'ADMINISTRATOR';
type EntityType = 'character' | 'location' | 'region';
type SourceType =
  'APP_WORKFLOW' | 'GM_ACTION' | 'PLAYER_SUBMISSION' | 'EXPEDITION_REPORT' | 'IMPORT';

type ReadContext =
  | { kind: 'system' }
  | { kind: 'viewer'; tier: 'ANONYMOUS' }
  | { kind: 'viewer'; tier: Tier; userId: string };
```

## Visibility

### Who sees an entry

An entry's effect and detail are each checked against this table.

| Level | Anonymous | Member | Owner of the subject | GM, Administrator | System |
|---|---|---|---|---|---|
| `PUBLIC` | yes | yes | yes | yes | yes |
| `CAMPAIGN` | no | yes | yes | yes | yes |
| `OWNER` | no | no | yes | yes | yes |
| `GM_ONLY` | no | no | no | yes | yes |

### Who discovers an entity

The same table, except that **`OWNER` does not include GMs or Administrators** who are not the owner.

On an entity with no owner, `OWNER` is read as `GM_ONLY` in both tables.

An entity's current discoverability is the level in its latest non-superseded
`entity.discoverability` entry, or else the level it was created with. It is decided from the full
record, never from a viewer's filtered part of it.

A viewer sees an entry only if they discover its subject **and** see its effect.

### Bounds on a write

A write is rejected with `INVALID_ENTRY` if:

- its detail visibility is wider than its effect visibility;
- its fact type is pinned and it supplies an effect visibility other than `PUBLIC`;
- its fact type folds by `replace` or `mergePatch`, and its effect visibility is narrower than that
  of any non-superseded entry of the same fact type about the same subject.

A pinned effect is stored as `PUBLIC`. The entity's discoverability still limits who sees it.

## Storage port

```ts
interface EventLog {
  /** Run work in one transaction. Rolls back if it rejects. Transactions never interleave. */
  transact<T>(work: (tx: LogTransaction) => Promise<T>): Promise<T>;
  /** Entries about one entity, in position order. */
  readEntity(entityId: string): Promise<StoredEntry[]>;
  /** Entries about every entity of a type, in position order. */
  readEntitiesOfType(entityType: EntityType): Promise<StoredEntry[]>;
  close(): Promise<void>;
}

interface LogTransaction {
  findBatch(idempotencyKey: string): Promise<StoredBatch | null>;
  readEntity(entityId: string): Promise<StoredEntry[]>;
  readEntry(entryId: string): Promise<StoredEntry | null>;
  /** Assigns positions, in the order given. */
  append(batch: NewBatch, entries: NewEntry[]): Promise<StoredEntry[]>;
  /** Attach the result a repeat of this batch will be given. Once per batch. */
  saveResult(idempotencyKey: string, result: AppendResult): Promise<void>;
}
```

`StoredEntry` includes its batch's actor, source and recorded time, its position, and the id of the
entry that superseded it, if any.

An adapter must guarantee, and the contract suite must check, that:

- positions strictly increase in commit order, and gaps are allowed;
- a transaction that fails leaves no trace;
- a batch is never visible in part;
- an idempotency key is stored at most once;
- an entity is created at most once, and an entry superseded at most once;
- a stored entry cannot be changed or deleted;
- a recorded time is never earlier than the previous batch's;
- everything survives closing and reopening.

## Database schema

SQLite, migration 1:

```sql
CREATE TABLE batches (
  batch_id         INTEGER PRIMARY KEY AUTOINCREMENT,
  idempotency_key  TEXT NOT NULL UNIQUE,
  request_hash     TEXT NOT NULL,
  actor_user_id    TEXT NOT NULL,
  actor_tier       TEXT NOT NULL,
  source_type      TEXT NOT NULL,
  source_ref       TEXT,               -- workflow name, report id, or import name
  recorded_at      TEXT NOT NULL       -- ISO 8601, UTC, milliseconds
);

CREATE TABLE batch_results (
  batch_id  INTEGER PRIMARY KEY REFERENCES batches (batch_id),
  result    TEXT NOT NULL              -- JSON; returned when the batch is repeated
);

CREATE TABLE entries (
  position           INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id           TEXT NOT NULL UNIQUE,
  batch_id           INTEGER NOT NULL REFERENCES batches (batch_id),
  kind               TEXT NOT NULL CHECK (kind IN ('EntityCreated', 'FactAsserted', 'FactRetracted')),
  entity_id          TEXT NOT NULL,
  entity_type        TEXT NOT NULL,    -- repeated on every entry, so one index serves a listing
  fact_type          TEXT,             -- FactAsserted only
  fact_type_version  INTEGER,          -- FactAsserted only
  effect             TEXT NOT NULL,    -- JSON
  detail             TEXT,             -- JSON
  effect_visibility  TEXT NOT NULL,
  detail_visibility  TEXT NOT NULL,
  veracity           TEXT NOT NULL,
  llm_involved       INTEGER NOT NULL DEFAULT 0,
  effective_from     TEXT,             -- campaign date; always NULL until ADR 007 is implemented
  CHECK ((kind = 'FactAsserted') = (fact_type IS NOT NULL)),
  CHECK ((kind = 'FactAsserted') = (fact_type_version IS NOT NULL))
);

CREATE INDEX entries_by_entity ON entries (entity_id, position);
CREATE INDEX entries_by_type ON entries (entity_type, position);
CREATE UNIQUE INDEX one_creation_per_entity ON entries (entity_id) WHERE kind = 'EntityCreated';

CREATE TABLE supersessions (
  superseded_position  INTEGER PRIMARY KEY REFERENCES entries (position),
  retraction_position  INTEGER NOT NULL REFERENCES entries (position)
);
```

Each of the four tables also has a `BEFORE UPDATE` and a `BEFORE DELETE` trigger that raises
`ABORT`. Write transactions open with `BEGIN IMMEDIATE`. Migrations follow the application's pattern
(`packages/app-be/src/store/sqlite-database.ts`): ordered, one transaction each, tracked in
`user_version`, never edited once shipped.

## Registry format

```ts
interface FactTypeDefinition<Effect, Detail> {
  factType: string;                          // 'character.name'
  version: number;                           // the current version
  subject: EntityType | 'any';
  /** Return the payload, or throw saying what is wrong with it. */
  parseEffect(input: unknown): Effect;
  parseDetail?(input: unknown): Detail;      // absent: the type takes no detail
  effectVisibility: { pinned: true } | { pinned: false; default: VisibilityLevel };
  defaultDetailVisibility: VisibilityLevel;
  fold: 'replace' | 'mergePatch' | 'append';
  /** The entity must always have a value of this type once it has had one. */
  required: boolean;
  /** Effect fields holding another entity's id, and the type each must be. */
  references: Partial<Record<keyof Effect, EntityType>>;
  assertedBy: readonly SourceType[];
  /** Payload conversions, keyed by the version converted from. Empty at version 1. */
  upgrades: Record<number, (effect: unknown) => unknown>;
}
```

Parsers refuse unknown fields. When a write omits its detail visibility and the default is wider than
its effect visibility, the effect visibility is used.

## Fact types

All are at version 1, and all default to `CANON`. K1 rejects `RUMOR`.

| Fact type | Effect | Detail | Effect visibility | Detail default | Fold | Required | Asserted by |
|---|---|---|---|---|---|---|---|
| `entity.discoverability` | `{ level }` | -- | `CAMPAIGN` | `GM_ONLY` | replace | no | workflow, GM |
| `character.name` | `{ name }` | -- | pinned | `PUBLIC` | replace | yes | workflow, GM, player |
| `character.gameData` | `{ patch }` | -- | `OWNER` | `OWNER` | mergePatch | no | workflow, GM, player |
| `character.lifecycle` | `{ status }` | `{ reason?, narrative? }` | pinned | `GM_ONLY` | replace | no | workflow, GM |
| `character.location` | `{ locationId }` | -- | `PUBLIC` | `PUBLIC` | replace | no | workflow, GM |
| `character.note` | `{ text }` | -- | `GM_ONLY` | `GM_ONLY` | append | no | GM |
| `location.name` | `{ name }` | -- | pinned | `PUBLIC` | replace | yes | import, GM |
| `location.kind` | `{ kind, scale? }` | -- | pinned | `PUBLIC` | replace | yes | import, GM |
| `location.position` | `{ hex, regionId }` | -- | pinned | `PUBLIC` | replace | yes | import, GM |
| `region.name` | `{ name }` | -- | pinned | `PUBLIC` | replace | yes | import, GM |

Payload rules:

- **`name`, `text`, `reason`, `narrative`** -- strings, not blank.
- **`level`** -- a `VisibilityLevel`.
- **`status`** -- `ACTIVE`, `MISSING`, `RETIRED`, `DEAD` or `ARCHIVED`. `DRAFT` is not assertable: it
  is what a character is before any lifecycle fact.
- **`patch`** -- a JSON object, applied as a JSON Merge Patch (RFC 7386). A key named `__proto__` at
  any depth is refused.
- **`kind`** -- `settlement`, with a required `scale` of `city-state`, `city`, `town` or `village`; or
  `point-of-interest`, with no `scale`.
- **`hex`** -- `{ column, row }`, whole numbers of 0 or more, from `0,0` at the top left.
- **`locationId`, `regionId`** -- an existing entity of that type, or one created earlier in the
  batch.

## Entity creation

`EntityCreated` stores this effect:

| Entity type | Effect |
|---|---|
| character | `{ entityType, ownerUserId, campaignId, gameSystem, discoverability }`, all required |
| location, region | `{ entityType, discoverability }` |

- Its effect visibility is `PUBLIC`, limited by discoverability like any entry. Its detail
  visibility, which covers who created it, is `OWNER`.
- A character is created by `APP_WORKFLOW`; a location or region by `IMPORT`.
- The KB assigns `character-<uuid>`. An `IMPORT` supplies the id, and one already in use is refused.
- A batch must assert every required fact type of each entity it creates.

## Authority

The actor and source together decide who may write. Failure is `NOT_AUTHORIZED`.

| Source | Requires |
|---|---|
| `APP_WORKFLOW` | Nothing further. The application has validated the change; the actor is recorded as its author. |
| `GM_ACTION` | Actor tier `GM` or above. Any region, until `GMRegionAuthorization` exists. |
| `PLAYER_SUBMISSION` | The actor owns the subject. |
| `IMPORT` | Actor tier `ADMINISTRATOR`. |
| `EXPEDITION_REPORT` | Refused in K1. |

The source must also be among the fact type's `assertedBy`. A retraction needs the authority to
assert every entry it supersedes.

## Retraction

`FactRetracted` stores the effect `{ supersedes: entryId[] }`, with at least one id. It is rejected
with `INVALID_ENTRY` if any id:

- does not exist, is about another subject, or is an entry the actor may not see -- all three with
  the same message, so that a hidden entry is not revealed;
- is not a `FactAsserted`;
- is already superseded;
- is the last non-superseded entry of a required fact type.

**Visibility is derived.** The effect visibility is the widest of the superseded entries' effect
visibilities; the detail visibility is the narrowest of their detail visibilities, or the effect
visibility if that is narrower. A viewer sees only the superseded ids they may see.

## Appending

The order of checks is in `ARCHITECTURE.md`, The append path. Details:

- **Request hash** -- SHA-256 of the request as JSON with object keys sorted at every depth, leaving
  out the idempotency key.
- **Expected version** -- rejected if an entry about the entity that the actor may see has a position
  greater than the expected version.
- **Entry ids** -- `entry-<uuid>`.
- **`effectiveFrom`** -- rejected with `INVALID_ENTRY` until ADR 007 is implemented.
- **Result** -- each entry's id and position, each touched entity's version for the actor, and the
  ids given to batch-local references.

### Rejections

| Reason | HTTP status |
|---|---|
| `INVALID_ENTRY` | 422 |
| `NOT_AUTHORIZED` | 403 |
| `UNKNOWN_ENTITY` | 404 |
| `VERSION_CONFLICT` | 409 |
| `IDEMPOTENCY_MISMATCH` | 409 |

The body is `{ reason, message, entryIndex?, details? }`. `VERSION_CONFLICT` gives `entityId`,
`expectedVersion` and `actualVersion` in `details`, where the actual version is the actor's.

## Projected values

```ts
type Provenance =
  | {
      redacted: false;
      entryId: string;
      factType: string;
      author: { userId: string; tier: Tier };
      llmInvolved: boolean;
      recordedAt: string;
      veracity: 'CANON' | 'RUMOR';
      source: { type: SourceType; ref?: string };
    }
  | { redacted: true; entryId: string; recordedAt: string; veracity: 'CANON' | 'RUMOR' };

type Projected<T> = { value: T; provenance: Provenance };

/** A reference to another entity. Undisclosed when the viewer cannot discover it. */
type Reference<T> = { disclosed: true; entity: T } | { disclosed: false };
```

### Character

| Field | Type | From |
|---|---|---|
| `id`, `version` | string, number | the entity; its version for this context |
| `ownerUserId`, `campaignId`, `gameSystem` | string | `EntityCreated` |
| `createdAt` | string | recorded time of `EntityCreated` |
| `discoverability` | `VisibilityLevel` | GMs, the owner and the system context only |
| `name` | `Projected<string>` | `character.name` |
| `lifecycleStatus` | `Projected<status>` | `character.lifecycle`; `DRAFT` with the creation entry's provenance if none |
| `countsAgainstRosterLimit` | boolean | true for `ACTIVE` and `MISSING` |
| `retiredAt` | string, optional | recorded time of the lifecycle entry in force, if it is `RETIRED` |
| `currentLocation` | `Projected<Reference<LocationSummary>>`, optional | `character.location` |
| `gameData` | object | the patches the viewer may see, folded; `{}` if none |
| `gameDataProvenance` | record from JSON Pointer to `Provenance` | for each leaf value, the last patch to set it |
| `notes` | `Projected<string>[]` | `character.note` |

An array in `gameData` is one leaf, because a merge patch replaces arrays whole.

`LocationSummary` is `{ id, name, kind, scale?, regionId }`, as plain values.

### Location and region

- **Location** -- `id`, `version`, `discoverability` (GMs and the system context only), and
  `name`, `kind` with `scale`, `hex` and `region`, each `Projected`. `region` holds a `Reference` to
  `{ id, name }`.
- **Region** -- `id`, `version`, and `name` as `Projected`.

### History

The entries the context may see, in recorded order, superseded ones included:

```ts
type HistoryEntry = {
  kind: 'EntityCreated' | 'FactAsserted' | 'FactRetracted';
  factType?: string;
  effect: unknown;        // references the viewer cannot discover become { disclosed: false }
  detail?: unknown;       // only when provenance is not redacted
  superseded: boolean;
  provenance: Provenance;
};
```

Log positions are not included. The `EntityCreated` effect omits `discoverability` for a context that
does not receive that field.

## HTTP

Paths are in [`KB-API.md`](../contract/KB-API.md), HTTP shape. The read context travels in headers:

| Header | Value |
|---|---|
| `X-KB-Context` | `system` or `viewer` |
| `X-KB-Viewer-Tier` | `ANONYMOUS`, `PLAYER`, `GM` or `ADMINISTRATOR`; required for `viewer` |
| `X-KB-Viewer-User-Id` | required for every tier but `ANONYMOUS` |

- A missing, unknown or contradictory context is `400`.
- A write must be `application/json`, or it is `415`. A body that is not valid JSON is `400`.
- An entity that does not exist, and one the context cannot discover, give the same `404`.
- A connection from an address outside `127.0.0.0/8` and `::1` is `403`.
- An unexpected fault is `500` with no internal detail, and is logged.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `KB_PORT` | `7390` | Port on `127.0.0.1` |
| `KB_DB_PATH` | `data/runtime/kb.db` | The database file |
| `MAP_PATH` | `data/maps/western-reaches-surface.json` | What `import:map` reads |

## Map import

One batch: key `map-import:<map id>`, source `IMPORT` with the map id as its reference, and actor
`{ userId: 'map-import', tier: 'ADMINISTRATOR' }`.

- For each region: `EntityCreated` at `PUBLIC`, then `region.name`.
- For each location: `EntityCreated` at the level below, then `location.name`, `location.kind` and
  `location.position`.
- `hex.column` is the file's `x / 100`, which must be a whole number; `hex.row` is its `y`. The region
  is that of the hex the location sits on.

| `visibleTo` | Discoverability |
|---|---|
| `ANONYMOUS` | `PUBLIC` |
| `PLAYER` | `CAMPAIGN` |
| `GM` | `GM_ONLY` |
| `ADMINISTRATOR`, missing, or anything else | import refused |

`isSafe` and `allowsCharacterActivation` are the application's, and are not imported.
