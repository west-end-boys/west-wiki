# ADR 006: KB/App Wire Contract

**Scope:** System-wide (contract surface; KB/app integration)
**Status:** Accepted (2026-12-08)
**Authors:** @benjaminbradley
**Reviewers:** @deastland0423
**Date:** 2026-12-08

---

## Context

`app-be` reaches the KB through `KnowledgeBaseGateway`
(`packages/app-be/src/kb/knowledge-base-gateway.ts`), backed today by an in-memory stand-in. The
gateway has grown one method per kind of change -- create, edit, activate, retire, lifecycle
override -- and none of them carry what a KB write needs under
[ADR 004](004-fact-model-veracity-and-visibility.md) and `doc/kb/REQUIREMENTS.md`: visibility,
veracity, fact-type version, source, or the idempotency key from
[ADR 002](002-application-owned-identity-and-scheduling-state.md)'s amendment.

Four questions have to be settled before the KB can be designed and the integration milestone can
be a straight swap from the in-memory gateway to the real KB:

1. What shape crosses the boundary for writes?
2. Which view does an application workflow validate against, now that an entry can be hidden from
   the player who triggered the workflow?
3. How finely is a character's game-system data (`gameData`) recorded?
4. How does a draft become visible on activation? Recording a draft's entries at `OWNER`
   visibility -- the rule settled on 2026-12-08 -- leaves them `OWNER`-only after the character
   enters the world, because an entry's visibility is fixed when it is written.

The guiding constraint is to start simple and let actual play show where more structure is needed.

---

## Decision

### 1. Writes are generic; domain verbs stay in the application

The KB exposes one write operation: **append a batch of entries**, using the three entry kinds from
ADR 004. The application keeps its domain commands -- activate, retire, override -- and its gateway
translates each into a batch. The KB never learns what "activation" means.

A batch:

- **is atomic.** All of its entries are recorded, or none are. Activation records a lifecycle
  change, a location, and a discoverability change together.
- **carries an idempotency key.** Repeating a batch with the same key records nothing new and
  returns the original result.
- **carries the actor and the source.** The actor is who the batch is on behalf of, with their tier.
  The source is the channel: an application workflow (named), a GM action, a player submission, an
  expedition report, or an import.
- **may carry an expected version for each entity it touches.** If an entity has changed since that
  version, the whole batch is rejected as a conflict.

An entry names its fact type and fact-type version, its subject, and a payload split into effect
and detail. Visibility and veracity are optional: when omitted, the fact-type registry's defaults
apply, so most application calls carry neither.

This follows ADR 004's rejection of one verb per change. The KB stays a recorder, and a new
application workflow needs no KB change unless it needs a new fact type.

### 2. Reads take a viewer context or the system context

Every read takes either a **viewer context** -- a tier, plus identity for campaign members -- or the
**system context**. The system context resolves nothing away: it sees every entry, hidden or not,
with full provenance.

Application workflows validate commands against the system context. Anything shown to a person uses
a viewer context. A system-context projection must never reach an HTTP response, a notification, or
an LLM prompt built for a player.

Validating against the player's own view would miss state the rules depend on -- a hidden `cursed`
status that blocks an action, or the world facts that decide what
[ADR 006 (app)](../app-be/adr/006-campaign-capabilities-and-unlockable-content.md) unlocks.

### 3. `gameData` is recorded as JSON Merge Patches

A character's game-system data is recorded through one generic fact type, `character.gameData`,
whose effect payload is a JSON Merge Patch (RFC 7386). Creating or importing a character records the
whole object as one patch; each later edit records only what changed. The fold applies patches in
recorded order. Provenance for any value in `gameData` is the last patch that set it.

The KB does not understand Shadowdark. Game-system validation stays in the application.

Why this granularity:

- **Whole-object replacement** lets a player's edit from a stale form silently revert a GM's change
  made in between. A patch touches only the keys it names.
- **One fact type per field** (`character.str`, `character.hp`, ...) would make the registry
  game-system-specific, against the project's goal of game-system flexibility.
- **One patch per edit** keeps visibility, retraction, and provenance at the granularity of a change
  someone actually made.

Edits carry an expected version, so an edit made from a stale view is rejected rather than merged.

Accepted limits: arrays are replaced whole (an inventory list), relying on the expected version to
catch concurrent edits; and a merge patch cannot store `null`, which it uses to remove a key. A value
the rules must compute with -- gold, hit points -- can be promoted to its own fact type when that
need arrives; gold is already planned that way.

### 4. Entities have discoverability

Every entity has a **discoverability** level on the same scale as visibility. A viewer sees an entry
only if they can see both the entity and the entry. Discoverability changes are recorded as facts
(`entity.discoverability`), so history shows when a character became public or a place was found.

A draft character is created discoverable at `OWNER` -- its player and GMs. Activation makes it
discoverable -- publicly by default, or restricted to the campaign -- and its existing entries become
visible to others at their own visibility levels without being re-recorded.

This replaces "a draft's entries are recorded at `OWNER` visibility". It also gives undiscovered
locations a mechanism -- `KB-PROJECTIONS.md` already describes a location's `visibility` as its
discoverability -- and is a natural basis for references to hidden entities later.

