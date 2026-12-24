# ADR 008: SQLite for the Application's Own Records

Status: Accepted
Date: December 23, 2026

## Context

The application owns its identity, configuration and scheduling records outright, as ordinary
current-state rows ([ADR 002, system](../../adr/002-application-owned-identity-and-scheduling-state.md);
[ARCHITECTURE.md](../ARCHITECTURE.md), *Application-owned durable state*). They are not world state,
need no history, provenance or redaction, and so do not belong in the KB.

Until now every one of these records has lived in memory. Each store sits behind an interface
(`CampaignStore`, `CharacterCommitmentStore`), but the only implementations are in-memory ones, so a
restart of the dev server loses every account, membership and commitment. Characters survive only
because the stand-in KB writes its event log to a file.

## Decision

**The application stores its own records in SQLite, through Node's built-in `node:sqlite` module.**

- **No new dependency and no server.** `node:sqlite` ships with Node, so there is nothing to install
  on any machine, and the database is one file. That suits a two-person project developed on macOS
  and Windows.
- **What is stored:** campaign configuration, users, password hashes, campaign memberships and
  character commitments.
- **What is not:**
  - **login sessions**, which stay in memory as transient technical state
    ([ARCHITECTURE.md](../ARCHITECTURE.md), *Transient technical state*). A restart logs people
    out; that is acceptable while the application has no real users;
  - **characters and every other kind of world state**, which are the KB's. The database never holds
    a copy of anything KB-owned.
- **One file per deployment.** It defaults to `data/runtime/app.db`, beside the stand-in KB's event
  log in the directory Git already ignores, and an environment variable overrides it, as
  `KB_FILE_PATH` does for the KB. Each machine therefore has its own data.
- **The schema is versioned.** The database records its schema version in SQLite's `user_version`.
  At startup the application applies, in order, every migration newer than that version, and
  refuses to start on a database whose version is newer than the code knows, so an old checkout
  cannot damage data written by a newer one.
- **Each store write is one transaction**, so a failed write leaves nothing half-written.
- **The store interfaces do not change.** The SQLite stores implement the existing interfaces, and
  one shared test suite per interface runs against both the in-memory and the SQLite
  implementations, so the two cannot drift apart.

## Consequences

- Restarting the dev server keeps accounts, memberships, campaign settings and commitments.
- The in-memory stores stay, for fast unit tests; the shared suites keep them honest.
- Seeding the campaign and the dev Administrator happens only when the database is new, so a
  restart keeps whatever was created since.
- SQLite allows one writer at a time. That is ample for one application process; several processes
  sharing a database would want a database server.
- **Postgres remains open.** Moving later means adding Postgres implementations of the same
  interfaces and running the same shared suites against them; no service changes.

## Alternatives Considered

- **Postgres from the start** - better for several application instances or a hosted deployment, but
  a database server to install and run on every development machine, for no benefit yet.
- **JSON files, like the stand-in KB** - simplest, but without transactions or queries, and it would
  need replacing.
