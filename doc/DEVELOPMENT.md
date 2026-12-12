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
