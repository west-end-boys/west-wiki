# Knowledge Base Architecture

Status: Draft
Last updated: December 28, 2026

## Purpose

How the KB is put together, and why. What it must do is in [`REQUIREMENTS.md`](REQUIREMENTS.md);
what crosses its boundary is in [`KB-API.md`](../contract/KB-API.md) and
[`KB-PROJECTIONS.md`](../contract/KB-PROJECTIONS.md); exact schemas and rules are in
[`SPECS.md`](SPECS.md).

This describes the first increment (milestone K1) and marks where later ones attach.

## Overview

The KB is one Node process: an HTTP service on the loopback interface, over an append-only log in
SQLite. It has two paths.

```text
            app-be
              |
              |  HTTP, loopback only
              v
        +-----------+
        |   http    |   parse the request and its context; map outcomes to status codes
        +-----------+
          |       |
   write  |       |  read
          v       v
     +--------+ +------------+
     | append | | projection |   fold what the context may see
     +--------+ +------------+
          |   \   /   |
          |    v v    |
          | +----------+
          | | registry |      what each fact type means
          | +----------+
          v           v
        +---------------+
        |   EventLog    |     storage port
        +---------------+
                |
        +---------------+
        | SQLite adapter|
        +---------------+
```

Dependencies point downward. The registry depends on nothing. Only the adapter knows about SQL, and
only `http` knows about HTTP.

## Modules

Under `packages/kb/src/`:

| Module | Job |
|---|---|
| `registry/` | The fact types: payload checks, visibility bounds, who may assert, how each folds. Pure data and functions. |
| `log/` | The `EventLog` port, its contract suite, and the SQLite adapter with its migrations. |
| `append/` | Validates a batch and records it: the only code that writes. |
| `visibility/` | Who may discover an entity and see an entry. Shared by `append/` and `projection/`. |
| `projection/` | Filters to what a context may see, folds it, and shapes characters, locations, regions and history. |
| `import/` | Turns the map transcription into one `IMPORT` batch and hands it to `append`. |
| `http/` | Routes, read contexts, rejection mapping, the loopback check. |
| `main.ts` | Wires the modules together and starts the server. |

Request, response, entry and projection types come from `packages/contract`, along with the shared
fixtures and the JSON Merge Patch function. The KB never imports from `packages/app-be`.

## Storage

SQLite through `node:sqlite`, in a file of its own, behind the `EventLog` port. The reasons, and what
would change them, are in [KB ADR 001](adr/001-sqlite-behind-a-storage-port.md).

**The log is the only thing stored.** There is no entities table and no stored projection: an entity
exists because its `EntityCreated` entry does. Besides entries, the database holds the batches they
arrived in and an index of which entries have been superseded, written in the same transaction as
the retraction that caused it and derivable from it.

**Append-only is enforced by the database.** Triggers refuse any update or delete on the log's
tables, so a coding mistake fails loudly instead of rewriting history.

**Transactions queue inside the adapter.** The port is asynchronous and SQLite has one connection, so
without a queue a second request could slip its statements into the first one's open transaction.
Reads wait in the same queue, so none sees a half-recorded batch.

## Writing: the append path

A batch is checked and recorded inside one transaction. In order:

1. **Idempotency.** If the key is known and the content matches, return the stored result. If the
   content differs, reject.
2. **Shape.** Each entry names a registered fact type and version, and its payload passes that
   type's check.
3. **Subjects.** Each subject exists and is discoverable to the actor, or is created earlier in the
   batch.
4. **Authority.** This source and actor may assert this fact type about this subject.
5. **Visibility.** Within the fact type's bounds, detail no wider than effect, and no narrower than
   the value being changed.
6. **Expected versions.**
7. **Record** the batch and its entries, and store the result under the idempotency key.

Idempotency comes first so that a retry succeeds even though the first attempt moved the versions the
batch was written against.

**The authority check shares the transaction with the append.** It depends on current state -- who
owns this character, and later which regions a GM may write to -- so checking beforehand would let a
concurrent change slip between the check and the write.

The first failure rejects the whole batch. Nothing is partly recorded.

## Reading: projections

Every read runs the same steps:

1. **Load** the entries about the entity, or about all entities of the requested type, in one query.
2. **Filter** to those whose effect the read context may see. The system context keeps everything.
3. **Drop** entries that have been superseded.
4. **Check discoverability** from what remains, and report not found if the context may not discover
   the entity.
5. **Fold** each fact type by its registered rule, carrying provenance with each value.
6. **Redact** the detail and provenance of entries whose detail the context may not see.
7. **Resolve references** to other entities, presenting one the context cannot discover as
   undisclosed.

Filtering comes before folding. A hidden value never reaches the fold, so there is nothing to
remember to strip out afterwards, and no value computed from it can leak. The one exception is
discoverability in step 4: it is a gate, so it is always decided from the full record rather than
from the viewer's filtered part of it.

Current state and history come from the same filtered entries, so they cannot disagree about what a
viewer may see.

