# ADR 005: Map Data Ownership and the Location Taxonomy

**Scope:** System-wide (entity ownership; contract surface; map presentation)
**Status:** Accepted (2026-12-08)
**Authors:** @deastland0423
**Reviewers:** @benjaminbradley
**Date:** 2026-11-15

> **Accepted 2026-12-08.** Both owners agreed that hexes, including the baseline board, are
> KB-owned (Open Question 1). The location taxonomy below is still expected to move as locations
> are actually populated.

---

## Context

The hex map is one of the campaign's major foci -- players will interact with it constantly -- and
transcribing it into `data/maps/western-reaches-surface.json` surfaced three questions that
[`doc/contract/KB-PROJECTIONS.md`](../contract/KB-PROJECTIONS.md) does not answer:

1. **`Hex` is absent from the ownership table entirely.** Terrain, inter-hex connections and
   region extents have no owner on either side of the boundary.
2. **`Location` carries no position.** Nothing in the projected shape connects a location to the
   map it sits on, so "what is at hex 40/29" is unanswerable through the contract.
3. **Two location vocabularies already disagree.** `packages/app-be/src/index.ts` defines a
   `LocationType` enum of `city-state | city | town | village | keyed-location`, while
   `KB-PROJECTIONS.md` says "settlement, dungeon, landmark, route, and wilderness site". Neither
   list is a partition of the other, and both mix two independent ideas.

The map JSON is a stopgap. The transcription has to go *somewhere* while it is being verified
column by column, but where this data lives in its final form is a separate question from who owns
it -- and getting the ownership right now keeps the stopgap from hardening into an architecture.

---

## Decision

### The map is three kinds of data, not one

"The map" conflates a static board, the things standing on it, and the rules governing what you
can do at them. Applying the test from
[ADR 002](002-application-owned-identity-and-scheduling-state.md) -- *does this need history, provenance, and
redaction?* -- splits it three ways:

| Data | Owner | Why |
|---|---|---|
| **The baseline board** -- the grid as transcribed from the poster | **KB**, as a seed | One-time bulk import that seeds the KB. Total: every hex has terrain, always. Hexes are part of the description of the world, and their coordinates never change. |
| **Changes to the board** -- terrain, connections or borders altered by play | **KB** | Singular, attributed, datable. May be rumoured before confirmed, and known to some viewers and not others. |
| **The contents** -- that a location exists, where it sits, what is known about it | **KB** | Changes through play. Attributed, retractable, redacted per viewer. |
| **The affordances** -- what the rules let a character do there | **app**, as campaign configuration | Campaign rules, not world facts. Nobody retracts them or asks who asserted them. |

### The board is a baseline, not a constant

An earlier draft of this ADR called the grid "static reference data" and justified app ownership on
the grounds that it was painted before play began. That does not survive contact with the campaign.
Volcanoes erupt and valleys flood, so **terrain** changes. Bridges are built and passes collapse,
so **connections** change. Territory is taken and settlements are destroyed, so **region extents**
change. Every component of what this ADR calls the board is mutable.

What is actually true is narrower, and it is a distinction of *shape* rather than of permanence.
The transcription is a one-time bulk import: total, uniform in provenance -- one person reading a
poster -- and of no historical interest. A change to it during play is the opposite: singular,
attributed, datable, possibly reported as a rumour before a GM confirms it, and possibly known to
some players and not others.

Those are the properties of a seed and a log, which is the shape the KB already has. A hex's
current terrain is therefore the baseline value with any recorded changes applied and resolved for
the viewer -- [ADR 001](001-event-sourced-fact-store.md)'s projection with a non-empty initial
state.

**This part is decided, not sketched.** Whatever holds the board must have a write path from the
day it ships. A map baked into a front-end asset that no back-end write can reach is the one
genuinely irreversible mistake available here. The KB holds both the baseline and its changes,
and composes them.

**The affordances are already misfiled, and the code shows it.** `allowsCharacterActivation` is
consumed by `CharacterService.activateCharacter` (`packages/app-be/src/services/character-service.ts:83`)
-- app logic, character lifecycle -- but it arrives from the KB gateway, which filters on it in
`packages/app-be/src/kb/in-memory-knowledge-base-gateway.ts:83`. "This settlement permits character
activation" is the same category of fact as `maxRosterSize`, which
[ADR 002](002-application-owned-identity-and-scheduling-state.md) placed on the app side. The app
is currently asking the KB about its own rules.

So: the KB owns *this place exists, here, and here is what is known about it*; the app owns *and
here is what the rules let you do there*.

### A location carries its position

