# 2026-12-06 #1102 unit B: the set-as-home dialog's "Make a New Copy" shows its progress and outcome

Why: #1102 (copy unification), unit B of the refreshed plan (`2026-12-05_copy-unification-refresh.md`, PR #1485). A
reachability check narrowed unit B to this dialog. Its other two original flows (setup's board choice and the simple
header's "Make This my Home Board") sit behind the retired `/setup` and `/search/home` routes and can't be reached.
Part of the KAN-29 copy work.

## Fact sheet (develop `b58bf1c12`)

- Reachable: the dialog opens from Modern's board actions menu (`board-detail.hbs:1034` to `board-detail.js:8448`),
  Board Actions (`board-actions.hbs:176` to `board-actions.js:231`), and Basic's "Set as Home"
  (`application.hbs:544`, `:604` to `application.js:1034`).
- "Make a New Copy" (`set-as-home.js` `copy_as_home`) called `editManager.copy_board(...)` without the optional
  trailing `opts.on_progress` that reports the server's measured percent (`edit_manager.js:2658-2676`). The copying
  window passes it. The dialog showed a bare "Copying boards..." (`set-as-home.hbs:72-73`).
- After the dialog closed with `{updated: true}`, Basic's opener said "Great! This is now the user's home board!"
  (`application.js:1025-1030`). The board-page and Board Actions openers ignored the result and said nothing.
- Closed mid-copy (Cancel stays enabled), `_home_saved` and `_failed` returned silently on a destroyed dialog, so a
  later success or failure went unreported.

## Change

- `set-as-home.js` `copy_as_home`: passes `on_progress` and keeps `copy_percent`. `set-as-home.hbs` shows
  "Copying boards... %{percent}%" (new key `copying_boards_percent`), or "Copying boards..." before the server has a
  figure. The line is a `role="status"`.
- `set-as-home.js` `_home_saved` and `_failed`: on a dialog closed mid-work, they say the outcome with the openers'
  existing messages (`board_set_as_home`, `set_as_home_failed`).
- `board-detail.js:8448` (edited in place: the file has line-anchored `.eslint-todo` rows below it) and
  `board-actions.js`: say "Great! This is now the user's home board!" when the dialog closes with `updated`.

## Tests

- `tests/unit/components/set-as-home-progress-test.js` (5, new). Red first: all 5 failed against the old code.
  Covers: the percent shown, with none before the server measures; closed then success (the message, nothing sent
  to the closed dialog); closed then failure (the error); the board-detail opener (the message on `updated`, nothing
  when closed); the Board Actions opener.
- **One existing test changed, with Traci's approval (2026-12-06):** `set-as-home-sync-test.js`, "closed before the
  save finishes". The spec changed: that path now shows the home-board message. The test stubs `modal.success` and
  asserts the message, and every existing assertion is kept.
- Related modules pass, timing-strict: set-as-home 13, board-actions 12, board-detail 308, `application setAsHome` 6.
- Mutations, all red: no progress asked; the closed dialog silent on success; silent on failure; the board-detail
  opener silent; the Board Actions opener silent.
- `lint:js:ci`: its only "new" finding is `app-navbar-authenticated-inner.js:161` (`no-orphaned-action`
  `closeDrawerAndStartTour`), which appears the same on unchanged develop (checked with the changes stashed). It
  isn't from this change and isn't fixed here.

Two test-setup mistakes, both in my own new tests and both fixed:
- `board-actions` takes its model from the modal service's settings in `init`.
- The existing #1481 test needed `modal.success` stubbed once the closed-dialog message existed.

## Review (senior-dev, `REVIEWED=range origin/develop (b58bf1c12) ... traci/fix/set-as-home-copy-progress (28ae4d610)`)

Approve with follow-ups, nothing blocking. Each follow-up was checked against the code before any change, and none
is a real error:
- "Long decimals in the percent": refuted. `copy_board` rounds to one decimal before reporting
  (`edit_manager.js:2675`), the same figure the copying window shows.
- "Is `set_as_home_failed` a real key": refuted. It's in `public/locales/en.json:627`.
- The live region appears with its first line, and there's no rendering test of the template branch: an
  accessibility refinement and a test gap. Recorded, not changed.

## Full review at the PR head (at Traci's request)

`REVIEWED=PR lingolinq/LingoLinq-AAC#1487 at d69c0a93b759e923a61534361da453086043fe22`: approve with follow-ups,
nothing blocking. Checked before any change:
- "A closed dialog skips the opener's post-success steps": refuted. Basic's opener (`application.js:1013-1031`) clears
  `simple_board_header` (set only by retired routes), starts a delayed sync (the dialog starts it itself for your own
  home board, `_home_saved`), calls `setup_go` (only with the retired setup footer), and shows the message (the dialog
  shows it itself). Cancel closes with no result, so no opener doubles the message.
- Live-region announcements and no rendering test of the percent branch: a refinement and a test gap.

No code change.
