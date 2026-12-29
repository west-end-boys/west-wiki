# ADR 007: Downtime Types as Campaign Configuration

**Scope:** Application (campaign configuration; downtime scheduling)
**Status:** Proposed
**Authors:** @deastland0423
**Reviewers:** @benjaminbradley
**Date:** 2026-12-28

---

## Context

`CharacterCommitmentType` is a fixed union in code: `TRAVEL`, `CAROUSING`, `CRAFTING`, `TRAINING`,
`RECOVERY`, `OTHER`, `EXPEDITION`. A commitment carries free-form `activityData` alongside it, with
no statement of what that data should contain.

The operator's list of downtime activities comes from the Player's Guide to the Western Reaches and
will grow. Adding one should be an Administrator edit, not a release.

[ADR 003](003-downtime-commitments-and-availability.md) anticipated this — it already describes
`OTHER` as standing in for "campaign-defined downtime types" — but left the mechanism open. Its
2026-12-21 amendment then split the list in a way that is currently hard-coded: every type uses a
downtime allowance except `TRAVEL`.

Three further facts constrain the answer:

- **`TRAVEL` is not merely a type.** It derives its end date from the campaign's travel duration,
  requires a settlement destination, and moves the character when it ends (#32, #162). That
  behaviour is code.
- **A commitment outlives the configuration that created it.** A character who caroused in
  September still caroused in September after an Administrator renames or withdraws the activity.
- **Commitment type is already a `TEXT` column** in SQLite, not an enum. The storage does not need
  to change; only what the application will accept.

## Decision

### Downtime types are campaign configuration, not game-system data

They join `characterRules`, `downtimeRules` and `travelRules` on `CampaignView`, editable by an
Administrator through the existing campaign-edit route.

This is deliberately *not* the split [app ADR 006](006-campaign-capabilities-and-unlockable-content.md)
requires for classes, where game-system data defines what exists and campaign state decides what is
available. That split earns its complexity because a class's availability is conditional — on
region, on what the campaign has unlocked. A downtime activity has no such condition: the campaign's
list simply *is* the list. Carousing appearing in the Shadowdark rulebook does not make it a
definition the campaign selects from; it makes it a sensible default to seed.

If a conditional downtime activity ever appears — one unlocked by building a settlement, say — that
is the point to revisit this, not before.

### What a type carries

```
id            stable, referenced by commitments, never reused
name          what a player sees
description   one line, in our own words
usesAllowance whether it consumes the campaign's between-expedition allowance
fields        what the player must supply, see below
```

`usesAllowance` replaces the hard-coded "everything except `TRAVEL`" from ADR 003's amendment. The
rule becomes data, and the amendment's reasoning becomes the default for the seeded types.

### `fields` declares what the player must supply, and no more

Each entry is `{ key, label, required }`, and nothing else. A crafting activity declares a `what`
field; the application renders an input for it and rejects a request that omits a required one. The
values land in `activityData` under those keys, exactly as today.

This is deliberately not a schema language. Types, formats, enumerations and conditionals all have
obvious next requests, and each one moves validation logic out of code and into configuration an
Administrator can get wrong. A label and a required flag are enough to render a form and refuse an
empty one; anything further should be a code change with a test.

### `TRAVEL` and `EXPEDITION` are reserved, not configurable

Their ids cannot be defined, renamed or withdrawn by configuration, because behaviour hangs off
them: travel's end date, its destination validation, and the arrival that moves the character;
expedition's exclusion from downtime entirely.

The boundary this draws is worth stating plainly: **configuration can add an activity that occupies
time, not one that changes the world.** An activity that needs to do something when it ends needs
code, and therefore an ADR of its own.

### Types are withdrawn, never deleted

Withdrawing a type removes it from the scheduling picker and leaves every existing commitment
intact and readable. There is no deletion, so there is no cascade to decide and no orphaned
commitment to repair.

A commitment stores its `typeId` and nothing else about the type. Its name and description are
looked up for display and may legitimately change; what the character did does not.

### Validity is checked when scheduling, never when reading

A request to schedule an unknown or withdrawn type is refused with `DOMAIN_VALIDATION_FAILED`.
Reading a commitment whose type has since been withdrawn succeeds and shows the type's current
name. A read must never fail because configuration moved underneath it.

### Migration

The five existing downtime types are seeded as configured types with their current ids, so stored
rows keep their meaning and no data migration is needed. `CharacterCommitmentType` stops being a
closed union over downtime types and becomes `"TRAVEL" | "EXPEDITION" | string`, with the string
validated against the campaign's configuration at the point of scheduling.

## Consequences

- An Administrator adds a downtime activity without a release, which is the point.
- Validation moves from the type system to a runtime check against configuration. The compiler stops
  catching a mistyped activity name, so the scheduling path needs a test that a bad type is refused.
- Two kinds of activity now exist: configured ones that merely occupy time, and reserved ones with
  behaviour. A reader of `DowntimeService` must be able to tell which is which, so the reserved ids
  belong in one named place rather than scattered as string comparisons.
- The front end can render a downtime form from configuration instead of a hard-coded list. ADR 003's
  scheduling UI stays out of the MVP until that exists.
- A campaign with no configured types can still schedule travel, and nothing else. That is a correct
  degenerate case, not an error.

## Open Questions

1. **Does a withdrawn type's name still render, or does it show as withdrawn?** Showing the current
   name is simplest. Marking it withdrawn is more honest to a GM auditing a character's history.
2. **Should `OTHER` survive?** It exists because the list was closed. With an open list it is either
   redundant or the useful escape hatch for "something the Administrator has not configured yet".
3. **Per-type duration limits** — a minimum or maximum number of days — are not included here. They
   are plainly configuration if wanted, but no requirement asks for them yet.
