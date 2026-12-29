# ADR 001: SQLite Behind a Storage Port

**Scope:** KB
**Status:** Accepted (2026-12-28)
**Authors:** @benjaminbradley
**Date:** 2026-12-28

---

## Context

The KB needs a transactional, append-only log. The prior-art work and issue #58 assumed Postgres,
though `PRIOR-ART.md` recorded that storage was undecided. Since then the application has chosen
SQLite through Node's built-in `node:sqlite`
([ADR 008 (app)](../../app-be/adr/008-sqlite-for-application-records.md)), so that nobody has to run
a database server on a development machine.

The first increment has one KB process, one application writing to it, and a world of a few hundred
entities. The playtest runs from one computer.

## Decision

**The KB stores its log in SQLite, in its own file, behind a storage port.**

- **The port is `EventLog`.** The append, fold and projection code depends on that interface and
  never on SQL or on SQLite. `doc/kb/SPECS.md`, Storage port, defines it.
- **The port is asynchronous,** although `node:sqlite` is synchronous, so that a networked database
  can implement it later without changing its callers.
- **One contract suite defines the port's behaviour.** The SQLite adapter runs it, and any later
  adapter must pass it.
- **The KB's file is separate from the application's.** Neither process opens the other's.
- **The schema is versioned with `user_version`,** as the application's is, and the KB refuses a
  file newer than its code.

## Consequences

- No new dependency and no database server. CI needs no service container.
- SQLite admits one writer at a time. That gives the log a useful property at no cost: positions are
  assigned in commit order, so a reader never sees position 12 appear after position 13. A Postgres
  adapter would have to provide this deliberately, because a sequence hands out numbers before
  commit. The contract suite states the requirement.
- Backing up the KB means copying one file while the KB is stopped.
- **When to revisit:** more than one KB process, a KB on a different host from its data, or write
  contention that shows up in play.

## Alternatives Considered

- **Postgres from the start** -- better for several processes or a hosted deployment, but a server
  to install and run on every machine, for no benefit yet.
- **The JSON file the application's stand-in uses** -- it has no transactions, and rewrites the whole
  log on every append.
- **SQLite without a port** -- less code now, but SQL would spread into the fold.

## References

- `doc/kb/ARCHITECTURE.md`, `doc/kb/SPECS.md`
- [ADR 001 (system)](../../adr/001-event-sourced-fact-store.md)