### 5. Owner-scope and workflow assertions are `CANON`

ADR 004 defines `CANON` as asserted or accepted by a GM, which leaves no veracity for what a player
asserts about their own character or what the application asserts from a validated workflow. Both
are authoritative within their scope and are recorded as `CANON`. `RUMOR` remains the veracity of
claims about anything outside the author's own scope.

### 6. The integration milestone is where the two sides meet

The KB's first increment implements exactly what the application gateway already calls -- create a
draft, edit a draft, activate, retire, override lifecycle, and read characters and locations -- plus
retraction and a GM-only note to prove visibility. Starting-location eligibility is not in the
contract: under [ADR 005](005-map-data-ownership-and-location-taxonomy.md) it is an application
affordance, so `listStartingLocations` moves application-side (issue #36). Integration then replaces
the in-memory gateway with a client for the KB service, with no change to application services.

### Transport

HTTP with JSON payloads, RESTful where it fits, since the KB is a separate service (ADR 002): reads
are resource `GET`s, and appending a batch is a `POST`. Request and response types, and shared
fixtures, live in `packages/contract`. [`doc/contract/KB-API.md`](../contract/KB-API.md) is the
normative prose.

---

## Consequences

- `KnowledgeBaseGateway` keeps its domain-shaped methods, now implemented by building batches. The
  batch, entry, projection, and provenance types move to `packages/contract`.
- `ViewerContext` gains a system variant, used only inside application workflows.
- The audit record kept by the in-memory gateway for lifecycle overrides is replaced by KB
  provenance: actor, time, and the superseded entry give the previous status.
- The application's character edit carries a merge patch and an expected version; projections carry
  each entity's version so a client can supply it. See `doc/contract/API.md`.
- `doc/kb/REQUIREMENTS.md`'s first increment is re-scoped to match the gateway.
- New KB rejection reasons -- invalid entry, not authorized, version conflict -- need mapping to
  application error codes.

---

## Resolved at Acceptance

Settled by @benjaminbradley and @deastland0423 on 2026-12-08, together with the decisions above.

- **Field-level authority on `gameData`.** No GM-controlled paths. Players are assumed to act in
  good faith -- trust but verify. A player patching back a value a GM set is left for player or GM
  review to surface and resolve, possibly with help from the UI, like any other discrepancy
  (`doc/kb/REQUIREMENTS.md`, Open Questions).
- **Default visibility for the first fact types.** A character's name and location, and the
  locations themselves, are `PUBLIC` by default; a write may restrict them, for example to
  `CAMPAIGN`. An activated character is discoverable publicly by default.
- **Transport.** HTTP with JSON payloads, RESTful where it fits.
- **Service-to-service authentication.** None for now. `app-be` and the KB run on the same host, and
  the KB accepts connections only from loopback addresses (`127.0.0.0/8`, `::1`), rejecting every
  other connection. This makes co-location a deployment requirement: running them on separate hosts,
  or in separate containers that reach each other over a container network rather than loopback,
  needs real service authentication first.

---

## Amendments

**2026-12-28.** Settled while preparing the KB's first increment.

- **Activation makes a character discoverable at `CAMPAIGN`, not publicly.** This replaces the
  default in section 4 and under Resolved at Acceptance. Redacting `gameData` does not make a
  character safe to publish: an anonymous viewer would still learn where it is and who owns it.
  Introduced in PR #126.
- **A draft is discoverable to its owner alone.** GMs do not discover drafts. See
  [ADR 004](004-fact-model-veracity-and-visibility.md), 2026-12-28 amendment.
- **Names cannot be restricted separately from their entity.** They are pinned under the same
  amendment. A character's location still can be.
- **Versions are resolved per viewer.** An entity's version is the latest entry about it that the
  reader may see, and an expected version is checked against entries the actor may see. A version
  that counted hidden entries would reveal them.
- **`EntityCreated` carries a character's `campaignId` and `gameSystem`,** which its projection
  needs and no fact type supplied.
- **Regions join the first increment** as entities with a name, because the gateway lists them
  (#100) and section 6 requires the increment to cover what the gateway calls.
- **Reusing an idempotency key with different content is rejected.**
- **`packages/contract` is scaffolded first, in the KB's first milestone,** since the KB is built
  against it.

---

## References

- `doc/adr/002-application-owned-identity-and-scheduling-state.md` -- the KB as a service; the
  idempotency key
- `doc/adr/004-fact-model-veracity-and-visibility.md` -- entry kinds, registry, visibility, veracity
- `doc/adr/005-map-data-ownership-and-location-taxonomy.md` -- affordances are application-owned
- `doc/app-be/adr/006-campaign-capabilities-and-unlockable-content.md` -- workflow reads of world facts
- `doc/contract/KB-API.md` -- the operations this ADR defines
- `doc/contract/KB-PROJECTIONS.md` -- projection shapes and the provenance envelope
- `doc/kb/REQUIREMENTS.md` -- the requirements this contract serves
