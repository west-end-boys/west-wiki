# Knowledge Base Requirements

Status: Draft  
Last updated: December 28, 2026

## Purpose

The knowledge base (KB) is the system of record for the persistent entities of the campaign world and for every change those entities undergo. It records what is claimed, who claimed it, when, and on whose authority. It resolves what a viewer in a given role is permitted to see. It presents a derived current-state view of each entity to the application layer.

The KB does not schedule play, validate gameplay rules, or drive workflows. Those belong to the application layer. See [`doc/app-be/REQUIREMENTS.md`](../app-be/REQUIREMENTS.md).

The KB is implemented as an event-sourced fact store. See [ADR 001](../adr/001-event-sourced-fact-store.md).

The KB runs as a service exposing an API that `app-be` calls. It is not an in-process library of the application. Both sit inside a single trust boundary: the KB accepts the actor context the application supplies rather than independently re-establishing identity. See [ADR 002](../adr/002-application-owned-identity-and-scheduling-state.md).

## Scope and Boundary

### The KB owns

- The persistent identity of campaign entities, beginning with Characters and Locations, and including Regions and the hexes of the world map. Hexes are part of the description of the world, and their coordinates never change.
- A character's lifecycle state while the character is in the world -- from activation onward, including retirement and death. Application workflows decide the transitions and assert them; the KB is their record.
- The complete, append-only record of changes to those entities.
- Provenance for every recorded change: author, source, and timestamp.
- Visibility resolution, deciding what content a viewer in a given role may receive.
- Current-state and derived values computed from the record.

### The application layer owns

- Users, campaign membership, and role assignment.
- Character lifecycle workflows -- validating and deciding transitions such as activation and retirement -- plus commitments, downtime, and derived availability.
- Scheduling, GM capacity, Calls to Adventure, and expeditions.
- Natural-language intent interpretation and domain workflow validation.

### Draft characters

A `DRAFT` character is a build that is not yet in the world -- a theoretical character a player is preparing. It may still be recorded in the KB, so that every character has one identifier and one history from creation and drafts are tracked and managed like any other character data. A draft is not world state: it has no location, and its lifecycle becomes world state only when it is activated. A draft is discoverable at `OWNER` -- its player alone, not even GMs -- until activation makes it discoverable to the campaign. See Visibility, below, and [ADR 006](../adr/006-kb-app-wire-contract.md) Amendments.

### The two keep separate records

The application maintains its own operational records that reference KB entity identifiers. An application character record and a KB character entity are not the same record and do not share a shape. The application holds what it needs in order to schedule; the KB holds what is true about the world.

[`doc/app-be/SPECS.md`](../app-be/SPECS.md) describes the shape the application expects to consume. It is the consumer-side statement of the projection surface and serves as an input to the normative boundary specification in [`doc/contract/KB-PROJECTIONS.md`](../contract/KB-PROJECTIONS.md). It is not itself the contract. See [`doc/REPO-STRUCTURE.md`](../REPO-STRUCTURE.md) for why the wire contract does not live in either application's specifications.

## Goals

- Preserve a complete and permanent record of every claim made about the campaign world.
- Make every current value traceable to the change that produced it.
- Support correction and retraction without destroying the record of what was previously believed.
- Resolve visibility inside the KB so that the application never receives content it must hide.
- Present current state to the application in a stable, derived form that hides the KB's internal shape.
- Recompute derived values from the corrected record rather than from a last-write-wins snapshot.
- Allow the fact vocabulary to grow without changing the storage or projection machinery.

## Out of Scope for the Initial Release

Not priorities for the first release. Several are directions the design deliberately leaves open rather than things ruled out permanently; where that is the case it is noted.

