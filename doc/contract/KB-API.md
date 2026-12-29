# KB API

Status: Draft -- defined by [ADR 006](../adr/006-kb-app-wire-contract.md), accepted 2026-12-08, amended 2026-12-28
Last updated: December 28, 2026

## Purpose

This document defines the operations the KB service exposes to `app-be`: appending entries and
reading projections. It is normative prose for the KB/app boundary alongside
[`KB-PROJECTIONS.md`](KB-PROJECTIONS.md), which owns entity ownership and projection shapes.
[`API.md`](API.md) covers the separate HTTP API `app-be` exposes to its own clients.

Executable types and shared fixtures belong in `packages/contract`, which does not exist yet. This
document describes them; it does not replace them.

## Contexts

**Actor** -- who a write is on behalf of: a user id and their tier (`PLAYER`, `GM`, or
`ADMINISTRATOR`). Supplied by `app-be` and trusted; the KB checks domain authority, not identity
(ADR 002).

**Read context** -- every read takes one of:

- a **viewer**: `ANONYMOUS`, or a campaign member's user id and tier. Identity is needed because
  `OWNER` visibility depends on who owns the subject.
- **system**: sees every entry with full provenance, hidden or not. Used by application workflows to
  validate commands. A system-context result must never reach a person -- not an HTTP response, a
  notification, or an LLM prompt built for a player.

## Writing: append a batch

One operation writes to the KB. A batch carries:

- `idempotencyKey` -- supplied by `app-be`. Repeating a batch with the same key records nothing new
  and returns the original result. Reusing a key with different content is rejected.
- `actor`
- `source` -- `APP_WORKFLOW` (with the workflow's name), `GM_ACTION`, `PLAYER_SUBMISSION`,
  `EXPEDITION_REPORT` (with the report id), or `IMPORT`.
- `expectedVersions` -- optional, per entity. If an entry the actor may see has been recorded about
  the entity since the given version, the whole batch is rejected.
- `entries` -- one or more of:
  - **`EntityCreated`**: entity type, owner where the type has one, initial discoverability, and a
    batch-local reference so later entries in the same batch can name the new entity. A character also
    carries the `campaignId` and `gameSystem` the application supplies, which never change. The KB
    assigns the entity's id, except that an `IMPORT` supplies it.
  - **`FactAsserted`**: subject, fact type and fact-type version, effect payload, optional detail
    payload, optional effect and detail visibility, optional veracity, and whether an LLM was
    involved. [ADR 007](../adr/007-future-dated-facts.md) adds an optional `effectiveFrom` campaign
    date; until the KB implements it, an entry carrying one is rejected rather than recorded without
    it.
  - **`FactRetracted`**: the subject, and the entries about it that this supersedes. Only an assertion
    can be retracted, and only once. A retraction's visibility is derived from the entries it
    supersedes, never supplied, so retracting a hidden entry stays hidden.

The KB validates every entry before recording any: payload against the fact type's registered
version; visibility within the fact type's bounds (detail never wider than effect; pinned effects;
`OWNER` on an unowned entity treated as `GM_ONLY`); domain authority for the actor and source; and
expected versions. A batch is recorded atomically or not at all.

The response gives each new entry's id and log position, each touched entity's new version, and the
ids assigned to entities created in the batch.

An entity's **version** is the log position of the latest entry about it that the read context may
see. Every projection carries its entity's version, so a client can send it back as an expected
version. Two viewers may therefore hold different versions of one entity: a version that counted
hidden entries would tell a player that a GM had just recorded something about their character, and
would reject the player's edit over a change they cannot see.

### Rejections

| KB reason | Meaning | Proposed `app-be` mapping |
|---|---|---|
| `INVALID_ENTRY` | Unknown fact type or version, payload fails its schema, or visibility out of bounds | `KB_WRITE_REJECTED` (409) |
| `NOT_AUTHORIZED` | The actor and source may not assert this fact type about this subject | `FORBIDDEN` (403) |
| `VERSION_CONFLICT` | An entity changed since the expected version | new `KB_CONFLICT` (409) |
| `UNKNOWN_ENTITY` | A subject does not exist, or is not discoverable to the actor | `NOT_FOUND` (404) |
| `IDEMPOTENCY_MISMATCH` | The idempotency key was already used for different content | `KB_WRITE_REJECTED` (409) |

A transport failure or timeout is not a rejection. `app-be` retries with the same idempotency key
and undoes its own write only on a definite rejection (ADR 002, Amendments).

## HTTP shape

HTTP with JSON payloads, RESTful where it fits. Paths are indicative until the service is
scaffolded; `packages/contract` will be authoritative.

| Operation | Request |
|---|---|
| Append a batch | `POST /batches` -- `201` with the result; a repeated idempotency key returns `200` with the original result |
| Get a character | `GET /characters/{id}` |
| List characters | `GET /characters?ownerUserId={userId}` |
| Get a location | `GET /locations/{id}` |
| List locations | `GET /locations` |
| List regions | `GET /regions` |
| Get an entity's history | `GET /entities/{id}/history` |

