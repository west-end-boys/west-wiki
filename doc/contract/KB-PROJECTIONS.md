# KB Projection Contract

Status: Draft  
Last updated: December 28, 2026

## Purpose

This document defines the campaign-world entities the Knowledge Base owns and the shape of the projections it provides to the application backend.

It is normative prose for the KB/app boundary. Executable types live under `packages/`; this document describes what they mean and who owns them. The operations that append entries and read these projections are in [`KB-API.md`](KB-API.md). [`doc/contract/API.md`](API.md) covers the HTTP conventions `app-be` exposes to its own clients, which is a separate concern.

The KB is an event-sourced fact store. Nothing described here is a mutable record. Each shape below is a current-state projection derived from the event log and resolved for a specific viewer role. See [ADR 001](../adr/001-event-sourced-fact-store.md), [ADR 002](../adr/002-application-owned-identity-and-scheduling-state.md), [ADR 004](../adr/004-fact-model-veracity-and-visibility.md), and [`doc/kb/REQUIREMENTS.md`](../kb/REQUIREMENTS.md).

## Ownership

**This table is the single source of truth for entity ownership.** Settled in the boundary session of 2026-08-25. [ADR 002](../adr/002-application-owned-identity-and-scheduling-state.md) records why the split falls where it does and does not restate the table. Other documents link here rather than copying it.

| Entity | Owner | Note |
|---|---|---|
| Character | KB | Projection; lifecycle and location asserted by app workflows |
| Region | KB | Parent of Location |
| Location | KB | Child of Region; adventure geography |
| Hex | KB | Cell of the world map; coordinates are permanent |
| GMRegionAuthorization | KB | Write-authority policy: which regions a GM may assert facts about |
| ExpeditionReport | KB | Original human submission, retained unchanged |
| User | app | Identity and authentication |
| CampaignMembership | app | Role assignment; see [ADR 004 (app)](../app-be/adr/004-role-based-permission-tiers.md) |
| Campaign | app | Configuration and campaign rules, not world state |
| CharacterCommitment | app | Scheduling state; blocking periods |
| AdventureOpportunity | app | Adventure board entry |
| GMAvailabilityWindow | app | Published GM capacity |
| CallToAdventure | app | Expedition coordination record |
| ExpeditionParticipant | app | Participation record |

The mental model: the KB owns the state of the world and the entities within it. The app is an interface onto that state and the coordination layer for the adventures that generate expedition reports, which are the change records feeding the KB.

App-owned entities are ordinary current-state database rows. They are not event-sourced, carry no provenance chain, and are not projected through this contract.

### Cross-layer references

Application records reference KB entity identifiers, and KB entities may reference application identifiers where the domain requires it -- `Character.ownerUserId`, and `ExpeditionReport`'s links to its expedition and participants.

Both directions are permitted. The application guarantees that identifiers it issues are persistent and stable: once issued, an application identifier is never reused and never changes. The KB stores identifiers, not foreign keys, and enforces no referential integrity against the application's database. See [ADR 002](../adr/002-application-owned-identity-and-scheduling-state.md).

## Projection Conventions

These apply to every shape below.

**Every read takes a read context.** Either a viewer -- one of the tiers defined in [ADR 004 (app)](../app-be/adr/004-role-based-permission-tiers.md), `ANONYMOUS` < `PLAYER` < `GM` < `ADMINISTRATOR`, each including everything below it, plus a member's identity, which `OWNER` visibility depends on -- or the system context, which sees every entry and is used only to validate application workflows. See [`KB-API.md`](KB-API.md). The KB accepts the actor context `app-be` supplies rather than re-establishing identity; both layers are inside one trust boundary.

**Every projected value carries provenance.** A projected attribute is not a bare value. It is a value plus the entry that produced it:

- the asserting entry's id;
- the fact type;
- the author, and whether an LLM was involved in producing the content;
- the timestamp;
- the veracity qualifier -- `CANON` or `RUMOR`;
- the source -- direct GM action, player submission, expedition report, application workflow, or import.

