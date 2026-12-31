# Campaign Maps

Hex data transcribed from the painted campaign posters. One JSON file per map;
`western-reaches-surface.json` is the surface world.

The full-resolution poster art is deliberately not tracked here - see the
`.gitignore` entry for why. The JSON is the authoritative machine-readable
form of the transcription, and the seed the knowledge base is loaded from -
see [Where this is going](#where-this-is-going).

---

## Coordinate system

`x` is the column multiplied by 100; `y` is the row. The surface map is 64
columns (`x` 0-6300) by 75 rows (`y` 0-74).

Each map file is its own grid: a map's `hexes` **are** its grid, and the tools
work out its size from them (`tools/map-import.ts` refuses a hex the file does
not list). The one thing a map must declare is its stagger, as
`map.raisedColumns` - see below.

### The grid is staggered

Columns are offset by half a hex. On the surface **an even column sits half a
hex higher than an odd column at the same `y`**. Writing the physical latitude of a hex as
`lat`:

```
lat = y - 0.5   for even columns
lat = y         for odd columns
```

Two consequences, both present in the data and both correct:

- **even columns have no `y = 0`** - it would fall above the map edge
- **odd columns have no `y = 74`** - it would fall below it

So every column holds 74 hexes and the complete map is
`64 x 75 - 32 - 32 = 4736` hexes. A count other than that means hexes are
missing or spare.

**Morzomotha is staggered the other way** (Game Master's Guide p. 177): its
**odd** columns sit half a hex higher, and its rows start at 1. Its 17 columns
(`x` 0-1600) run rows 1-11 in odd columns and rows 1-10 in even ones, so
`8 x 11 + 9 x 10 = 178` hexes. Its file says so with
`"map": { ..., "raisedColumns": "odd" }`; a map without the field is
staggered like the surface (`"even"`). Every tool takes the stagger from there -
`latOf`, `centre`, `neighbours` and `edgeNeighbours` in
`tools/map-viewer/geometry.js` all accept it (#219).

### Adjacency

Because of the stagger, a hex's six neighbours depend on whether its column is
raised. On the surface (even columns raised):

```
odd  column (c, r):  (c, r-1) (c, r+1) (c-1, r)   (c-1, r+1) (c+1, r)   (c+1, r+1)
even column (c, r):  (c, r-1) (c, r+1) (c-1, r-1) (c-1, r)   (c+1, r-1) (c+1, r)
```

On Morzomotha the two rules swap: its even columns take the first line and its
odd columns the second.

Using the wrong parity rule silently produces plausible-looking but wrong
results, so prefer the helper in `tools/map-import.ts` over rewriting this.

### Hex reference shorthand

In conversation and in correction files a hex is written as column followed by
a **two-digit** row:

| ref | means |
|---|---|
| `868` | column 8, row 68 |
| `304` | column 3, row 4 - note the padded row |
| `24` | column 0, row 24 |
| `6374` | column 63, row 74 |

The row is always two digits, so `34` is column 0 row 34, never column 3
row 4.

### A straight coastline looks checkered

An east-west feature at a single physical latitude is sampled by odd columns at
one `y` and by even columns at the next, so in row-index space it alternates
between consecutive columns. **Alternation along a row is the expected
appearance of a straight horizontal boundary**, not evidence of a
transcription error. Treat a checkerboard run as a question, never as a bug.

---

## Terrain

One value per hex. **[`terrain-types.json`](terrain-types.json) is the source of truth for the
vocabulary** - this table is prose about it, and `tools/map-viewer/terrain.test.js` asserts the two
agree, so neither can drift from the other the way they did before it existed.

**To add a terrain type:** add an entry to `terrain-types.json`, then add its row here. That is the
whole procedure. `tools/map-import.ts` refuses a terrain value the registry does not declare, so a
new type and a typo can no longer look alike.

| terrain | surface | notes |
|---|---|---|
| `ocean` | water | open sea south of the arctic line. Also still carries inland water not yet retyped - see below |
| `arctic sea` | water | frozen sea. The arctic line is `y <= 20`; everything south is `ocean` |
| `lake` | water | inland water, with no connection to the open sea |
| `river` | water | a **major** waterway filling the whole hex - impassable without aid |
| `grassland` | land | |
| `forest` | land | |
| `jungle` | land | |
| `swamp` | land | |
| `desert` | land | |
| `salt flat` | land | |
| `canyon` | land | |
| `mountain` | land | |
| `volcano` | land | ringed by `lava` in places |
| `lava` | land | |
| `deep tunnels` | land | Morzomotha: passages through the rock. Where a party can go is the `tunnel` connections, not the terrain (the Guide's Tunnels encounter zone) |
| `cavern` | land | Morzomotha: a large open cave filling much of the hex (the Caves encounter zone) |
| `UNKNOWN` | unknown | terrain not yet transcribed, or hidden beneath a map symbol |

`surface` is the intrinsic land/water classification, which the arctic-sea rule and the
lake-vs-ocean distinction below both depend on. It is a property of the landform.

**Travel cost and terrain difficulty are deliberately not in the registry.**
[ADR 005](../../doc/adr/005-map-data-ownership-and-location-taxonomy.md) classifies what the rules
let a character do somewhere as app-owned campaign configuration rather than world data, so travel
rules key off these ids from the application side. A difficulty column here would put a rules
number in a world-data record.

### Colours are mimetic, and new ones are measured

Terrain colours imitate the thing - water blue, forest green - so the map reads as a map rather
than as a categorical chart. Three blues for water and three greens for vegetation are therefore
deliberate, and the categorical separation gates do not apply to the scheme as a whole.

What does apply is that a **new** type must not be confusable with one already on the map, so new
colours are measured rather than eyeballed. The existing palette's closest pair is `forest`/`swamp`
at ΔE 5.8 normal-vision and 2.0 under simulated CVD, and 11 of its 78 pairs fall below the
categorical floor of 15 - that is the bar a new colour has to clear, not the gates themselves.

- `salt flat` `#f7f3e8` - nearest neighbour `arctic sea`, ΔE 13.5 normal / 11.8 CVD. The two are
  also latitude-disjoint: arctic sea is `y <= 20` and salt flats are desert.
- `canyon` `#c98f6b` - nearest `mountain` at ΔE 10.0 normal, `grassland` at 6.2 CVD. Sandstone
  rather than the obvious terracotta: every red-brown candidate collided with `lava` under CVD, at
  worst ΔE 0.2, which a protanope would see as the same colour.
- `deep tunnels` `#4b4652` and `cavern` `#bcb3a6` - Morzomotha's underground types (#219), dark
  slate and pale stone. Measured with CIEDE2000 and Machado CVD simulation, a different metric from
  the figures above, so judged against the existing worst pair in the same metric (`forest`/`swamp`,
  9.4 normal / 2.4 CVD): `deep tunnels` is nearest `volcano` at 19.6 normal and `jungle` at 16.5 CVD;
  `cavern` is nearest `mountain` at 14.0 normal and `desert` at 11.4 CVD.

### `UNKNOWN` carries two distinct meanings

Both are legitimate and neither should be guessed at:

- a hex in an area not yet transcribed
- a hex whose terrain is **hidden on the poster** by the symbol drawn over it,
  typically a village or a keyed location. The terrain under such a symbol is
  not recoverable from the art, so `UNKNOWN` records "land, type unknown"
  rather than inventing a plausible value

### Inland water is mid-retype

`lake` exists and 43 hexes carry it, but the retyping is **not finished**. A flood fill over
`ocean` and `arctic sea` hexes, seeded from the map border, currently leaves **75 sea-typed hexes
in 21 disconnected bodies** - sizes 26, 14, 7, 6, 6 and sixteen single hexes, the largest around
col 44 / row 65.

Those are candidates, not confirmed lakes. A body can be cut off from the fill and still be
genuine sea: one hex of `river` across a strait disconnects everything behind it. So "is this hex
connected to the open sea" remains a topological question that wants a look at the poster, not a
retype that can be inferred from the data alone.

The arctic rule interacts with this: it applies to **open sea only**. A
mountain lake at `y = 8` is a lake, not arctic sea, so latitude alone must not
be used to retype water.

---

## Rivers are modelled two ways, deliberately

These are different things with different consequences for travel, and both
are correct:

| representation | meaning |
|---|---|
| `terrain: "river"` on a hex | **major** waterway. Cannot be crossed without aid |
| entry in `connections` with `type: "river"` | **smaller** river. Fordable, and navigable by boat |

Code that reads only one of them will miss the other. When adding travel or
expedition-eligibility logic, handle both.

**They share a name because they are one thing at two scales.** Both put the
party in the same encounter zone, **Water** - and so does a `lake`, since the
zone is water of any kind rather than rivers specifically. That grouping is
already in this repository: it is exactly the terrain types marked
`surface: "water"` in `terrain-types.json`.

Renaming the connection would put this file out of step with the vocabulary
used at the table, for a collision that cannot actually happen: `terrain` is a
property of a hex and `type` is a property of a connection.

Note that the zones are **not** a second name for the terrain list. The
Sablewood's `Coast` is not a terrain at all - no hex carries it, and it would
have to be derived, presumably as a land hex bordering the sea. And the zones
differ by region, so there is no one global list of them.

---

## Regions

`regions` declares each region's `id` and `name`; every hex carries a
`regionId` referencing one of them, or `UNKNOWN` where not yet assigned.

- A region **spans both land and water**. `The Last Sea` is open ocean
  including its islands; `Bastion Mountains` reaches into its coastal waters.
  So a region's name does not constrain the terrain of its hexes.
- Conversely, region and terrain **cross-check each other**: water typed inside
  a land region, or land typed inside open sea, is worth a second look. This
  catches first-pass terrain errors that are invisible in isolation.
- Every `regionId` must appear in `regions`. `tools/map-import.ts` rejects an
  undeclared id rather than writing a dangling reference.

---

## Connections

Edges between two hexes, with a `type` of `river` (see above), `path`, or -
on Morzomotha - `tunnel`.
Connections sit *between* hexes rather than on them, which is why a fordable
river is an edge while a major river is a hex.

The two hexes are **adjacent**: an edge spans exactly one boundary. `A-B` and
`B-A` are the same edge, not two.

### What a connection means in play

Moving from one hex to another normally uses the terrain of the hex being
**entered** - for encounter rolls, travel time and the rest.

**Travelling along a connection is the exception**: the connection governs
instead of the terrain, representing the easier going of a road or a boat. So
a connection is a travel affordance, not scenery, and both of its types are
one: a way through that is better than crossing the ground.

In the Game Master's Guide this is the **encounter zone** a party is in. Each
region has its own table of them; the Sablewood's (p. 206) has four columns -
Coast, Forest, Path and Water - and a roll there gives a category, which a
second roll turns into a creature.

| what the party is doing | zone |
|---|---|
| in a hex | the zone its terrain belongs to |
| travelling a `path` connection | Path |
| travelling a `river` connection | Water |
| travelling a `tunnel` connection (Morzomotha) | Tunnels |

That is why a new connection type is a game-rules decision as much as a data
one. It needs its own encounter zone and its own answer to "what happens when
a party travels along it".

**On Morzomotha a tunnel is the only way through.** The surface's connections
are shortcuts across ground a party could cross anyway; Morzomotha is solid
rock threaded with passages (p. 177), so a party moves between two hexes only
where a `tunnel` joins them. Every hex there is `deep tunnels` or `cavern`, and
the viewer flags a hex no tunnel reaches. Its encounter table's zones are
Caves, Tunnels and Water.

A link **between** maps - the way down from the surface to Morzomotha - is not
a connection in a map file at all. It is a *descent*, joining two locations, and
belongs to the KB contract (#194, #195).

Draw them in the map viewer (`npm run map:view`, Connections mode: click one
hex, click a neighbour, Assign), or write them by hand in a corrections file
and apply it with `tools/map-import.ts`:

```
[connections]
# one type per line, comma-separated pairs of adjacent hexes
path:  4029-3929, 3929-3830
river: 1204-1205
```

Either route runs the same validation. Connections are only ever added: to
remove or retype one, edit the JSON by hand.

---

## Locations

Settlements, dungeons and other places belong in `locations`, not in `terrain`.
**One array, discriminated by `kind`** - adding a kind means adding an entry to
`LOCATION_KINDS` in [`tools/map-viewer/locations.js`](../../tools/map-viewer/locations.js)
plus a row in the table below, and `locations.test.js` fails if the two
disagree.

| kind | What it is | Scale |
|---|---|---|
| `settlement` | Somewhere a character can perform downtime, shop, and travel to or from - a safe harbour of some scale | required |
| `point-of-interest` | Somewhere to explore, investigate, or raise a call to adventure about | never |

The split is **by affordance, not appearance**, which is what makes it decide
the awkward cases. A hostile orc town looks like a settlement and is a point of
interest, because it offers neither downtime nor shopping. A point of interest
with nothing in it yet is a legitimate state - arguably the most interesting
one in a West Marches campaign, since it may become something.

Scale (`city-state`, `city`, `town`, `village`, largest first) applies only to
settlements, so it lives in that arm rather than as an optional field: a flat
shape would permit a dungeon with a population. The check in `locations.js`
enforces this, since JSON cannot.

```json
{
  "id": "marins-hold",
  "name": "Marin's Hold",
  "kind": "settlement",
  "scale": "village",
  "hex": { "x": 4000, "y": 29 },
  "visibleTo": "ANONYMOUS",
  "isSafe": true,
  "allowsCharacterActivation": true
}
```

`isSafe` and `allowsCharacterActivation` are app-owned affordances, which is why
they sit on the settlement arm only.

### Who can see it

Note before populating it: the map and the locations on it are **KB-owned** per
[ADR 005](../../doc/adr/005-map-data-ownership-and-location-taxonomy.md). This
file is the seed the knowledge base is loaded from, and the `locations` array
is a staging format rather than the canonical record. The `Location` shape is
defined in [`doc/contract/KB-PROJECTIONS.md`](../../doc/contract/KB-PROJECTIONS.md).
What the rules let a character do at a location -- downtime, activating a new
character -- is campaign configuration owned by the application, not map data.

`visibleTo` names the **lowest viewer tier** that may see the place on the map.
The tiers are the ordered hierarchy of
[app-be ADR 004](../../doc/app-be/adr/004-role-based-permission-tiers.md),
spelled as `ViewerRole` in `packages/app-be/src/index.ts`:

| visibleTo | Who sees it |
|---|---|
| `ANONYMOUS` | everyone, including visitors who are not in the campaign |
| `PLAYER` | campaign members and above |
| `GM` | GMs and administrators |
| `ADMINISTRATOR` | administrators only |

It is a **floor, not a match** - a GM-only place is visible to an administrator
for the same reason a GM can do everything a player can. ADR 004 is explicit
that authorization is a rank comparison against a required minimum tier.

**There is no default.** A location with no `visibleTo` is an error rather than
a public one, because defaulting would publish a GM-only place by omission, and
that is the one direction this field must never fail in. For the same reason an
unrecognised tier ranks *above* administrator rather than below anonymous: a
typo conceals, it does not reveal.

**This is not the whole of visibility, and it cannot be.** A rank is
campaign-wide, so it cannot say that one party has found a ruin and another has
not - both are `PLAYER`. That is per-viewer world knowledge, which
[ADR 004](../../doc/adr/004-fact-model-veracity-and-visibility.md) resolves
KB-side, and it is the characteristic West Marches case. The two compose rather
than compete: `visibleTo` decides who may **ever** see a place, and the KB
decides who sees it **yet**.

### Where this is going

[ADR 005](../../doc/adr/005-map-data-ownership-and-location-taxonomy.md)
(accepted 2026-12-08) splits the map three ways. **The baseline board, its
changes through play, and a location's existence, position and what is known
about it are all KB-owned**; the affordances above are app-owned campaign
configuration. So **this file is the KB's seed, not a canonical record** - it is
where the transcription lives while it is being verified against the poster.
Once seeded, terrain, connections, region extents and locations are KB facts,
and edits to this file no longer change the world.

The kinds here are ADR 005's two arms, and the ADR writes them as a
discriminated union destined for `packages/contract`. Applying it is tracked in
#62; until that lands, `packages/app-be`'s `LocationType` enum and
[`doc/contract/KB-PROJECTIONS.md`](../../doc/contract/KB-PROJECTIONS.md) still
carry the two older vocabularies it supersedes. Do not treat either as
authoritative for this file.

---

## Looking at it

`npm run map:view` serves a local browser view of the map for checking the
transcription against the poster - terrain or region colouring, a hover readout
giving each hex's ref, and hatching over everything still `UNKNOWN`. Hexes can
be selected and corrected there; the viewer hands the result to
`tools/map-import.ts` rather than writing the JSON itself, so the validations
below apply unchanged. See `tools/map-viewer/README.md`.

## Editing

Prefer `tools/map-import.ts` over editing the JSON by hand - a 4736-hex file
makes a mistake in the middle of a column effectively invisible. It is a dry
run unless passed `--apply`.

```bash
node tools/map-import.ts --dump-regions 0-8   # current state, as runs
node tools/map-import.ts corrections.txt      # preview
node tools/map-import.ts corrections.txt --apply
```

Region data compresses heavily - one line per column rather than one entry per
hex - and the importer validates that a column is covered completely, so a
skipped row cannot pass silently:

```
[regions]
0: andrik 1-10, last-sea 11-74
7: andrik 0-10, last-sea 11-39, montmar 40-41, bastion 42-46, tal-yool 47-68, last-sea 69-73

[terrain]
forest:   224, 327, 427
mountain: 323, 424
```

See the header comment in `tools/map-import.ts` for the full format and the
complete list of validations.

### Transcription proceeds column by column, west to east

Columns are verified in order, so at any time there is a boundary with
carefully checked data to the west and crude first-pass data to the east.
First-pass data is recognisable: impoverished terrain vocabulary, missing
islands, and large water areas that later turn out to be land. Current
progress is tracked in the GitHub issues, not here.

### Adding locations from the GM Guide

`tools/hex-key-import.mjs` adds one region's locations from the *Game
Master's Guide to the Western Reaches* Master Hex Key. It needs `pdftotext`
(poppler) on PATH and is a dry run unless passed `--apply`:

```bash
node tools/hex-key-import.mjs --region myre       # list the region's rows
node tools/hex-key-import.mjs --region gloaming \
  --settlement marins-hold --settlement wardenwood \
  --public marins-hold --public wardenwood --apply
```

**Every row is a GM-only point of interest unless you say otherwise.** Name the
settlements with `--settlement` and the places players know from the start
with `--public`. The book's size marker does not decide the kind; read the
place's entry in the regional chapter, since a marked village may be hostile
(see [Locations](#locations)). A new settlement gets `isSafe: true` and
`allowsCharacterActivation: false`; edit the JSON for a starting location.

The dry run also lists rows the map disagrees with on terrain. In The Gloaming
every one was a hex hidden under a location symbol on the poster, and the
guide's Local Hexes section was right. Fix those with `tools/map-import.ts`.
Locations already on the map are never changed, so re-running a region is safe.
Progress, region by region, is tracked in #65.