Every read carries its read context -- system, or a viewer's tier and identity -- alongside the
request rather than in the path. There is no service authentication for now: `app-be` and the KB
run on the same host, and the KB rejects any connection that does not come from a loopback address
(ADR 006).

## Reading

- **Get a character** and **list characters**, optionally by owner.
- **Get a location** and **list locations**.
- **List regions**.
- **Get an entity's history**: the entries the read context may see, each either fully visible or
  effect-only, in recorded order.

An entity the read context cannot discover reads as not found, and a reference to one -- a
character's current location, say -- reads as undisclosed, without its id or name. Projection shapes and the provenance
envelope are defined in [`KB-PROJECTIONS.md`](KB-PROJECTIONS.md).

## Initial fact types

The registry for the first increment. Defaults apply when a write omits visibility or veracity; a
write may restrict them within the fact type's bounds -- a character's location to `CAMPAIGN`, for
example. An effect marked *pinned* is visible to everyone who can discover the subject and cannot be
restricted: hide the entity instead.

| Fact type | Subject | Effect payload | Detail payload | Default effect / detail visibility | Asserted by |
|---|---|---|---|---|---|
| `entity.discoverability` | any | level | -- | `CAMPAIGN` / `GM_ONLY` | application workflows, GMs |
| `character.name` | character | name | -- | pinned / `PUBLIC` | owner, application workflows, GMs |
| `character.gameData` | character | JSON Merge Patch | -- | `OWNER` / `OWNER` | owner, application workflows, GMs |
| `character.lifecycle` | character | status | reason, narrative | pinned / `GM_ONLY` | application workflows, GMs |
| `character.location` | character | location id | -- | `PUBLIC` / `PUBLIC` | application workflows, GMs |
| `character.note` | character | text | -- | `GM_ONLY` / `GM_ONLY` | GMs |
| `location.name` | location | name | -- | pinned / `PUBLIC` | imports, GMs |
| `location.kind` | location | kind, and scale for settlements | -- | pinned / `PUBLIC` | imports, GMs |
| `location.position` | location | hex, region id | -- | pinned / `PUBLIC` | imports, GMs |
| `region.name` | region | name | -- | pinned / `PUBLIC` | imports, GMs |

Default veracity is `CANON` for all of these: each is asserted by the subject's owner, an application
workflow, or a GM (ADR 006). Character entities are created discoverable at `OWNER` and become discoverable at
`CAMPAIGN` on activation unless restricted -- campaign members, not anonymous visitors. Redacting
`character.gameData` does not make a character safe to publish: a viewer who can discover one still
learns its `character.location` and its owner, which is live play information.

`OWNER` reads differently on the two axes. As an entity's **discoverability** it means the owner
alone, so a draft is private even from a GM. As an **entry's** visibility it means the owner and GMs,
so a GM who can discover a character reads its `gameData`.

Regions are seeded publicly discoverable. Each location is seeded at the discoverability the map
records for it: `visibleTo` `ANONYMOUS` becomes `PUBLIC`, `PLAYER` becomes `CAMPAIGN`, and `GM`
becomes `GM_ONLY`. `ADMINISTRATOR` has no equivalent level and is refused at import.

## How the application gateway maps onto batches

| Gateway method | Source | Entries |
|---|---|---|
| `recordCharacterCreated` | `APP_WORKFLOW` | `EntityCreated` (character, owner, discoverable at `OWNER`); `character.name`; `character.gameData` with the whole object |
| `recordCharacterEdited` | `APP_WORKFLOW` | `character.name` and/or `character.gameData` with only the changes; expected version |
| `recordCharacterActivated` | `APP_WORKFLOW` | `character.lifecycle` `ACTIVE`; `character.location`; `entity.discoverability` `CAMPAIGN` unless restricted |
| `recordCharacterRetired` | `APP_WORKFLOW` | `character.lifecycle` `RETIRED`; `character.location`; any narrative as detail of the lifecycle fact, with detail visibility `OWNER` so its author can read it |
| `recordCharacterTraveled` | `APP_WORKFLOW` | `character.location` alone -- the character has finished a journey and is somewhere else |
| `recordCharacterLifecycleOverridden` | `GM_ACTION` | `character.lifecycle` with the GM's reason as GM-only detail |

Reads used for validation take the system context; reads returned to a client take the caller's
viewer context.

## Shared fixtures

`packages/contract` should carry fixtures both sides test against:

- a character created, renamed, and the rename retracted -- the projection shows the original name,
  history shows both;
- a GM-only note -- present in a GM projection, absent from a player's;
- a lifecycle override with a GM-only reason -- the player sees `DEAD`, the reason is redacted;
- a draft -- visible to its owner, not found for a GM, another player, or an anonymous viewer;
  visible to every campaign member, and still not found for an anonymous viewer, after activation;
- a `gameData` edit with a stale expected version -- rejected as a conflict;
- a repeated batch with the same idempotency key -- the original result, nothing recorded twice;
- a repeated idempotency key with different content -- rejected;
- a system read and a player read of the same character, differing by a hidden entry, with the
  player's version unchanged by it;
- a character at a GM-only location -- a player sees that its location is undisclosed;
- regions, and locations naming them.