The `Location` projection gains a hex reference. Both the location and the hex it names are
KB-owned, so the reference stays inside the KB. Hex coordinates are permanent: they are grid
positions on a painted poster.

### Location kind and settlement scale are two axes

The current vocabularies mix them. `city-state`/`city`/`town`/`village` is a *scale*, and it
applies only to settlements; `dungeon` and `landmark` are *kinds*. `keyed-location` is neither --
it records that a place is numbered on the poster, which is a transcription detail, not a property
of the place.

**The split is by affordance, not appearance:**

- a **settlement** is somewhere a character can perform downtime, shop, and use as a travel origin
  or destination -- a safe harbour of some scale;
- a **point of interest** is somewhere to explore, investigate, or raise a call to adventure about.

This classifies correctly on the awkward case: a hostile orc town *looks* like a settlement but
offers no downtime and no shopping, so it is a point of interest that happens to have residents.
A visual taxonomy would have got that wrong.

Because scale applies only to one arm, it belongs in the type rather than as an optional field:

```ts
export type SettlementScale = "city-state" | "city" | "town" | "village";

export type Location =
  | { kind: "settlement"; scale: SettlementScale; /* … */ }
  | { kind: "point-of-interest"; /* … */ };
```

A flat `{ type, scale? }` would permit a dungeon with a population. The discriminated union does
not, and there is precedent in the same file -- `AvailabilityReason` is a union where
`BLOCKING_COMMITMENT` carries a `commitmentId` the other variants lack
(`packages/app-be/src/index.ts:190`).

This also brings the vocabulary into line with the project's own convention. `LocationType` is the
only `enum` among roughly ten closed vocabularies in `index.ts`; every other one is a string union.

**Two values from the contract's list are dropped:**

- **`route`** is redundant with `connections`, which already model paths and fordable rivers --
  and model them better, since a route sits *between* hexes rather than on one.
- **`landmark`** and **`wilderness site`** collapse into point-of-interest. A point of interest
  with nothing in it yet is a legitimate state, and in a West Marches campaign it is arguably the
  most interesting one: it may become something.

---

## Consequences

- **`KB-PROJECTIONS.md`'s `Location` shape changes.** It gains a hex reference, loses
  `allowsCharacterActivation` (and possibly `isSafe` -- see Open Questions) to the app side, and
  its `type` becomes the two-armed union. Applied to the contract on acceptance.
- **`LocationType` is replaced** in `packages/app-be/src/index.ts`, and `LocationSummary` stops
  carrying an affordance the KB supplies. The starting-location filtering in
  `in-memory-knowledge-base-gateway.ts` moves app-side, which overlaps the work already filed as
  issue #36.
- **The transcription seeds the KB.** `data/maps/western-reaches-surface.json` is the seed source
  until the KB exists to load it. After seeding, terrain, connections, and region extents are KB
  facts.
- **`data/maps/README.md` is corrected** to describe the transcription as the KB's seed and to
  separate world facts from app-owned affordances.
- **The `locations` array in the map JSON is a staging format**, not a canonical record -- the
  README already says so, and this ADR is the reason why.
- **Reading a hex is a composition, not a lookup.** Every consumer of terrain, connections or
  region extent sees baseline-plus-changes resolved for a viewer, never the raw baseline. Code
  written against the transcription directly will be wrong the first time the world changes.
- **A terrain-change fact type is needed** in the KB's registry
  ([ADR 004](004-fact-model-veracity-and-visibility.md)), and it carries veracity like any other:
  a party reporting that a valley has flooded is a `RUMOR` until a GM asserts canon.

---

## Open Questions

1. **Who owns the baseline, and therefore who composes it with its changes.** Answered
   2026-12-08: the KB, seeded from the transcription. Hexes are part of the description of the
   world state, and the coordinate system will not change. Whether fog of war covers terrain is now
   a visibility question within the KB rather than an ownership question.
2. **Where the baseline physically lives.** Answered by 1: in the KB, with the JSON as its seed
   source. The front end receives map data through the same projection path as other world state.
3. **Hex identity in the contract.** The map JSON stores `x` as the column multiplied by 100, a
   transcription convenience. A contract-level hex reference should probably be a single opaque id
   or a plain `{column, row}` pair rather than inheriting that artifact.
4. **Does `isSafe` move with the affordances?** "You can perform downtime here" is clearly a rule.
   "This place is dangerous" is closer to a world fact, and may be something players *learn*. The
   two may need separating before either moves.

---

## Amendments

**2026-12-28. Open Question 3, hex identity in the contract, resolved.** A hex is referred to as
`{ column, row }`, whole numbers counted from `0,0` at the top left of the map, columns increasing
eastward and rows southward. The transcription's `x` is `column * 100` and its `y` is `row`; the
import converts, and the multiplied form does not cross the contract. `0,0` is the origin of the
grid, not a hex: the stagger leaves even columns without a row 0 (`data/maps/README.md`).

