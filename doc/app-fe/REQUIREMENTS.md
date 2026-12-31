# Front-End Requirements

Status: Draft
Last updated: December 30, 2026

## Purpose

What the front end must let people **do**, and who each surface belongs to.

Product requirements — what the system is for, what the actors may do, what the rules are — live in
[`doc/app-be/REQUIREMENTS.md`](../app-be/REQUIREMENTS.md) and are not repeated here. This document
takes that document's actor capability lists and asks a narrower question: *where does a person go
to do this, and does it exist yet?*

It is not a design document. Layouts, components and routing belong in `ARCHITECTURE.md` and
`SPECS.md` in this directory, once there is enough to put in them.

---

## What constrains the front end

Four rules shape it more than any feature does.

**Natural language is a primary interface, not an affordance added later.**
[`REQUIREMENTS.md`](../app-be/REQUIREMENTS.md) §Natural-Language Interaction lists it as primary for
querying knowledge, creating and editing characters, requesting activation, retirement, travel and
downtime, publishing GM availability, creating a Call to Adventure, joining an expedition,
submitting reports, and proposing canonical changes — nearly every capability below. The Goals
section puts it as "use natural language as a primary interface **while retaining conventional
UI**", so it is both, not either.

Whether the front end is screens with a language affordance, or a language surface with views
behind it, is **not decided** — see Open Questions. It is the most expensive thing here to change
later.

**Redaction happens in the KB, not in the browser.** The application never receives KB content a
viewer may not see ([ADR 002](../adr/002-application-owned-identity-and-scheduling-state.md)), and
the application authorizes its own eight entities itself. So a surface that hides something must be
served something already hidden. Anything the client filters for appearance is decoration, and
anything it filters for secrecy is a bug.

**Client-side filtering is never a security boundary** — [`API.md`](../contract/API.md) says so
directly, in both layers.

**One tier per campaign, compared as a rank.** `ANONYMOUS < PLAYER < GM < ADMINISTRATOR`
([app ADR 004](../app-be/adr/004-role-based-permission-tiers.md)), each tier holding everything
below it. One person commonly holds the top tier while also playing a character, so GM surfaces are
reached *in addition to* player ones rather than instead of them. There is no "switch to player
mode".

---

## Surfaces by actor

Each row is a capability from `doc/app-be/REQUIREMENTS.md` §Actors, and where a person does it.

### Anonymous visitor

| Capability | Surface | State |
|---|---|---|
| Read explicitly public campaign content | Public landing and public world view | Not built |
| Sign in | Login | **Built** |

The public surface is also the front door for players, so it carries the sign-in route.

### Player

