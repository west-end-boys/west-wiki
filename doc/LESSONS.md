# Lessons

Triage holding area for learning opportunities that cannot yet be applied in-place to a source file.
See `.autocode/core/workflow/reflection.md` for the full system description.

**Principle:** This file should shrink over time. Deferred items resolve into in-place edits to source files or are discarded. A growing file indicates reflection is being skipped or lessons are being accumulated instead of applied.

---

## Deferred Opportunities

Opportunities where the lesson is not yet clear, the right level is ambiguous, or more evidence is needed.

Recurrence thresholds: Count 2 → Medium priority. Count 3+ → High priority (resolve before related work).

| Date | Description | Domain | Recurrence | Priority | Status |
|------|-------------|--------|------------|----------|--------|
| | | | | | |

**Status values:** Open · In Progress · Resolved (link to commit) · Discarded (reason)

---

## Project-Specific Learnings

Patterns specific to this codebase, architecture, or domain that would not generalize to other projects. These stay here permanently — they do not belong in autocode source files.

| Date | Description | Applied? |
|------|-------------|----------|
| 2026-12-27 | **Render the front end and look at it before closing a task.** `packages/app-fe` builds hand-written DOM strings and tests them in jsdom, which asserts structure and never layout or computed style. Three tasks running have shipped a defect that every test passed and a glance caught: the stat stepper firing no `input` event (#116), the gear table squeezed to half width (#121), and `select` styled nowhere so a new dropdown rendered with browser defaults (#133). Dump the rendered page with the real `styles.css` and screenshot it. | Yes — practice, applied from #133 |
| 2026-12-27 | **`createMergePatch` omits unchanged fields, so a test that a value is saved must change it first.** `handleEditDraft` sends `createMergePatch(character.gameData, gameData)`, so an untouched field is simply absent from the request and the stored value survives untouched. Asserting `patch.someField === "the old value"` after submitting an unedited form always fails. To pin that a field is *not* rewritten, assert the patch has no such key; to pin that it *is* saved, change it, then assert. Cost two wrong assertions in #121 and two more in #133. | Yes — in test comments at both sites |

---

## Upstream Contributions Log

Record of in-place edits made to `.autocode/` source files and reported to the user for inclusion in the canonical autocode repository.

| Date | File Changed | Change Description | User Notified | Commit |
|------|--------------|--------------------|---------------|--------|
| | | | | |