- **Runtime-defined fact types and entity types.** The fact-type registry is a deployment artifact for the initial release -- every fact type is known to the codebase. Emergent definition of new fact and entity types at runtime, and the ontology-as-configuration model that would follow from it, is the direction this design is built to allow. See [ADR 004](../adr/004-fact-model-veracity-and-visibility.md).
- **A universal world-building ontology.** The generic case is a longer-term ambition, not an initial deliverable.
- **Retraction at sub-sentence or implied-fact granularity.** The event model supports it; the curation UI for selecting individual implied facts does not exist. Revisit once the curation workflow exists.
- **Hierarchical and multi-subject facts.** The initial release supports facts about a single subject entity.
- **LLM-asserted canon.** The LLM is never an authorized author and cannot assert `CANON`; this is not expected to change. Its extractions are recorded as `RUMOR` under the submitting human's authorship -- see Authority Requirements.
- **Natural-language interpretation**, which belongs to the application layer.
- **Scheduling, availability calculation, or any gameplay rule enforcement**, which belong to the application layer.
- **Public multi-tenant hosting.**
- **Local or offline model support.**

## Core Principles

### The record is the truth; current state is derived

Every accepted change is recorded as a new entry in an append-only log. No entry is ever modified or deleted. Character sheets, location pages, campaign history, and every other readable view are projections computed from that log, and must be rebuildable from it.

### Facts are typed, and the type carries the rules

A recorded change identifies the kind of fact it asserts. The fact type determines the shape of its payload, how the projection folds it into current state, what visibility it permits, and what authority is required to assert it. Adding a new kind of fact means registering a new fact type, not extending the event machinery.

For the initial release the registry is a deployment artifact: all fact types are known to the codebase and ship with it. See [ADR 004](../adr/004-fact-model-veracity-and-visibility.md).

### Recorded claims carry a veracity qualifier

Not everything recorded is authoritative. A claim enters the log with a veracity qualifier saying how much weight it carries: `CANON` for something a GM asserted or accepted, for what a player asserts about their own character, and for what the application asserts from a validated workflow; `RUMOR` for something players learned and shared that has no authoritative source.

Rumors are recorded, not withheld. A player's claim about the world enters the log immediately and is attributed; a GM promotes it by asserting canon that supersedes it, or contradicts it by asserting something else. Players trading information of uncertain provenance is the characteristic form of West Marches knowledge, and a system that discarded it until blessed would lose it.

Veracity is orthogonal to visibility. Visibility says who may see an entry; veracity says how much it can be relied on. A rumor may be public; a canonical fact may be GM-only.

Veracity has exactly two values. Further weight comes from links, not labels: a rumor may be linked to other rumors that corroborate or contradict it, and readers see the linked reports together and decide how much to trust them.

Rumors are information attached to whatever they concern -- a character, a location, a hex, a region. Each is attributed to the contributor who originally reported it. There is no separate review entity: a GM's view of unverified claims is a query over rumors.

### Visibility is per entry, and the effect and the detail are resolved separately

Visibility is a property of the individual recorded change, not of the entity as a whole. A single character may simultaneously carry public content and GM-only content.

For a given viewer, each entry resolves to one of three states:

- **Fully visible** -- the viewer sees the entry, what it changed, its detail, and its provenance.
- **Effect visible, detail redacted** -- the viewer sees that the entry exists, when, and what it changed, but not who asserted it, on what authority, or the narrative behind it. A GM curses a character and its description now reads "your body is covered with feathers": the player sees that the description changed and what it now says, but not the GM-only note explaining the curse.
- **Hidden** -- the viewer sees nothing of it, in current state or in history. A GM records that a character is cursed and the curse is meant to stay secret: the player's projection shows no trace of it.

An entry therefore carries two visibility levels: **effect visibility**, saying who may see that it exists and what it changed, and **detail visibility**, saying who may also see its detail and provenance. Detail visibility is never wider than effect visibility.

The fact type constrains both. **A value a viewer can see always reflects operational reality**, so an entry that changes a value cannot be hidden from any viewer who can see that value: its effect visibility is pinned, though its detail may be redacted. A player and a GM therefore always compute the same total for a character's gold.

