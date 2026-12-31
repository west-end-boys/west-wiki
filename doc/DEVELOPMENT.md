# Development

Local environment setup and day-to-day dev workflow. See [`doc/REPO-STRUCTURE.md`](REPO-STRUCTURE.md)
for repo layout and document ownership.

---

## Setup

### Git hooks

Hooks live in `.githooks/` (tracked) instead of `.git/hooks/` (per-clone, untracked -- `git add`
silently ignores anything under `.git/`). Point git at the tracked directory once per clone:

```
git config core.hooksPath .githooks
```

Change hook behavior by editing the file under `.githooks/` and committing it like any other file.

`.githooks/pre-commit` skips checks entirely when every staged file is markdown (`.md` /
`.markdown`). Any other staged file -- alone or mixed with markdown -- runs the configured checks.

### Dev container

The dev container keeps `node_modules` in a volume of its own, because packages with native binaries
install different ones for Linux and for the host. The host's `node_modules` is not visible inside the
container, nor the container's on the host.

`npm ci` runs when the container is created. After pulling a change to `package-lock.json`, run it
again on each side you use.

---

## Local data

The dev server (`npm run dev --workspace packages/app-be`) keeps its data in `data/runtime/`, which
Git ignores, so every machine has its own:

| File | Holds | Override |
|---|---|---|
| `app.db` | The app's own records: campaign settings, users, memberships, commitments (SQLite, [app ADR 008](app-be/adr/008-sqlite-for-application-records.md)) | `APP_DB_PATH` |
| `kb-events.json` | The stand-in KB's event log: characters. **Dev server only** -- the production server reads the KB service instead | `KB_FILE_PATH` |

Both are created and seeded on first start, with the campaign and the dev Administrator
`gm@example.com` / `gm-password`. Login sessions are not kept, so a restart means logging in again.

The world comes from the map transcription, `data/maps/western-reaches-surface.json` (`MAP_PATH`
overrides): the stand-in KB is seeded with its regions and locations on every start, and a new
campaign takes its starting locations from the map's flagged settlements. GM-only places are hidden
from players. An existing `app.db` keeps the starting list it was created with, since campaign
settings are seeded once; change it with `POST /campaign/edit`, or start afresh.

**The production server keeps its own data.** `npm start --workspace packages/app-be` uses
`data/runtime/playtest/app.db` (the same override applies), seeds no test character, and takes its
first Administrator from `APP_ADMIN_EMAIL` and `APP_ADMIN_PASSWORD` (at least 12 characters),
refusing to start a new database without them. It must never share the dev files: the dev
Administrator's password is committed to this repository. Only the production server should ever be
reachable from outside.

**The production server needs the KB running.** It reads the world from the KB service rather than
a stand-in, at `KB_URL` (default `http://127.0.0.1:7390`, matching `KB_PORT`). The KB must have had
the map imported, or the application will start but answer `KB_UNAVAILABLE` to anything that touches
a character.

**`npm run playtest` starts all three together** -- the KB, the production application and the front
end -- and stops them all on Ctrl-C. Hosting it for players (tunnel, accounts, backups, updates) is
in [`PLAYTEST.md`](PLAYTEST.md).

```
npm run import:map    # once, creates data/runtime/kb.db from the map
npm run playtest      # KB :7390, application :3000, front end :5173
```

It refuses before starting anything if the map has never been imported, or if a new `app.db` has no
`APP_ADMIN_EMAIL` / `APP_ADMIN_PASSWORD`, naming what is missing in both cases. If any one of the
three exits on its own it stops the other two and exits non-zero, rather than leaving a stack that
cannot serve a request. To run them separately instead:

```
npm start --workspace packages/kb        # serves the KB on 127.0.0.1:7390
npm start --workspace packages/app-be    # in another terminal
npm run dev -w @west-wiki/app-fe         # in a third
```

The KB refuses to be addressed as anything but localhost, so `KB_URL` cannot point at another
machine; the two processes belong on the same host ([ADR 006](adr/006-kb-app-wire-contract.md)).
The KB assigns character ids, so a character created this way has an id like
`character-<uuid>` rather than one the application chose.

**To start the dev server afresh, stop it and delete both files.** Delete them together: the
seeded character in the stand-in KB is owned by the Administrator in `app.db`, and a KB file from
before `app.db` existed has that character owned by an id the new database does not have. The same
pairing applies to the production server, where the KB half is `kb.db` rather than
`kb-events.json`.

**The knowledge base has a database of its own**, `data/runtime/kb.db` (`KB_DB_PATH` overrides).
The production server reads it through the KB service; the dev server still uses the file-backed
stand-in. `npm start --workspace packages/kb` serves it on
`http://127.0.0.1:7390` (`KB_PORT` overrides), to this machine only; `npm run dev` there restarts on
every change. `npm run import:map` creates it and records the map's regions and
locations. Running it again does nothing. If the map's regions or locations have changed since, it
refuses: delete `kb.db` and import again, which also discards everything else recorded in it.

Open `app.db` in any SQLite viewer to look at the data. Stop the server before changing anything
by hand.

---

## Developing on Windows

The project is developed on macOS and Windows. Everything works on both; Windows needs a few
extra steps.

### Tools

- **Git for Windows**, which provides Git Bash. The pre-commit hook and the task-tracking scripts
  under `.autocode/` are bash scripts; Git runs the hook with its own bash automatically.
- **Node 26**, the version in `.nvmrc`. [fnm](https://github.com/Schniz/fnm) reads `.nvmrc`:

  ```
  winget install Schniz.fnm
  fnm install 26
  ```

  Add `fnm env --use-on-cd | Out-String | Invoke-Expression` to your PowerShell profile so the
  version switches when you enter the repo.
- **`gh`** and **`jq`**. The task-tracking scripts need both: `winget install GitHub.cli jqlang.jq`.

### Use a capital drive letter

**Run tests from `D:\repos\west-wiki`, not `d:\repos\west-wiki`.** With a lowercase drive letter
in the working directory, vitest loads itself twice and every test file fails with
`Cannot read properties of undefined (reading 'config')` before any test runs.

- **VS Code:** a workspace opened as `d:\...` gives its terminals a lowercase working directory.
  Check with `pwd` and, if it shows `d:`, run `cd D:\repos\west-wiki` before `npm test`.
- **Git Bash:** `cd D:/repos/west-wiki` rather than `cd /d/repos/west-wiki`.
- **The pre-commit hook** corrects this itself, so commits work from either.

### Line endings

`.gitattributes` checks out every text file with LF, whatever `core.autocrlf` says. A clone made
before it was added still has CRLF files on disk. With a clean working tree, refresh it once:

```
git rm --cached -r -q .
git reset --hard
```

### Lint and editor extensions

ESLint does not read `.gitignore`, so files an editor extension writes into the working tree get
linted. `.github/modernize/` (a VS Code extension's runtime folder) is excluded in
`eslint.config.js`; add any similar folder there rather than deleting it by hand each time.