**2026-12-30. Hex identity across maps. PROPOSED -- needs @benjaminbradley's agreement, since it
changes `packages/contract`.**

Open Question 1 was answered with the note that "the coordinate system will not change". That was
written when the Western Reaches surface was the only map. A second is coming: **Morzomotha**, the
underground world, already described in the Game Master's Guide (p. 176-177).

What the Guide shows:

- Morzomotha is **its own grid**, with its own origin and extent -- 17 columns by 11 rows, against
  the surface's 64 by 75 -- at 1 hex = 6 miles.
- It uses the **same transcription convention**: the map's axes are labelled `0000`-`1600` across
  and `01`-`11` down, so `x` is again the column multiplied by 100 and `y` the row.
- Its hex numbers therefore **collide with surface hex numbers**. Morzomotha's `1004` and a surface
  `1004` are different places with the same coordinates. Every Morzomotha coordinate is also a
  valid surface coordinate.
- The Guide's prose disambiguates with an **`M` prefix** -- `M1004` -- but the map itself numbers
  its hexes plainly. The prefix is how the book writes a Morzomotha hex, not part of the
  coordinate.

**Decision.** A hex reference is `{ column, row }` **within a named map**. Every region belongs to
exactly one map, and a location's hex is read against the map its region belongs to.

The `M` prefix does not cross the contract. It is rendered where people read hexes -- the map
viewer, GM-facing text, the front end -- from the map a location belongs to. This is the same
ruling the 2026-12-28 amendment made for the transcription's `x = column * 100`: a notation
convenience is resolved at the edge, not carried through the model.

**Why not let the region stand in for the map.** `doc/contract/KB-PROJECTIONS.md` already says
Morzomotha "will be a region of its own", and every row on p. 176 names it, so in practice region
would identify the grid. But the mapping is many-to-one -- fifteen surface regions share one grid,
Morzomotha has its own -- so a map cannot be derived from a region without recording the
association anyway. Recording it as a map is the same work, says what is meant, and does not break
the first time a second underground region is drawn.

**A connection between maps is a different kind of connection, and it joins places rather than
hexes.** The Guide marks exits on named locations: `M501 Escape Tunnel` and `M1202 Ralk's Chimney`
carry a dagger for "Exit to Surface". A surface-to-Morzomotha link -- a **descent** -- joins a
location in a surface hex to a location in a Morzomotha hex.

The surface transcription's connections are `river` (25) and `path` (20), both edges between two
hexes of one map -- `data/maps/README.md`: "Connections sit *between* hexes rather than on them,
which is why a fordable river is an edge while a major river is a hex." Morzomotha adds a third of
that shape, `tunnel`: its map is solid rock threaded with passages, and a tunnel records that a
passage runs from one hex into its neighbour. The name is the Guide's own -- its encounter table
for Morzomotha has a "Tunnels" zone. A descent is none of these: it does not sit between two hexes
of one grid, so it cannot be another value of the same shape.

A connection is therefore **discriminated by its type**, the way a location already is:

- `path`, `river` and `tunnel` join two hexes of one map;
- `descent` joins two locations, which may be on different maps.

This is the argument this ADR already made for `LocationKind`: a flat shape with optional fields
"would permit a dungeon with a population", and here it would permit a river between two locations
on different maps. The discriminated union does not. (`descent` replaced the working name `tunnel`,
which went to Morzomotha's passages, where the Guide uses it.)

**Descents are not only seed data.** The Guide shows two exits, and more will be opened during
play. After seeding, the world changes by recording facts, so a descent discovered mid-campaign is an
assertion like any other rather than a re-import. This is the first connection that has to be
recordable outside the transcription, which is a reason to settle its shape in the contract rather
than only in the map file format.

**Open:** whether the two maps' hex scales are comparable. Morzomotha states 1 hex = 6 miles; the
surface transcription states no scale. Travel duration across an exit cannot be derived until both
are known, which is why `travelRules.durationDays` stays a flat campaign setting for now.

---

## References

- `doc/adr/002-application-owned-identity-and-scheduling-state.md` -- the ownership boundary this extends, the test
  applied to the board, and the cross-layer reference rule a positioned location relies on
- `doc/adr/004-fact-model-veracity-and-visibility.md` -- how KB-owned location knowledge is
  recorded and redacted
- `doc/contract/KB-PROJECTIONS.md` -- the ownership table this proposes amending
- `data/maps/README.md` -- the transcription format and the grid's geometry