Secrets are kept as separate facts. When a GM secretly curses Tordek and his strength drops from 14 to 12, the player sees STR 12 -- the change is visible and its cause redacted. The curse itself is a separate `cursed` status fact, which may be hidden from the player entirely or may show some of its detail.

A hidden entry is absent from that viewer's history as well as from current state. History stays truthful because it is a correct projection of what the viewer may see, not because it is complete for every viewer.

**Entities have discoverability** on the same scale. A viewer sees an entry only if they can see both the entity and the entry, and an entity they cannot discover reads as not found. A draft character is discoverable only to its owner; activation makes it discoverable to campaign members by default, and its existing entries become visible at their own levels without being re-recorded. Discoverability changes are recorded as facts. See [ADR 006](../adr/006-kb-app-wire-contract.md).

See [ADR 004](../adr/004-fact-model-veracity-and-visibility.md) and its 2026-11-17 amendment.

### The KB owns world state; the application directs many of its changes

Owning a value and deciding when it changes are different things. The KB owns the record of world state, including where every character is and their lifecycle. The application owns the business logic that decides many changes to it -- travel duration, downtime, activation -- resolves them through its own validated workflows, and asserts the result to the KB. GMs may also assert changes directly. The KB validates that each assertion is well-formed, authorized, and consistent with its fact type, and records it.

So the KB does not decide that a character has moved, become unavailable, or spent gold, but it is the authority on where the character now is. The KB never computes availability; it records the location and status changes asserted to it.

### Gameplay is authoritative; the record is best-fit

What happened at the table stands. When the record turns out to be inconsistent -- a retraction removes a fact that later play relied on, or a late report describes events out of order -- the KB does not cascade, reorder, or rewrite to make it consistent. It records what it is told, in the order it is told, and the inconsistency is surfaced for a GM to resolve in the fiction.

A report records that Tordek found 100gp. He spends 80gp on a horse. The GM later rules the treasure was an illusion and retracts it. Tordek keeps the horse, and his gold projects as -80. That discrepancy is a story hook rather than an error to repair: the shopkeeper discovers the illusory coins are gone, a rumor spreads, someone comes after Tordek.

This is both easier to track than dependency cascades and better for play. Retraction never cascades, entries fold in recorded order, and the KB enforces no game rules on derived values.

### Provenance is not optional

Every projected value must be traceable to the recorded change that produced it, and through it to the author and the source.

## Entity and Fact Requirements

- The KB holds entities. An entity has a stable identifier, a type, and a history. It has no directly editable fields.
- All change to an entity occurs by recording a fact about it.
- A fact identifies its subject entity, its fact type, a payload conforming to that fact type, and a veracity qualifier.
- A player holds direct authority over entities they own. Facts a player asserts about their own character enter the record without moderation.
- Fact types are registered rather than hard-coded into projection logic. The registry defines, for each type, the payload shape, the permitted visibility, and how the projection incorporates it.
- A fact type declares which payload fields are the effect and which are detail. A reference to another entity that names a cause -- who paid, who cast the curse -- belongs in the detail, so it is redacted along with it: the player sees "+50gp", and the GM-only NPC who paid stays in the detail. Redaction is fixed when an entry is written; if the referenced entity is revealed later, a GM records a correction to reveal the reference.
- A fact type is either **state-setting** or **narrative**. A state-setting fact -- current location, status, description, inventory -- changes current state when it is folded. A narrative fact records something that happened -- "Tordek was in Ashford", "the party fought bandits at the ford" -- and appears in the history and timelines of the entities it concerns without changing current state. A narrative fact may carry an in-world date, used only to display and sort timelines, never to order the fold.
- Rumors may be linked as corroborating or contradicting one another. When a submission is ingested, the LLM suggests links between its rumors and existing ones, and the contributor accepts or rejects each suggestion. An accepted link is recorded as an entry attributed to the contributor, with the LLM's involvement noted, and can be retracted like any entry. Rejected suggestions are not recorded.
- A character's game-system data is recorded through one generic fact type whose payload is a JSON Merge Patch: creation records the whole object, each edit only what changed, and edits carry the version they were made against. The KB does not interpret game-system data; validation stays in the application. See [ADR 006](../adr/006-kb-app-wire-contract.md).
- Fact types are versioned. Every entry records the version of its fact type it was written against. A schema change registers a new version that points to the version it replaces, and old versions stay in the registry so every entry remains readable. Entries are never rewritten: older entries are converted to the current version at read time, and conversions are cached.
- Facts are hierarchical and relational in the longer term. The initial release supports facts about a single subject entity only.
- Entity creation is recorded distinctly from assertions about an existing entity, because creation establishes the identifier rather than describing a subject that already exists.

