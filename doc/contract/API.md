# API Contract

Status: Draft  
Last updated: December 8, 2026

## Purpose

This document defines the conventions for the HTTP API exposed by `packages/app-be` and its interaction with the event-sourced Knowledge Base (KB).

The KB event log is the source of truth for campaign **world** state. The application backend exposes viewer-safe projections of that state for reads, and explicit domain commands for writes.

The application also owns coordination and configuration records of its own, held as ordinary current-state rows rather than projected from the KB. Which entity belongs to which layer is tabulated in [`KB-PROJECTIONS.md`](KB-PROJECTIONS.md), which is the single source of truth for the split.

See [ADR 001](../adr/001-event-sourced-fact-store.md), [ADR 002](../adr/002-application-owned-identity-and-scheduling-state.md), and [ADR 004](../adr/004-fact-model-veracity-and-visibility.md).

## Contract Philosophy

### Read projections; command meaningful state changes

The API uses a hybrid resource/command style.

Reads use conventional resource-oriented HTTP operations and return current projections derived by the KB.

Examples:

```text
GET /me
GET /campaign
GET /characters
GET /characters/{characterId}
GET /locations
GET /items
GET /character-options
```

`GET /me` answers the caller's own id and tier. The front end cannot show or hide anything by role
without it: a session id says a caller is signed in, not what they may do. It is a display aid only
-- every route still refuses on its own, so a stale or tampered answer hides a button and grants
nothing.

`GET /items` and `GET /character-options` are the two reads that take **no session**. They serve
the game system's reference data -- what a torch costs and how many arrows share a gear slot; the
alignments a character sheet offers in its dropdown -- which is application-owned reference data
rather than world state ([ADR 008](../adr/008-game-system-item-catalog.md)), holds nothing private,
and is the same for every viewer. They are therefore registered ahead of the authentication
middleware, which answers `401` to every other route without a valid session. Neither is a KB
gateway call: the knowledge base does not hold reference data.

`GET /character-options` serves alignments, ancestries and classes -- the values a character sheet
offers in a dropdown. Classes are the **core four only**. The Player's Guide to the Western Reaches
adds regional classes, but those are conditional on where a character starts and what the campaign
has unlocked, so serving them from a definition set with no availability layer in front of it would
offer every player a Sea Wolf. They arrive with the campaign eligibility service; see
[app ADR 006](../app-be/adr/006-campaign-capabilities-and-unlockable-content.md).

A character stores an option's `name`, which is what older free-text records already hold. The `id`
is the stable handle for code that must recognise one particular option.

