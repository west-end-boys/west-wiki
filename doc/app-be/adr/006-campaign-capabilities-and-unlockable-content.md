# ADR 006: Campaign Capabilities and Unlockable Content

Status: Accepted  
Date: December 7, 2026

## Context

West Wiki needs to support game-system content whose availability changes by campaign, region, discovery, and future settlement development.

Shadowdark's four core classes — Fighter, Priest, Thief, and Wizard — are broadly available. The Western Reaches campaign adds many more classes through regional source material. Historically, these appeared in regional zines:

- The Gloaming: Warlock, Witch, Knight of St. Ydris
- Djurum Desert: Pit Fighter, Ras-Godai, Desert Rider
- Isles of Andrik: Sea Wolf, Seer
- Later material adds Tal-Yool, City of Masks, Underdark, and additional classes

The Player's Guide to the Western Reaches compiles these regional sources into one campaign ruleset.

Some non-core classes may be appropriate only for characters beginning in particular regions or locations. More importantly, the campaign may eventually allow players to unlock classes through play.

A future settlement/base-building subsystem is also expected. Players may improve their home settlement with facilities that unlock or improve options such as character classes, downtime activities, crafting, hirelings, ships, spell training, or other campaign capabilities.

If availability is stored as a fixed boolean on a class definition, or if regional restrictions are hard-coded inside the Shadowdark character validator, those future systems would require awkward exceptions and create an architectural dead end.

## Decision

### Definitions describe what exists; campaign state determines what is available

Game-system definitions and campaign availability are separate concepts.

A class definition describes the class itself: its identity, name, source, rules, and other intrinsic properties.

It must not own mutable campaign availability such as:

```ts
classDefinition.available = true;
```

Similarly, the Shadowdark character-data validator is responsible for deciding whether a character is structurally valid for the Shadowdark game system. It is not responsible for deciding whether a class is currently selectable in a particular campaign.

### Core and campaign-specific content

The four core Shadowdark classes are expected to be available in every normal Western Reaches starting context:

- Fighter
- Priest
- Thief
- Wizard

Campaign-specific classes may be subject to campaign-defined eligibility rules.

For example, the Western Reaches campaign might initially permit Sea Wolf and Seer only for characters starting in the Isles of Andrik. Such a restriction is campaign policy, not an intrinsic rule of the Sea Wolf or Seer class definition.

A future campaign using the same class definition may apply different rules.

### Availability is derived from campaign state

Class eligibility should eventually be resolved by a campaign-level eligibility or capability service.

Possible sources of availability include:

- starting region or location;
- discovery of a region, culture, trainer, faction, shrine, school, or other world feature;
- campaign flags or accepted world events;
- faction standing;
- settlement facilities or facility levels;
- other campaign-specific prerequisites.

The system should be able to answer questions such as:

> Is Sea Wolf currently available to this player for a character starting at this location?

without changing the Sea Wolf definition itself.

### Unlocks are a general capability mechanism

The future unlock system should not be limited to classes.

The same architectural mechanism should be capable of governing campaign capabilities such as:

- character classes;
- downtime activities;
- crafting recipes;
- training options;
- spell access;
- hirelings and retainers;
- special equipment;
- ships and other transport;
- faction services;
- settlement facilities and upgrades;
- other player-facing options.

This does not require implementing a generic unlock engine now. It establishes the boundary future implementations should preserve.

### Settlement development may create capabilities

A future base-building or settlement-development subsystem may allow players to improve their home settlement.

Facilities can become another source of campaign capability.

Examples might include:

- a training yard enabling advanced martial training;
- a temple enabling religious services or character options;
- a harbor enabling ships, sea travel, or maritime character options;
- a magical school enabling spell training;
- a specialist trainer unlocking a campaign-specific class.

Exact facility rules are intentionally deferred.

### Event-sourced compatibility

Where an unlock represents something learned, discovered, built, restored, allied with, or otherwise changed in the campaign world, the authoritative cause should be represented as accepted campaign/world facts or events.

Examples might include:

```text
NORD_ENCLAVE_DISCOVERED
HARBOR_REBUILT
SEER_TEMPLE_RESTORED
FACTION_ALLIANCE_FORMED
```

The current set of available capabilities can then be derived as a projection of those facts plus application-owned campaign configuration.

The exact event vocabulary is deferred.

## Near-Term Guidance

For the current Milestone 1 character-activation work:

1. The Shadowdark validator may require a class field when the character's level requires one.
2. It should not hard-code the Western Reaches class list.
3. It should not hard-code region-specific class restrictions.
4. Campaign-specific class eligibility should be implemented separately when needed.
5. Avoid introducing fixed availability booleans that would prevent dynamic unlocks later.

## Consequences

- Game-system definitions remain reusable across campaigns.
- Western Reaches can impose regional or narrative restrictions without modifying Shadowdark rules.
- New classes can be introduced from campaign modules without changing the core validator.
- Class unlocks can become a meaningful exploration reward.
- Settlement development can expand player options without requiring a separate one-off architecture for every feature.
- Availability becomes a derived question, so the application will eventually need an explicit eligibility/capability resolution layer.
- Some near-term validation remains intentionally permissive until that campaign eligibility layer exists.

## Campaign Loop Enabled

This separation supports a future West Marches progression loop:

```text
Explore
  ↓
Discover people, places, resources, or knowledge
  ↓
Bring discoveries and treasure home
  ↓
Develop the settlement or form new relationships
  ↓
Unlock new campaign capabilities
  ↓
Create new characters or pursue new expedition options
  ↓
Explore farther
```

## Guiding Principle

**Definitions describe what exists; campaign state determines what is available.**