## Recording Requirements

Every recorded change must carry enough information to answer, without consulting any other system:

- what kind of fact is being asserted, at which fact-type version, and about which entity;
- the asserted content;
- who asserted it;
- when it was recorded;
- its effect visibility -- who may see that it exists and what it changed -- and its detail visibility -- who may also see its detail and provenance;
- its veracity -- `CANON` or `RUMOR`;
- what produced it -- direct GM action, player submission, expedition report, or application workflow;
- which prior entries, if any, it supersedes;
- the idempotency key the caller supplied.

Records are never modified after being written.

## Correction and Retraction Requirements

- A correction is a new recorded fact that supersedes an earlier one. The earlier fact remains in the record and remains visible as history.
- A retraction is a recorded entry that marks one or more prior entries as superseded without asserting a replacement.
- Projections skip superseded entries when computing current state. Retracting a correction restores the value the prior fact established.
- Retraction never removes anything from the record.
- Retraction must be authorized. A retraction is subject to the same authority rules as the assertion it supersedes.
- Only a fact assertion can be retracted, once. An entity's creation and a retraction cannot be; to undo a retraction, assert the fact again.
- A retraction may not leave an entity without a value it must always have, such as its name. Assert the replacement instead.
- Retraction never cascades. Later entries that relied on a retracted one stand; derived values recompute from what remains, even when the result is inconsistent. See Gameplay is authoritative.
- History is visible to every viewer as a projection of the entries that viewer may see. An entry whose effect is visible appears in history with its effect, even when its detail and provenance are redacted. A hidden entry does not appear.

## Visibility and Redaction Requirements

- Visibility levels are ordered `PUBLIC` < `CAMPAIGN` < `OWNER` < `GM_ONLY`, matching the application's levels. On an entry, `OWNER` is visible to the player who owns the entry's subject -- their own character -- and to GMs and above. As an entity's discoverability, `OWNER` means the owner alone: a GM does not discover a draft, but reads the full sheet of any character they can discover. Unlike the other levels, it is checked against ownership as well as tier, so every read carries the viewer's identity, not only their tier.
- `OWNER` on an entry about an entity with no owner -- a location, region, or hex -- is treated as `GM_ONLY`. The application's UI does not offer it there.
- Viewer roles are the tiers defined in [ADR 004 (app)](../app-be/adr/004-role-based-permission-tiers.md): `ANONYMOUS` < `PLAYER` < `GM` < `ADMINISTRATOR`, each including everything below it. An Administrator therefore sees everything a GM sees.
- Every read takes a read context: a viewer, or the system context. The system context sees every entry, hidden or not, and is used only to validate application workflows; its results never reach a person. There is no read the application filters for display. See [`doc/contract/KB-API.md`](../contract/KB-API.md).
- Redaction is the KB's mechanism for world knowledge. It is not the application's mechanism for its own current-state records; the application authorizes queries against those by role tier. See [ADR 002](../adr/002-application-owned-identity-and-scheduling-state.md).
- Redaction is resolved inside the KB. Content the viewer may not see never crosses the boundary. Client-side filtering is a data leak and is out of scope by design.
- A projection for a given viewer is computed from the subset of the record that viewer may see. Two viewers with different roles may legitimately see different current states for the same entity.
- Each entry carries an effect visibility and a detail visibility, as described in Core Principles. Detail visibility is never wider than effect visibility.
- An entry that changes a value a viewer can see pins its effect visibility to that viewer and cannot be hidden from them.
- A reference to an entity the viewer cannot discover is presented as undisclosed, without the entity's identifier or name, in current state and in history.
- Nothing a viewer receives may reveal that a hidden entry exists. This includes an entity's version, which is therefore resolved per viewer.