### Fold on read, no cache

This settles [ADR 001 (system)](../adr/001-event-sourced-fact-store.md) Open Question 2. Projections
are computed on each read and not stored. A character has tens of entries and the largest listing is
270 locations with four each; folding those costs less than keeping a cache correct.

If measurement ever says otherwise, add an in-memory cache of step 5's output, keyed by:

- **entity**;
- **audience** -- anonymous, member, owner, GM, or system -- and not user id, since every
  member who does not own the entity sees the same entries;
- **log position of the latest entry about the entity**;
- **campaign date**, once facts can take effect on a future date, because a projection can then
  change with no new entry.

Step 7 must stay outside any such cache: whether a location is discoverable depends on the location's
entries, not the character's.

### Versions

A projection's version is the position of the latest entry about the entity that the context may
see, and expected versions are checked against entries the actor may see. A GM's secret note
therefore neither shows up in a player's version nor makes the player's next edit a conflict.

One limit is accepted. If an application workflow validates against the system context and a hidden
fact is recorded before it writes, the expected version does not catch that. No K1 fact both is
hidden and affects a workflow; revisit when one does, such as a secret `cursed` status that blocks an
action.

## The fact-type registry

The registry is TypeScript, compiled into the KB and shipped with it
([ADR 004](../adr/004-fact-model-veracity-and-visibility.md)). Each fact type declares everything
the append and projection paths need, so adding one means adding a registry entry and changing
neither path. `SPECS.md` has its format and contents.

**Versions.** Every entry records the version of its fact type. When a payload changes shape, the new
version registers a function converting the previous version's payload to its own. Reads convert old
entries step by step up to the current version. Entries are never rewritten. In K1 every fact type is
at version 1.

Payload checks are plain functions rather than a schema library. The payloads are one to three fields
each; a library can replace the functions behind the same interface if they grow.

## Future effective dates

[ADR 007](../adr/007-future-dated-facts.md) lets a fact take effect on a future campaign date. K1
does not implement it, but is built so that it attaches in three places:

- **Storage.** The entries table has an `effective_from` column from the first migration.
- **Fold order.** Entries order by the date they take effect -- `effectiveFrom`, or else the campaign
  date they were recorded on -- and then by log position. Without future-dated facts this is exactly
  log order, which is what K1 uses. A future-dated entry always has a lower position than anything
  recorded on the day it takes effect, so a change a GM makes that day wins over it, and a change made
  before that day does not.
- **As-of date.** Projections gain an as-of campaign date. Entries not yet in effect are left out of
  current state.

Recorded time never goes backwards: if the system clock does, a batch takes the previous batch's
time. The ordering above depends on it.

Until this is built, the KB **rejects** an entry carrying `effectiveFrom`. Recording it without the
date would move a character immediately.

## Seeding the world

`npm run import:map` reads the map transcription and submits one `IMPORT` batch creating every region
and location. It uses the append path, so seeded facts are validated and carry provenance like any
others.

- Entities keep the transcription's ids (`marins-hold`), because the application's campaign settings
  already refer to them.
- Each location takes its discoverability from the map. 224 of the 270 are GM-only.
- The idempotency key names the map, so running the import again does nothing. If the file has
  changed since, the import is refused: once seeded, the world changes by recording facts, not by
  editing the file (`data/maps/README.md`).

## Trust and exposure

- **The KB listens on `127.0.0.1` only,** and the address is not configurable. It also refuses any
  connection whose remote address is not loopback, in case it is ever run behind something that
  changes the first fact. Running it apart from `app-be` needs service authentication first
  ([ADR 006](../adr/006-kb-app-wire-contract.md)).
- **It believes the context it is given** ([ADR 002](../adr/002-application-owned-identity-and-scheduling-state.md)).
  It checks what an actor may say, not who they are.
- **A read with no context is refused.** Nothing defaults to the system context.
- **A web page cannot reach it.** A page open on the same computer could otherwise send requests to
  the loopback address. Reads need custom headers, writes need a JSON content type, and the KB sends
  no CORS permission, so browsers block both. A page could still point its own domain at this machine
  and count as the same site, so the KB also refuses a `Host` that is not a local name.

## Testing

| Tier | What it covers |
|---|---|
| Unit | Registry entries, audience and fold rules: pure functions, no mocks |
| Port contract | The `EventLog` suite, run against the SQLite adapter |
| Module | Append and projection over a real in-memory SQLite log, never a mocked one |
| Boundary contract | The shared fixtures from `packages/contract`, run over HTTP |
| Demonstration | The Initial Slice end state, over HTTP |

SQLite in memory is fast enough that no fake log is needed, so there is no second implementation to
drift from the real one.

## Deferred

| What | When |
|---|---|
| Rumors and their links | With report ingestion |
| Derived numeric values | K2 |
| Future effective dates, hexes as entities, GM regional authority | K3 |
| Projection cache | When measurement calls for it |
| Service authentication | Before the KB and `app-be` run on different hosts |