Where an entry's effect is visible to the viewer but its detail is not, the envelope carries only the entry id, the timestamp, and the veracity; the author, source, and detail are withheld.

Provenance is required by [ADR 001](../adr/001-event-sourced-fact-store.md) and `doc/kb/REQUIREMENTS.md`. The attribute lists below name the *values* a projection carries; each arrives wrapped in this envelope. The executable types under `packages/` define the envelope once rather than repeating it per field.

**Visibility has three states.** Under [ADR 004](../adr/004-fact-model-veracity-and-visibility.md) as amended, each entry has an effect visibility and a detail visibility. A projection therefore distinguishes three states for an entry: fully visible; effect visible with detail and provenance redacted; and hidden. The middle state is a shape the contract must express, not an omission. A hidden entry is omitted entirely -- the viewer receives no trace of it, in current state or in history.

**Entities have discoverability.** A viewer sees an entry only if they can also discover its entity; an entity they cannot discover reads as not found. Draft characters are discoverable only to their owner until activation. See [ADR 006](../adr/006-kb-app-wire-contract.md) Amendments.

**A reference to an entity the viewer cannot discover is undisclosed.** The projection says that a reference exists and that it is withheld, and gives neither the entity's id nor its name.

**Every projection carries its entity's version** -- the log position of the latest entry about it that the read context may see -- so a client can send it back as an expected version when writing.

## Projections

### Character

The KB is authoritative for a character's identity, name, world-facing state, and current location. The application asserts lifecycle transitions and location changes through validated workflows; the KB records and projects them.

Values:

- `id`
- `campaignId` -- references an application-owned Campaign
- `ownerUserId` -- references an application-owned User
- `name`
- `lifecycleStatus`
- `currentLocation` -- embedded location projection; undefined for drafts; undisclosed when the viewer cannot discover the location
- `countsAgainstRosterLimit` -- derived from `lifecycleStatus`
- `gameSystem`
- `gameData` -- folded from JSON Merge Patches ([ADR 006](../adr/006-kb-app-wire-contract.md)); the provenance of each value is the patch that last set it
- `notes` -- the notes the viewer may see, in recorded order
- `createdAt`
- `retiredAt`

There is no separate readiness status. Lifecycle state carries draft/readiness semantics.

The KB owns a character's lifecycle state while the character is in the world, from activation onward; application workflows decide the transitions and assert them. A `DRAFT` is a build that is not yet in the world. It is recorded in the KB so the character keeps one identifier and history from creation, but it has no location and is not world knowledge. See `doc/kb/REQUIREMENTS.md`, Draft characters.

Initial lifecycle values:

- `DRAFT`
- `ACTIVE`
- `MISSING`
- `RETIRED`
- `DEAD`
- `ARCHIVED`

Roster-counting states are `ACTIVE` and `MISSING`; `countsAgainstRosterLimit` is derived from this rule rather than stored independently. The limit it is compared against is campaign configuration and lives on the application side.

A player has direct authority over characters they own: facts a player asserts about their own character enter the record without moderation ([ADR 004](../adr/004-fact-model-veracity-and-visibility.md)).

Because the KB entity persists beyond play, a retired character does not need to be copied into a separate world-facing Person or NPC record. The KB entity was always the person; the application's playable-character concern simply ends. See [ADR 002 (app)](../app-be/adr/002-character-lifecycle-and-retirement.md).

### Region

Represents a map area associated with locations, opportunities, and GM authorization. KB-owned, as the parent of Location.

Values:

- `id`
- `name`

