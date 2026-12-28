# ADR 008: The Game-System Item Catalog

**Scope:** System-wide (entity ownership; what character gear records carry across the boundary)
**Status:** Proposed
**Authors:** @deastland0423
**Reviewers:** @benjaminbradley
**Date:** 2026-12-27

---

## Context

The character sheet records gear as free text, one item per line. Shadowdark treats gear as a
resource, though. A character carries as many items as their Strength or 10, whichever is higher.
Fighters add their Constitution modifier through Hauler. Most items fill one gear slot, and bulky
ones fill more: chainmail 2, plate 3, greatswords 2. Some share a slot (20 arrows, 3 rations, 10
iron spikes), and the first backpack and first 100 coins are free (Shadowdark RPG pp. 33–37). A
free-text list can't count slots, so the sheet can't tell a player they are over capacity.

Counting slots needs data about kinds of items: what each costs, how many slots it fills, how many
share a slot. That raises an ownership question the existing ADRs don't answer. Characters are
KB-owned world state ([ADR 002](002-application-owned-identity-and-scheduling-state.md)), so is the data about the items
they carry KB-owned too?

Applying the test from [ADR 002](002-application-owned-identity-and-scheduling-state.md), *does this
need history, provenance, and redaction?*, separates two things that "item" can mean:

- **An item type**, e.g. "a torch costs 5 sp and fills one slot." This is game-system rules data.
  It has no history worth keeping, no provenance beyond the rulebook, and nothing to redact.
- **A specific item in the world**, e.g. the sword recovered from a Myre barrow, its previous
  owners, the curse nobody has noticed yet. That needs all three.

---

## Decision

### The catalog of item types is application-owned reference data

The application owns a catalog of item types per game system. It is rules data, the same kind as
the campaign's downtime activity types (#112), not world state. The KB does not hold it, and the
KB gateway carries no catalog operations.

### Its first home is a checked-in data file

The Shadowdark core catalog lives in `data/game-systems/shadowdark/items.json`, much as the map
lives in `data/maps/`. The core list changes rarely and reviews well as a diff. The application
back end loads it and serves it to the front end. Campaign-specific additions (house-rule items)
are a later extension. They would be application records layered over the core file, not edits
to it.

Each entry carries mechanics: name, category (gear, armor, weapon, kit), cost, slots filled, how
many share a slot, whether the first one is free, and the armor, weapon or kit details that apply.
Descriptions are short and written in our own words, because the licence does not permit copying
them -- see *Reproducing rulebook text* below.

### Reproducing rulebook text

The **Shadowdark RPG Third-Party License V1.1**, clause 2, permits using the game's rules and
mechanics freely, and the names of its beings, locations, spells and items. It forbids using the
game's art, and it forbids verbatim text with one carve-out:

> You may not print verbatim passages of text (no matter the length) from the game, with the
> exception of monsters, spells, and magic items.

That carve-out decides every case, in three groups:

| What | May we reproduce it |
|---|---|
| Names, costs, slot counts, damage dice, any other mechanic | Yes -- clause 2 permits rules and mechanics outright. A greatsword filling two slots at 12 gp is not a *passage of text*. |
| Spell text, monster entries, magic-item entries | Yes -- each is named in the carve-out. |
| Equipment descriptions, talent-table rows, class and ancestry features | **No.** A torch is not a magic item, and a talent table is not a spell. |

So the catalog's descriptions are ours, written from the mechanics rather than copied. The same
rule reaches past this ADR: a character importer may carry a spell's own text, but must reduce a
talent to its name and the player's choice rather than storing the table row it came from.

Clause 4 obliges every publication to carry an attribution notice. It is in `README.md`.

### A character's gear is self-contained

A character's gear stays part of the character's game data, which is KB-owned. Each carried item
records the name, quantity and slots it needs to be counted, plus an optional reference to the
catalog entry it came from. It is a copy, not a pointer. Consequences:

- A character record means the same thing if the catalog is later corrected or extended.
- The KB never needs to resolve a catalog reference, so the catalog stays out of the contract.
- Custom items that match no catalog entry are ordinary gear entries with no reference.

### Specific items in the world are out of scope

Unique and magic items with their own history are world knowledge, and they belong to the KB when
the campaign needs them. This ADR does not model them. When it does, such an item can still be
carried as a gear entry. Its catalog reference is simply absent, or it refers to a KB entity
instead.

---

## Consequences

- The sheet can count slots, offer items from a picker, and warn when a character is over
  capacity. Warn, not block: magic items and GM rulings bend the rules.
- Gear entries carry some duplicated data (an item's slot cost lives in both the catalog and every
  character carrying it). That is the price of a self-contained character record.
- A second game system adds its own catalog file. Nothing in the catalog is Shadowdark-specific
  except its contents and the armor and weapon details.
- Existing drafts that record gear as plain lines still load. Each line reads as a one-slot item.

## Open Questions

1. Should campaign house-rule items be shared across campaigns that use the same game system, or
   belong to each campaign? This doesn't block the core catalog.