**Activation requires served options** (#211). A draft may hold any ancestry, class or alignment
while it is being edited, but `POST /characters/{id}/activate` answers `INVALID_GAME_DATA` (422)
when one that is filled in is not among these options, ignoring case and surrounding spaces. The
offending fields are named:

```json
{
  "code": "INVALID_GAME_DATA",
  "message": "Shadowdark character data uses values that are not among the game's options.",
  "details": {
    "gameSystem": "shadowdark",
    "unlistedFields": [{ "field": "class", "value": "Sea Wolf" }]
  }
}
```

An empty field is not reported here; a missing required field is reported as `missingFields`
instead. Campaign-specific options (regional classes) wait on the eligibility service above.

Writes use explicit operations on resources.

Examples:

```text
POST /characters
POST /characters/{characterId}/edit
POST /characters/{characterId}/activate
POST /characters/{characterId}/retire
POST /characters/{characterId}/travel
POST /characters/{characterId}/downtime
```

The convention is:

> Use resource-shaped GETs for current projections and `<resource>/<operation>` commands for changes that produce new KB events.

The application API does not expose arbitrary persistence mutation.

### The KB event log is authoritative for world state

The application backend does not own mutable canonical records for the entities the KB owns. Those are read as projections and changed only by recording facts.

The application *does* own its own coordination and configuration records. These are conventional mutable rows. They have no history requirement, no provenance requirement, and no redaction requirement, and paying the event-sourcing cost for them would buy nothing. Which entity belongs to which layer is tabulated in [`KB-PROJECTIONS.md`](KB-PROJECTIONS.md); [ADR 002](../adr/002-application-owned-identity-and-scheduling-state.md) records why the split falls where it does.

Reads of app-owned records are ordinary authorized queries. The remainder of this section describes reads and writes that cross the KB boundary.

For reads:

1. `app-be` resolves authenticated user and viewer context.
2. `app-be` requests the appropriate projection from the KB.
3. The KB applies redaction and returns only viewer-permitted projected data.
4. `app-be` maps that projection into the HTTP response DTO.

For writes:

1. the caller submits a domain command;
2. `app-be` authenticates and authorizes the caller;
3. `app-be` retrieves current projections needed for validation;
4. `app-be` validates campaign/domain rules;
5. a successful command produces one or more structured event proposals/writes for the KB;
6. the KB appends accepted events rather than mutating prior events;
7. the resulting current state is observed through projections.

Corrections and retractions are events, never in-place changes or deletions.

### Queries and commands are conceptually distinct

Queries ask what is currently true and do not change authoritative state.

Commands express user intent and are validated against authorization, campaign rules, current projected state, and conflicts.

West Wiki does not require a full CQRS framework to preserve this distinction.

### The caller does not control authoritative context

Authenticated identity, campaign membership, permissions, and viewer role are resolved server-side.

A caller must not be able to declare that it is a GM, Administrator, character owner, or other privileged actor merely by supplying fields in a request body.

Ordinary player requests must not directly assign authoritative values such as lifecycle status, current location, commitments, expedition participation, ownership, or derived availability. Those values change only through validated commands that result in KB events, or explicit audited GM/Administrator override commands.

### Player-managed character edits are still events

Even apparently ordinary character edits such as name, description, ability scores, or other `gameData` changes are not mutable PATCH operations against a stored Character row.

The HTTP API may offer an ergonomic command such as:

```text
POST /characters/{characterId}/edit
```

but the backend treats that request as a proposed correction/new fact and records the accepted change through the KB event model.

The request's `gameData` is a JSON Merge Patch naming only the fields being changed, and the request carries the character's version as `expectedVersion`. If the character has changed since that version, the command is rejected with `KB_CONFLICT` (409) rather than overwriting the change. See [ADR 006](../adr/006-kb-app-wire-contract.md).

### The LLM uses the same domain operations as conventional UI

Natural language is an input adapter, not a privileged control plane.

For example:

> Tordek starts crafting armor next Tuesday.

must ultimately resolve to the same structured downtime command that a conventional form submits.

The LLM does not receive unrestricted KB or database write access.

### Domain failures are normal API outcomes

Expected rule failures use stable machine-readable error codes and useful human-readable messages.

Examples include roster-limit reached, commitment conflict, invalid starting location, character not eligible, and downtime allowance exhausted.

Server or KB faults are distinct from expected domain rejection.

### API DTOs are projections, not persistence entities

Contract types are designed for client use cases. They represent current viewer-safe projections and command inputs/results, not raw KB events or database structures.

Raw KB event shapes do not leak through the public application API unless a dedicated history/provenance use case explicitly requires them.

### Knowledge redaction occurs in the KB; access control is the app's own job

These are two mechanisms and the difference matters.

**Redaction** is the KB resolving a viewer-specific projection out of a fact history. Viewer context is part of every relevant KB read, and GM-only world knowledge is filtered by the KB before it reaches `app-be` or the frontend. Under [ADR 004](../adr/004-fact-model-veracity-and-visibility.md) an entry is fully visible to a viewer, visible in effect with its detail and provenance redacted, or hidden from that viewer entirely; which applies is decided per entry within the limits its fact type sets.

**Access control** is `app-be` filtering its own current-state rows by the caller's role tier -- not returning a `GM_ONLY` adventure opportunity to a player. That is an ordinary authorization check on a query, and it is the application's responsibility for the eight entities it owns.

Viewer roles are the tiers defined in [ADR 004 (app)](../app-be/adr/004-role-based-permission-tiers.md): `ANONYMOUS` < `PLAYER` < `GM` < `ADMINISTRATOR`. A protected read or command declares the minimum tier it requires.

Client-side filtering is never a security boundary in either layer.

## Contract Locations

Two contracts exist and they are not the same thing.

**The application HTTP contract** -- what `app-fe` and other clients call -- currently lives under `packages/app-be`:

- TypeScript contract types: `packages/app-be/src/index.ts`
- OpenAPI description: not yet written.

**The KB/app boundary** is a separate contract concern. Its types are in `packages/contract`. `app-be` reaches the KB through `packages/app-be/src/kb/knowledge-base-gateway.ts`, whose methods do not build contract batches yet (#59). Entity ownership and the shape of the projections the KB provides to `app-be` are documented in [`doc/contract/KB-PROJECTIONS.md`](KB-PROJECTIONS.md), and the operations `app-be` calls in [`doc/contract/KB-API.md`](KB-API.md).

## Initial Slice

The first slice proves campaign and character management through the event-sourced KB.

It should allow a player to:

1. read current Campaign configuration;
2. list owned Character projections;
3. read a Character projection;
4. create a draft character through a command/event;
5. edit player-managed character data through a command/event;
6. list permitted starting Location projections;
7. activate a draft character through a validated command/event;
8. query date-specific derived availability;
9. retire a character through a validated command/event.

### Initial endpoints

```text
GET  /campaign
GET  /characters
POST /characters
GET  /characters/{characterId}
POST /characters/{characterId}/edit
GET  /locations?startingLocation=true
POST /characters/{characterId}/activate
GET  /characters/{characterId}/availability?date=YYYY-MM-DD
POST /characters/{characterId}/retire
```

`GET /campaign` returns application-owned configuration, not a KB projection. It appears in this slice because character validation depends on it.

### Campaign configuration

```text
POST /campaign/edit
```

An Administrator changes campaign settings; anyone else gets `FORBIDDEN`. The body is partial, and
`characterRules` and `downtimeRules` merge field by field:

```json
{
  "name": "The Western Reaches",
  "characterRules": { "maxRosterSize": 4, "startingLocationIds": ["marins-hold", "reme"] },
  "downtimeRules": { "maxActivitiesBetweenExpeditions": 1 }
}
```

The response is the updated Campaign. Editable: `name`; `characterRules.maxRosterSize` (a whole
number, at least 1), `activationPolicy` and `startingLocationIds` (each known to the KB, none
repeated); `downtimeRules.maxActivitiesBetweenExpeditions` (a whole number, at least 0) and
`downtimeRules.types`.

`downtimeRules.types` is sent **whole**, not merged: a list has no stable key to patch against, and
withdrawing a type is an edit to the list rather than a deletion. Each entry needs an `id` and a
`name`; `usesAllowance` defaults to true, `withdrawn` to false, and `fields` to none. `TRAVEL` and
`EXPEDITION` are reserved ids and are refused, as are a repeated id and a field with no key
([app ADR 007](../app-be/adr/007-downtime-types-as-campaign-configuration.md)). `id`,
`gameSystem` and `timezone` are not editable: the campaign's day boundaries are measured in its
timezone. A refused edit -- `DOMAIN_VALIDATION_FAILED`, naming the field, or
`INVALID_STARTING_LOCATION` -- changes nothing. Lowering the roster limit deactivates no one; it
only blocks new activations.

### Announcements

```text
POST /announcements
```

A GM or Administrator emails campaign members; anyone else gets `FORBIDDEN`.

```json
{ "subject": "Session on Friday", "body": "The ford is flooded.", "audience": "ALL" }
```

`ALL` -- every active member, the sender included -- is the only audience for now; suspended members
are skipped. Subject and body must be non-empty, at most 200 and 20,000 characters. A refused request
(`DOMAIN_VALIDATION_FAILED`, naming the field) sends nothing.

The response reports delivery: `{ "sent": 3, "failed": ["ann@example.com"] }`. One failed delivery
does not stop the rest, and every failure is listed.

A character has a `Location` once active, and every `Location` carries its `regionId` (`doc/contract/KB-PROJECTIONS.md`, Region). `GET /regions` lists the regions, `{ id, name }`, to any campaign member, so a client can name a location's region.

## Initial Shared Types

The executable app contract should define at least:

- stable IDs for Campaign, User, Character, Location, and Commitment;
- ISO local-date representation, interpreted in the campaign's configured timezone -- see Time below;
- Character lifecycle states;
- Character and Location projection DTOs;
- a Campaign configuration DTO -- app-owned, not a KB projection;
- character create/edit command requests;
- activation command request/result;
- retirement command request/result;
- downtime schedule and cancel command request/result;
- login and account-creation request/result;
- availability result and reason codes;
- standard API/domain error shape.

## Downtime Commands

Downtime semantics are defined in [ADR 003 (app)](../app-be/adr/003-downtime-commitments-and-availability.md) and [`doc/app-be/SPECS.md`](../app-be/SPECS.md). Commitments are application-owned records; these commands write no KB events.

```text
POST /characters/{characterId}/downtime
POST /characters/{characterId}/commitments/{commitmentId}/cancel
```

`POST /characters/{characterId}/downtime` schedules a downtime activity for an owned `ACTIVE` character. The body is a `ScheduleDowntimeRequest`: `type` (a downtime type -- never `EXPEDITION`), `startDate` and `endDate` as `LocalDate`, and optional `description` and `activityData`. `TRAVEL` requires `activityData.destinationLocationId` naming a known location. The commitment is created `SCHEDULED` and reserves its dates immediately. Returns `201` with the `CharacterCommitment`.

`POST /characters/{characterId}/commitments/{commitmentId}/cancel` cancels a `SCHEDULED` downtime commitment belonging to an owned character. Returns `200` with the commitment, now `CANCELLED`. Expedition commitments cannot be cancelled through this command.

Expected rejections:

- `FORBIDDEN` (403) -- the caller does not own the character;
- `NOT_FOUND` (404) -- unknown character, or a commitment that does not belong to it;
- `INVALID_REQUEST` (400) -- not a downtime type, malformed or inverted dates, or travel with no destination;
- `CHARACTER_NOT_ELIGIBLE` (422) -- the character is not `ACTIVE`;
- `INVALID_LOCATION` (422) -- the travel destination is unknown;
- `COMMITMENT_CONFLICT` (409) -- the dates overlap an existing blocking commitment, named in `details.commitmentId`;
- `DOMAIN_VALIDATION_FAILED` (422) -- cancelling a commitment that is not `SCHEDULED`, or an expedition commitment.

## Lifecycle Override

```text
POST /characters/{characterId}/lifecycle-override
```

GM or higher. The body is a `LifecycleOverrideRequest`: `lifecycleStatus` -- `MISSING`, `DEAD`, or `ARCHIVED` -- and an optional `reason`. Returns `200` with a `CharacterCommandResult`. The reason is recorded in the KB as GM-only detail ([ADR 006](../adr/006-kb-app-wire-contract.md)), so the player sees the new status but not why.

Expected rejections:

- `FORBIDDEN` (403) -- the caller is below GM;
- `NOT_FOUND` (404) -- unknown character;
- `INVALID_REQUEST` (400) -- any other target status;
- `DOMAIN_VALIDATION_FAILED` (422) -- the character is already in that state, or a `MISSING` target for a character with no location.

## Authentication and Accounts

```text
POST /auth/login
POST /accounts
GET  /members
POST /members/{userId}/password
POST /account/password
```

**Password rule.** A new password -- at account creation, at a password change, and for the
production server's first Administrator -- must be at least 12 characters. There are no
composition rules. A shorter one is `INVALID_REQUEST` (400) with `details: { field, minLength: 12 }`.
Existing passwords are not re-checked at login.

`POST /auth/login` takes a `LoginRequest` (`email`, `password`) and returns `200` with a `LoginResult` (`sessionId`, `userId`). Bad credentials are `INVALID_CREDENTIALS` (401).

Every other route currently requires `Authorization: Bearer <sessionId>` and an active campaign membership. A missing or unknown session is `UNAUTHENTICATED` (401); a non-member or suspended member is `FORBIDDEN` (403). Reads for viewers with no membership -- the `ANONYMOUS` tier -- are agreed (see [ADR 004 (app)](../app-be/adr/004-role-based-permission-tiers.md) Amendments) but no route serving them is specified yet.

`POST /accounts` creates a user and their campaign membership. It is Administrator-only and is the interim account-creation path of [ADR 005 (app)](../app-be/adr/005-email-and-password-authentication.md). The body is a `CreateAccountRequest` (`email`, `password`, `role`); returns `201` with a `CreateAccountResult` (`user`, `membership`). A `role` other than `PLAYER`, `GM` or `ADMINISTRATOR`, an `email` without `@`, or a `password` that breaks the password rule is `INVALID_REQUEST` (400) with the field in `details.field`; an email already in use is `INVALID_REQUEST` too. No email is actually sent yet: the welcome message goes to an in-memory gateway, so the Administrator passes the login on themselves.

`GET /members` lists every membership of the campaign, whatever its status, as `MemberView`s (`userId`, `email`, `role`, `status`): Administrators first, then GMs, then Players, each by email. It is Administrator-only; anyone else gets `FORBIDDEN`. It never carries a password hash.

`POST /members/{userId}/password` lets an Administrator set another member's password, for a
member who has forgotten theirs. The body is `{ "newPassword": "..." }`, which must meet the
password rule. It answers `204`, and **every session of that member ends**. Someone who is not a
member is `NOT_FOUND`. The caller's own id is `INVALID_REQUEST` (`details.field: "userId"`): an
Administrator changes their own password through `POST /account/password`, which checks the
current one. Anyone below Administrator gets `FORBIDDEN`. As with account creation, no email is
sent; the Administrator passes the password on.

`POST /account/password` lets any signed-in member replace their own password. The body is a
`ChangePasswordRequest` (`currentPassword`, `newPassword`). A wrong `currentPassword` is
`INVALID_CREDENTIALS` (401) and changes nothing; a `newPassword` that breaks the password rule is
`INVALID_REQUEST`. On success **every session the user had ends**, including the one that made the
request, and the response is a `ChangePasswordResult` (`sessionId`) carrying a fresh session for the
caller to use from then on.

## Time

Campaign dates are interpreted in the campaign's configured timezone (`Campaign.timezone`), not the server's and not the caller's. That timezone decides when a day boundary falls, and therefore when a scheduled commitment becomes active, when an active one completes, and which day an availability query is asking about.

`LocalDate` values on the wire are timezone-free `YYYY-MM-DD`. Resolving one to an instant is always done against the campaign timezone.

## Error Semantics

Initial HTTP conventions:

- `200` - successful read or command returning a representation;
- `201` - successful creation command;
- `400` - malformed request or syntactic validation failure;
- `401` - unauthenticated;
- `403` - authenticated but unauthorized;
- `404` - requested resource not visible/found;
- `409` - valid request rejected because current projected state conflicts with the requested command;
- `422` - request is structurally valid but fails other domain validation;
- `500` - unexpected application or KB failure.

Expected command rejection returns a stable `ApiError` body.

## Versioning

No HTTP API version prefix is required for the initial monorepo implementation. Introduce explicit versioning when separately deployed consumers or independent release schedules require compatibility management.