## Projection Requirements

- The KB exposes projections. It does not expose the raw record across the contract boundary.
- A projection is deterministic: the same record and the same viewer role always produce the same result.
- Projections are rebuildable from the record in full. No projection may hold state that cannot be recomputed.
- When an entry is superseded, every projection and derived value affected by it must recompute from the corrected sequence rather than being patched in place.
- Entries fold in the order they were recorded, except that a fact asserted with a future effective date takes effect in date order. See [ADR 007](../adr/007-future-dated-facts.md).
- Projections expose the provenance and veracity of each value they present.
- A projection distinguishes three states for an entry: fully visible, effect visible with detail and provenance redacted, and hidden. The middle state is an explicit shape, not an omission. A hidden entry is omitted entirely.
- Projection storage and caching are internal concerns and must not appear in the contract.

## Authority Requirements

- A GM may assert facts directly, as `CANON`, within the regions they are authorized for.
- The application may assert facts on behalf of its own validated workflows, identified as such in the record.
- A player may assert facts directly about entities they own -- their own characters.
- A player may record claims about the world directly; those enter the record as `RUMOR`.
- The KB checks domain authority, not identity. It accepts the application's statement of who the caller is and what tier they hold, and decides whether that caller may assert this fact type about this subject.
- Canonical world state is established only by a GM asserting `CANON` -- directly, or by promoting a rumor. Curation (promoting, contradicting, retracting) is an application workflow; the KB records each resulting assertion with its author. No GM approval is required for a player's assertions within their own scope.
- The LLM is never an authorized author, but it does not require a separate approval step. An LLM extraction from a human submission is recorded as `RUMOR` under the submitting human's authorship, with the LLM's involvement noted. The LLM cannot originate a fact with no human submission behind it, and cannot assert `CANON`.

## Report Ingestion Requirements

Reports often describe the past. Entries fold in recorded order, so ingestion must keep what a report says about the past from overwriting the present.

- Past-tense events in a report are recorded as narrative facts, attributed to the contributor, carrying the in-world date where the report gives one.
- Where a report implies a change to present state -- "Tordek lost his sword", "found 100gp" -- the extraction proposes a state-setting fact, and the contributor confirms it. It applies as of when it is recorded. This is limited to the contributor's own authority, their own characters; claims about anything else stay rumors.
- A character's current location is KB state like any other, but it is changed by the application's validated workflows -- travel, activation -- and by GM assertion, not by report extraction. A report that conflicts with a character's current location is surfaced to GMs as a discrepancy.

Example: on Thursday a player files a report about last Saturday's adventure, after the application recorded Tordek's move to Ravenmoor on Monday. "Tordek was in Ashford" and "the party fought bandits" become narrative facts dated Saturday. "+100gp" and "lost his sword" are confirmed by the player and apply on Thursday. Tordek's current location stays Ravenmoor; if the report claims he is somewhere else now, a GM sees the discrepancy.

## Interaction With the Application Layer

The KB is authoritative for a character's location, but that location changes at the application's direction. A representative sequence:

1. A player requests that a character travel to another location.
2. The application validates the request and creates a blocking travel commitment covering the required period.
3. The application asserts to the KB that the character is in transit and unavailable.
4. The commitment period elapses in real time.
5. The application asserts the character's new location and restored availability to the KB.