| Capability | Surface | State |
|---|---|---|
| Create and maintain draft characters | Create draft, with Shadowdarkling import | **Built** |
| Manage player-editable data for owned characters | Character editor: stats, gear, options | **Built** |
| View owned characters | Dashboard, with each character's whereabouts | **Built** |
| Request activation | Activation panel, on the character editor | **Built** |
| Request retirement | Character page: whereabouts and retirement | **Built** |
| Request travel | Travel | Not built |
| Request downtime | Downtime | Not built |
| View locations, commitments and availability | Character schedule | Not built |
| Browse permitted campaign knowledge | World view: map, regions, rumors | Not built |
| Create calls to adventure through eligible characters | Call to Adventure | Not built |
| Join expeditions with eligible characters | Open expeditions; join | Not built |
| Submit reports | Expedition report | Not built |
| Submit corrections and other contributions | Contribution | Not built |
| Change own password | Account: change password, from the dashboard | **Built** (#109) |

Two of these are easy to collapse into others and should not be:

- **Joining an expedition is not creating one.** One player raises a call through an eligible
  character; others join with theirs. Different screen, different eligibility checks, and the
  requirements leave open "at what point does joining a Call to Adventure create an expedition
  commitment".
- **A report is not a contribution.** An expedition report is the change record that feeds the
  knowledge base; a contribution is anything else a player wants to record. They differ in
  provenance (`EXPEDITION_REPORT` against `PLAYER_SUBMISSION`) and in what the GM does with them.

### GM

Everything a Player has, plus a surface of its own that is close to a second application.

| Capability | Surface | State |
|---|---|---|
| View GM-only campaign information | GM world view | Not built |
| Create and manage adventure opportunities | Opportunities | Not built |
| Publish availability | Availability | Not built |
| Run adventures in authorized regions | Session / expedition run view | Not built |
| Curate claims: promote a rumor to canon, contradict it, retract it | Rumor curation | Not built |
| Manage canonical world state, including GM-only and hidden entries | Canon editing | Not built |
| Correct or override authoritative character state | Character override | Not built |

**Rumor curation is the other half of player contribution.** The core principle is "GMs control
canon; players contribute rumors", so a player's submission is a `RUMOR` until a GM acts on it. A
front end that lets players record rumors but gives no GM anywhere to promote, contradict or retract
them has built half a loop.

### Administrator

Everything a GM has, plus:

| Capability | Surface | State |
|---|---|---|
| Configure campaign settings | Admin page | **Built** — downtime types, via `/campaign/edit` |
| Configure active-character limits | Admin page | **Built** — roster size |
| Define valid starting locations | Admin page | **Built** — settlement checkboxes |
| Manage users and permissions | Admin page: Members | **Partly built** — create accounts and list members (#110); changing a role or suspending is not built |
| Define or manage regions and safe locations | World configuration | Not built |
| Manage GM regional assignments | GM assignments | Not built |
| Configure system integrations and LLM settings | Integrations | Not built |

---

## Cross-cutting surfaces

**Account and session.** Sign in, sign out, change password (#109). Self-service signup and password
reset are out of scope for the initial release; accounts are GM- or Administrator-created.

**Notifications.** The requirements carry a whole Notification Requirements section, and email
delivery is core scope — calls to adventure, GM announcements, a recap newsletter. Whether the front
end also needs an in-application notification surface, and whether players control what they
receive, are open.

**Natural language.** Per the constraint above, this is not one surface but a path into most of
them.

---

## The map

The map is its own section rather than a view inside the world browser, and it carries decisions
nothing else does.

**Two maps, switched between.** The Western Reaches surface, and **Morzomotha**, the underground
world. A hex reference is `{ column, row }` and today carries no map, so the two cannot be told
apart — **blocked on #193**, with the decision in the proposed ADR 005 amendment (#195).

**"Unlocked" is a knowledge-base question, not a front-end flag.** Morzomotha becoming available to
players is the same mechanism as fog of war, which
[ADR 005](../adr/005-map-data-ownership-and-location-taxonomy.md) already frames as "a visibility
question within the KB". If unlocking is a client-side toggle then the data is already in the
browser and the lock is decorative — see the redaction rule above.

**A hex read is a composition, not a lookup.** ADR 005 again: every consumer of terrain,
connections or region extent sees baseline-plus-changes resolved for a viewer. Code written against
the transcription directly "will be wrong the first time the world changes", and the world is
expected to change — tunnels found, roads built, terrain altered.

**Connections are travel affordances.** Moving between hexes uses the terrain of the hex being
entered; travelling along a `path` or `river` connection is the exception, and the connection
governs. See `data/maps/README.md`.

What the map must show, at minimum: where a character is, where they may go, what the viewer knows
about each place. How interactive it must be beyond that is open.

---

## What exists today

`packages/app-fe` is a zero-framework front end with five views, all hand-written DOM strings
tested in jsdom:

| View | What it does |
|---|---|
| Landing | Sign in |
| Dashboard | The campaign, and the user's characters with their whereabouts |
| Create draft | New character, including Shadowdarkling import |
| Character editor | Stats, gear, class and ancestry options; activation panel |
| Admin | Starting locations, roster size, downtime types — via `/campaign/edit`; accounts and the member list (#110) |

So the Administrator is, surprisingly, the best-served actor after the Player: campaign
configuration is largely built, and accounts can be created and listed (#110), though not yet changed. The GM has no surface at all.

`doc/LESSONS.md` records the standing hazard: **jsdom asserts structure, never layout or computed
style.** Three defects shipped that every test passed and a glance caught. Render the page with the
real stylesheet and look at it before closing a task.

---

## Open questions

- **Is the front end screens with a language affordance, or a language surface with views behind
  it?** The most consequential question here, and the most expensive to revisit.
- **How interactive must the first map experience be?** Carried over from
  `doc/app-be/REQUIREMENTS.md` §Open Product Questions; unanswered, and the largest single driver of
  effort in this document.
- Does the front end need an in-application notification surface, or is email sufficient for the
  first release?
- Do GM surfaces live alongside player ones or in a separate area of the application? One person
  commonly holds both tiers, which argues against a hard separation, but GM actions are
  consequential and benefit from being deliberate.
- Does a player need a view of what a *character* knows, as distinct from what the *player* may see?
  Character-specific knowledge modelling is out of scope for the initial release, so the front end
  should not imply it.
- How much of a surface can be reached before signing in? The public view's extent decides how much
  of the world is readable by anyone with the link.

---

## Related

- [`doc/app-be/REQUIREMENTS.md`](../app-be/REQUIREMENTS.md) — product requirements, actor
  capabilities, open product questions
- [`doc/app-be/adr/004-role-based-permission-tiers.md`](../app-be/adr/004-role-based-permission-tiers.md)
  — the role model this document's actor sections follow
- [`doc/contract/API.md`](../contract/API.md) — the HTTP API the front end calls, and the
  redaction/access-control distinction
- [`doc/adr/005-map-data-ownership-and-location-taxonomy.md`](../adr/005-map-data-ownership-and-location-taxonomy.md)
  — map ownership, hex composition, the location taxonomy
- `data/maps/README.md` — the map data, connections, and what they mean in play
