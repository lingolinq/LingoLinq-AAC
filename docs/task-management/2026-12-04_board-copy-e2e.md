# 2026-12-04 Board copy e2e specs

Why: Scot asked on KAN-29 whether the board-copying tickets (KAN-30 to 33, KAN-57) passed testing.
The fixes are merged (#1094, #1283), but no repeatable test of the copy flows in a real browser
existed. This adds Playwright specs for them. They run against a local stack only, like the
rest of `app/frontend/e2e`.

## Added

- `app/frontend/e2e/board-copy.spec.js`, project `board-copy` in `playwright.config.js`.
- `app/frontend/e2e/support/users-copy.rb`: synthetic supporters `e2e_copy_basic` and
  `e2e_copy_modern`, plus public boards owned by `e2e_copy_library`: "Copy Source", which links to
  "Copy Source Things at Home", and "Fuente Copia" (Spanish, no translations). Each run removes the
  copies the last run made.

| Test | Fix it covers | Undo check |
|---|---|---|
| Basic, More > Make a Copy on a board opened directly: the dialog names that board, the full set is copied, "Copy created!" shows, no error | fa506d8fa, 7ac3b1876 (#1094) | Old top-page regex: the dialog offered "Copy of Copy Source Things at Home" (red). Notice line removed (`copying-board.js:318`): "Copy created!" not recorded (red). |
| Basic and Modern, Make a Copy dismissed by Escape or a backdrop click: nothing copied, dialog does not reopen | 205582d6a, 782c61808 (#1094), and #1384 | See below (red once every layer is undone). |
| Modern, Make a Copy of a Spanish board with no translations: the copy is `es` | #1283 | Controller exemption removed: the copy came out `en` (red). |

First run at develop 7c9022a42: 6 passed, 2.8 min. After the review fixes below, rebased on
4fb78681b: 6 passed, 2.8 min, and the notice undo check redone against the new assertion (red).

## What the undo checks showed

- **Dismissal has three layers on develop.** These are: copy-board's own close cancels (205582d6a),
  the `is_copy_decision` guard (782c61808), and #1384, where Escape cancels any closeable dialog in
  both `modal-dialog` and the document handler in `utils/raw_events.js`. Undoing only the guard
  leaves all four tests green. With the guard and copy-board's `close(false)` undone, the backdrop
  tests go red. The Escape tests go red only once #1384's `modal.js` and `raw_events.js` changes are
  undone too. Each test then fails the same way: the dialog reopens.
- **809b4af59 (a first copy reported failure) is NOT covered.** With its arrow function changed back
  to a plain `function`, the built code calls `this.persistence` with `this` undefined, and the
  copy test still passes. The error only fires for a copied board id that is not in the store. In
  this flow the linked board is already loaded by the time the copy finishes. Covering it needs a
  flow where it is not, for example the trial bar's copy for a communicator.
- **46855559a is not tested here.** The Basic "Set as Home Board for <communicator>" button it fixed
  was removed in #1141 (2026-10-14); its preload and sync tail now lives in `components/trial-bar.js`.

## Running it

Needs Rails, a Resque worker on the same Redis database (the set copy is a background job), and
Ember. To leave a running stack alone, this run used Rails on 5088 with
`REDIS_URL=redis://localhost:6379/8`, a worker on the same `REDIS_URL`, and
`ember serve --port 8188 --proxy http://127.0.0.1:5088`. After each Ember build,
`bundle exec rake extras:assert_js` copies it into Rails's assets. Then:

    bin/rails runner app/frontend/e2e/support/users-copy.rb
    cd app/frontend && E2E_BASE_URL=http://localhost:8188 npx playwright test --project=board-copy

The supporters matter. A communicator account opens boards in Speak Mode, which has no More menu.
Modern also hides Share & Print, where Make a Copy lives, from a communicator-only account.

## Local adversary review (2026-12-04, PR #1477)

This was the local substitute (`/adversary-review-local`), with two slices. The canonical
`/adversary-review` did not run. It found nothing Critical or High. Findings after verification:

- FIXED (project `timeout: 180_000`). Medium, CONFIRMED: the copy wait never gets its full 120s, because the project keeps the
  config-wide 60s test timeout (`playwright.config.js:38`) and nothing raises it. A slow worker
  looks like a hang.
- FIXED (comment reworded). Medium, CONFIRMED: the Basic test's comment says it covers 809b4af59 ("no error"), and this log
  says it does not. The old `recordErrors` only wrapped `modal.error`. The dialog's own error and the
  809b4af59 TypeError do not go through it.
- FIXED (`recordFlashes` records `modal.success` when shown). Medium, PLAUSIBLE: "Copy created!" fades after 1500ms (`services/modal.js:193`), and the test
  waits for the board key to update before it checks for the notice. A slow route load could miss it.
- FIXED (`toHaveLength(2)` plus `arrayContaining`). Low, CONFIRMED: the ordered `made` check fails on `_N` keys, because `-` sorts before `_`.
  This only happens when the spec runs twice without re-seeding.
- Low, PLAUSIBLE: a seed rerun after a hand-deleted library board, or while an aborted run's copy
  is still in flight, gives a false red.
- Low, PLAUSIBLE (mitigated): the dismissal checks rely on networkidle to give a reopen time to
  show. A timer-only reopen would slip past them.

Verified clean: the local-only guards, the destroy scope (only the two synthetic supporters), the
data-bearing scan (the path is not gated, there are no emails or phones), every SHA and PR claim
in this log, and the learnings rebase merge (no develop entry lost).

Round 2 (whole PR, with the fixes): all four fixes hold. `recordFlashes` wraps the same object
`copying-board.js` calls (`utils/modal.js:717`), and no other "Copy created!" goes through
`modal.success`, so the check fails only if line 318 is gone. Its findings were this log being stale
(the run and commit above, and these resolutions), now updated.
