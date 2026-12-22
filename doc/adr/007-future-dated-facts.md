# ADR 007: Facts Can Take Effect on a Future Campaign Date

**Scope:** System-wide (KB fact model; contract surface)
**Status:** Proposed
**Authors:** @deastland0423
**Reviewers:** @benjaminbradley
**Date:** 2026-12-21

---

## Context

Some world changes are known before they are true. When a player schedules Tordek's trip from
Marin's Hold to Wardenwood for 10–15 November, it is settled on the 10th that he will be in
Wardenwood from the 16th. The trip is a commitment the application owns
([ADR 002](002-application-owned-identity-and-scheduling-state.md)); where Tordek is, is world
state the KB owns, and the application asserts it (`doc/app-be/SPECS.md`, *Travel Workflow*,
step 6).

Today a fact is true from the moment it is recorded. So the arrival can only be asserted on the
16th, and something has to be running then to do it: either a scheduled job, or a write made
whenever someone next reads about the character. A job is a moving part that must run reliably.
Writing on read turns reads into writes, and leaves every reader that does not come through that
character's request - a map of where everyone is, a GM's view, the KB's own tools - seeing the old
location until someone happens to look.

Both are workarounds for one missing piece: the fact cannot say *when* it becomes true.

[ADR 001](001-event-sourced-fact-store.md) considered and declined a bitemporal relational model.
This ADR does not revisit that choice. It adds one field to an event in the event-sourced store.

## Decision

**A fact assertion may carry an `effectiveFrom` campaign date. Until that date, projections resolve
as though the fact had not been asserted; from that date on, it is in force.**

- **One write, at scheduling.** Travel is asserted once, when it is scheduled: `character.location`
  = the destination, `effectiveFrom` = the day after the trip ends. No job runs at arrival, and no
  read writes anything.
- **Recorded now, true later.** The event is appended immediately, with the time it was recorded,
  like every other event. `effectiveFrom` only decides from which campaign date projections apply
  it. History therefore shows both when the arrival was decided and when it took effect.
- **Absent means now.** An assertion without `effectiveFrom` takes effect when recorded, exactly as
  today. Existing facts and writers are unaffected.
- **Changing course is ordinary retraction.** Cancelling a trip before it arrives retracts the
  future fact ([ADR 001](001-event-sourced-fact-store.md): retraction is an event). Ending travel
  early retracts it and, if the character ends up somewhere, asserts that instead. Nothing new is
  needed for either.
- **Projections are resolved as of a campaign date.** A read resolves the world as of today in the
  campaign's timezone unless it asks for another date. "Where is Tordek on 20 November?" is then
  answerable before the 20th.
- **A future fact is not yet visible as current state.** A player looking at Tordek on the 12th
  sees Marin's Hold. Whether a fact that has not taken effect is shown at all, for example "arriving
  at Wardenwood on the 16th", is governed by the fact's visibility like any other
  ([ADR 004](004-fact-model-veracity-and-visibility.md)), and is a projection choice, not part of
  this decision.

## Consequences

- **The contract changes.** `doc/contract/KB-API.md` gains `effectiveFrom` on assertions and an
  as-of date on reads, and the gateway gains a method that asserts a character's future location.
  Both owners review it.
- **The KB resolves projections by date**, not only by order of events. Every fact type gets the
  same rule, so the cost is paid once, in projection, rather than in each workflow.
- **The application's stand-in KBs implement it** (`in-memory-knowledge-base-gateway.ts`,
  `file-knowledge-base-gateway.ts`) so the travel workflow can be built and tested before the real
  KB exists.
- **No scheduler is needed for travel**, which was the reason this ADR was written. Other
  date-driven world changes, such as a curse due to lift on a known date, get the same mechanism for
  free.
- **Corrections can be backdated or forward-dated by the same field.** A GM recording that a bridge
  was rebuilt on a given date can say when, not only that.

## Open Questions

1. **Where the campaign date comes from.** Either each read carries its as-of date, which the
   application computes from the campaign's timezone, or the KB knows the campaign timezone and
   computes "today" itself. The first keeps the KB free of campaign configuration; the second keeps
   every reader consistent without help.
2. **A fact dated in the past.** Should `effectiveFrom` be allowed to precede the recording time, as
   in the bridge example, or only to follow it? Allowing both makes the field a general "true from"
   date; restricting it keeps history easier to read.
3. **Ending travel early.** Where a character who stops travelling partway ends up is a campaign
   rule ([ADR 003, app](../app-be/adr/003-downtime-commitments-and-availability.md), *Early
   termination*). This ADR only provides the means to record whatever is decided.