The KB records each assertion, and the projection reflects it. The KB does not compute travel duration, does not detect that the period has elapsed, and does not decide availability.

Writes are safely repeatable. Every write carries an idempotency key the application supplies; repeating a write with the same key records nothing new and returns the original outcome. If a write times out, the application retries with the same key, and undoes its own write only when the KB reports a definite failure. See [ADR 002](../adr/002-application-owned-identity-and-scheduling-state.md) Amendments.

## Initial Slice

The first increment implements exactly what `app-be` already calls through its gateway, so the integration milestone replaces the in-memory gateway with the real KB without changing application services. See [ADR 006](../adr/006-kb-app-wire-contract.md).

In scope:

- Entity types: Character; and Region and Location, seeded from the map transcription with the visibility it records.
- Three kinds of recorded entry: entity creation, fact assertion, and retraction.
- The fact types listed in [`doc/contract/KB-API.md`](../contract/KB-API.md), Initial fact types: discoverability; a character's name, game-system data, lifecycle, location, and a GM note; a location's name, kind, and position; a region's name.
- Appending batches: atomic, idempotent, with expected versions.
- Character, location, and region projections, and entity history, for viewer and system read contexts, with provenance on every projected value.
- All facts in this increment are `CANON`; the rumor path is exercised in a later increment.
- GMs may assert facts about any region. Regional authority arrives with `GMRegionAuthorization`, in a later increment.

Out of scope for this increment: rumors and their links, narrative facts and report ingestion, numeric or derived values, hexes as entities, facts with a future effective date ([ADR 007](../adr/007-future-dated-facts.md)), GM regional authority, and the curation workflow.

End-state demonstration:

> A player creates a draft that only they can see, edits it, and activates it at a starting location, after which campaign members can see it and anonymous visitors cannot. A GM records a GM-only note and overrides the character's lifecycle with a GM-only reason; the player sees the new status but neither the note nor the reason. A rename is retracted, after which the projection shows the original name while history shows both. A stale edit is rejected, a repeated batch records nothing twice, and every projected value traces to the entry that asserted it. The application's existing tests pass with the KB in place of the in-memory gateway.

The KB's own milestone demonstrates everything but the last sentence through the KB API. The last sentence is demonstrated at integration.

## Subsequent Increments

**Character gold.** Introduces a derived numeric value accumulated across a sequence of facts. This is the increment that tests recomputation from a corrected sequence, and the first application of pinned visibility to a value that must reconcile across viewers.

**Locations and movement.** Hexes as entities, parent and child relationships between entities, facts with a future effective date, and the application-directed travel sequence described above.

## Open Questions

1. **Surfacing discrepancies.** Gameplay is authoritative, so inconsistencies are left standing and surfaced for a GM -- a balance that goes negative after a retraction, a later fact that relied on a now-contradicted rumor, a report that places a character somewhere the record does not, a player patching back a value a GM set. Direction agreed 2026-12-08, to be iterated on: LLM processing helps identify discrepancies, following rules and guidelines that evolve over time; the scope it considers is limited by tags and links rather than the whole record; and GMs review a stream of recent updates. The rules, the stream's design, and what the KB must expose to support it are not yet defined.

## Resolved Questions

Settled 2026-09-15 unless dated otherwise; recorded so they are not re-opened.