`Region` entered the application contract with geographic Call-to-Adventure notices (#100, #102): a character's region is its current location's `regionId`, and the gateway lists regions to resolve it. Adventure opportunities and GM regional authorization will add to the shape when they need more.

Every location names its region. Morzomotha, the underground map, will be a region of its own when it is transcribed.

### Location

Values:

- `id`
- `regionId`
- `hex` -- the hex the location sits on, as `{ column, row }` with `0,0` at the top left of the map; see [ADR 005](../adr/005-map-data-ownership-and-location-taxonomy.md) Amendments
- `name`
- `kind` -- `settlement` or `point-of-interest`
- `scale` -- settlements only: `city-state`, `city`, `town`, or `village`
- `isSafe` -- may move to the application with the other affordances; ADR 005 Open Question 4
- `discoverability`

The kind is decided by affordance, not appearance. A settlement is somewhere a character can perform downtime, shop, and travel from or to; a point of interest is somewhere to explore, investigate, or raise a call to adventure about. A hostile orc town is a point of interest that happens to have residents.

What the rules let a character do at a location -- such as activating a new character there -- is campaign configuration owned by the application, not a projected value. See [ADR 005](../adr/005-map-data-ownership-and-location-taxonomy.md).

A location carries both public and GM-only knowledge. `discoverability` is the entity's own, as under Projection Conventions; individual facts about a location carry their own visibility and veracity and are resolved per viewer, so two viewers may receive different descriptions of the same location.

### Hex

A cell of the world map. Its terrain, connections, and region membership are world state that changes through play, and facts about them carry veracity and visibility like any other. The transcription under `data/maps/` seeds it. Coordinates never change, so a hex's identity is permanent. The projection shape is not yet defined; see [ADR 005](../adr/005-map-data-ownership-and-location-taxonomy.md).

### GMRegionAuthorization

Associates a GM with one or more regions they are authorized to run and to modify.

KB-owned because the KB applies it at write time when deciding whether a GM may assert facts about a given part of the world. The application reads the same policy when validating GM availability and adventure scheduling.

The KB is checking domain authority, not identity: it accepts `app-be`'s statement of who the caller is and what tier they hold, and decides whether that caller may say this thing about this region.

### ExpeditionReport

Stores the original human-submitted account unchanged and links it to the relevant expedition, authors, participants, and locations. The expedition and participant links are application identifiers.

The report is the source document from which rumors are extracted. It is never rewritten; corrections to what it claimed are recorded as new facts that supersede the ones it produced.

## Open Items

1. **Attribute lists above are inherited as drafts.** They were written as "possible attributes" before the ownership split and have not been re-validated against the KB's fact-type model. Expect them to change as fact types are registered.

2. **The redacted-detail projection shape** is specified in [`doc/kb/SPECS.md`](../kb/SPECS.md), Projected values, and moves to `packages/contract` when that package is scaffolded (#7).

## Resolved

Recorded so they are not re-litigated. Settled 2026-09-15 unless dated otherwise.

- **Hex ownership** -- KB, settled 2026-12-08. Hexes are part of the description of the world, and the coordinate system will not change. This answers [ADR 005](../adr/005-map-data-ownership-and-location-taxonomy.md) Open Question 1 as "KB seed".

- **`ProposedChange`** -- removed 2026-12-08. Rumors are facts attached to the entities they concern; a GM's view of unverified claims is a query over them. See [ADR 004](../adr/004-fact-model-veracity-and-visibility.md) Amendments.
- **Cross-boundary failure semantics** -- settled 2026-12-08: the application undoes its own write if the KB assertion fails. See [ADR 002](../adr/002-application-owned-identity-and-scheduling-state.md) Amendments.
- **Region ownership** -- KB, as the parent of Location. Previously inferred; now stated.
- **Campaign ownership** -- app. Campaign is configuration, not world state. `API.md` corrected.
- **Expedition ownership** -- app. `CallToAdventure` is the coordination record; its outcome reaches the KB as an `ExpeditionReport`.
- **Availability in the KB** -- the app owns business logic and computes travel and downtime. The app pushes the resulting location and availability changes into the KB. The KB records what it is told and never computes availability itself.
