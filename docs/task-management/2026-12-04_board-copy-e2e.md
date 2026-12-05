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
| Basic, More > Make a Copy on a board opened directly: the dialog names that board, the full set is copied, "Copy created!" shows, no error | fa506d8fa, 7ac3b1876 (#1094) | Old top-page regex: the dialog offered "Copy of Copy Source Things at Home" (red). Notice line removed: "Copy created!" not found (red). |
| Basic and Modern, Make a Copy dismissed by Escape or a backdrop click: nothing copied, dialog does not reopen | 205582d6a, 782c61808 (#1094), and #1384 | See below (red once every layer is undone). |
| Modern, Make a Copy of a Spanish board with no translations: the copy is `es` | #1283 | Controller exemption removed: the copy came out `en` (red). |

Final run on unchanged develop code (7c9022a42): 6 passed, 2.8 min.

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