- **Fact type versioning** -- settled 2026-12-08. Every entry records its fact-type version; a new version points to the one it replaces, old versions stay registered, and older entries are converted to the current version at read time, with the conversion cached. Entries are never rewritten. See Entity and Fact Requirements.
- **Retraction of a fact others depend on** -- settled 2026-12-08. Retraction never cascades; later facts stand and derived values recompute from what remains, even if the result is inconsistent. The inconsistency is surfaced for a GM to resolve in play. See Gameplay is authoritative.
- **`ProposedChange`** -- removed 2026-12-08. Rumors are information attached to the entities they concern, attributed to their original contributor and linked to related rumors. A GM's view of unverified claims is a query over rumors, not a stored entity.
- **Veracity beyond two values** -- settled 2026-12-08. Veracity stays `RUMOR` or `CANON`. Corroborating and contradicting rumors are linked instead, and readers weigh them.
- **Cross-boundary failure semantics** -- settled 2026-12-08. The application waits for the KB's success response and undoes its own write if the KB assertion fails. See [ADR 002](../adr/002-application-owned-identity-and-scheduling-state.md) Amendments.
- **Hidden entries with observable effects** -- settled 2026-12-08. A value a viewer can see always reflects operational reality, so an entry that changes it cannot be hidden from that viewer. Secrets are kept as separate facts. See Core Principles, Visibility.
- **Visible entries that reference hidden entities** -- settled 2026-12-08. References that name a cause go in the entry's detail and are redacted with it. See Entity and Fact Requirements.
- **Who sees a draft** -- settled 2026-12-08. A new `OWNER` visibility level, between `CAMPAIGN` and `GM_ONLY`. A draft is discoverable only at `OWNER` until activation ([ADR 006](../adr/006-kb-app-wire-contract.md)). Narrowed 2026-12-28: as discoverability, `OWNER` excludes GMs, and activation makes a character discoverable to the campaign rather than publicly.
- **References that are the effect itself** -- settled 2026-12-28. When a reference is itself the change, such as a character's current location, and the viewer cannot discover the entity it names, the value is presented as undisclosed. The viewer learns that there is a location, not which.
- **How rumors get linked** -- settled 2026-12-08. The LLM suggests links at ingestion; the contributor accepts or rejects them.
- **Hexes** -- settled 2026-12-08. Hexes are KB entities: part of the description of the world, with permanent coordinates.
- **Timed-out writes** -- settled 2026-12-08. KB writes are idempotent, keyed by the application.
- **Field-level authority on game-system data** -- settled 2026-12-08. No GM-controlled fields: players are assumed to act in good faith, and a player reversing a GM's change is surfaced and resolved through player or GM review. See [ADR 006](../adr/006-kb-app-wire-contract.md).
- **`OWNER` on unowned entities** -- settled 2026-12-08. Treated as `GM_ONLY`; the UI does not offer it.
- **Past-tense claims in late reports** -- settled 2026-12-08. Past events become narrative facts that never change current state; present-state changes are confirmed by the contributor within their own authority and apply as of now; character location changes only through application workflows and GMs. See Report Ingestion Requirements.
- **Fold order** -- settled 2026-12-08. Entries fold in the order they were recorded, not in world-time order. A late report does not reorder history.
- **Visible effect, hidden cause** -- resolved by the visibility rule above. The effect is visible; the detail and provenance may be withheld.
- **Hidden entries** -- settled 2026-11-17. An entry may be hidden from a viewer entirely, effect included, unless its fact type pins its effect. See [ADR 004](../adr/004-fact-model-veracity-and-visibility.md) Amendments.
- **Who registers fact types, and when** -- the registry is a deployment artifact for the initial release. Runtime definition is deferred, not rejected.
- **Availability in the KB** -- the application computes availability and pushes the resulting location and status changes to the KB. The KB records them and never computes availability itself. This does not conflict with [ADR 003 (app)](../app-be/adr/003-downtime-commitments-and-availability.md): availability remains derived, and the KB holds a record of what was asserted rather than a second authority for computing it.
- **Pending facts** -- player world-claims enter the record immediately as `RUMOR` rather than waiting outside it.
- **LLM extractions** -- an extraction from a player's report is recorded directly as `RUMOR`, with no human approval step. The posture is trust but verify: everyone may contribute, and the tracked history plus retraction is the safety net rather than pre-moderation. The submitting human remains the author; the LLM is an interpreter whose involvement is noted, and it can never assert `CANON`. See [ADR 004](../adr/004-fact-model-veracity-and-visibility.md).
