# One quiet-moment rule: board freshness also waits while a tour step shows

Date: 2026-12-15. Branch `traci/fix/one-quiet-moment-rule`, from `origin/develop` at `5a3108a04`.
Follow-up from the #1558 merge review (`docs/task-management/2026-12-12_board-freshness-root-first.md`, "quiet-moment
follow-up") and #1563's `utils/quiet_moment.js` header ("merge the two once #1558 lands").
Learnings consulted: none matched `quiet`, `tour` + `freshness` in LEARNINGS.md or learnings-archive/2026-12.md.

## Problem (CONFIRMED at origin/develop 5a3108a04)

Two copies of the same rule ("only between taps"):
- `app/frontend/app/utils/quiet_moment.js` `quiet_now` (#1563): edit mode, sentence bar, finger down, dialog or board
  preview, scanning, AND a guided-tour step showing (`signals.tour_open`, `.shepherd-element` in the page).
- `app/frontend/app/utils/board_freshness.js` `is_quiet` (#1558): the same minus the tour step.

So a board changed on another device could be swapped in under an open tour step (for example the "Start talking now"
tour pointing at a button), while the home-copy follow waits. Traci's 2026-12-12 rule is one rule for both.

## Change

`board_freshness.js` keeps its exported names (`is_quiet`, `in_place_allowed`, `signals`, `QUIET_MS`) so its callers
(`routes/user/board-detail.js`, `routes/user/board-alt.js`) and tests are unchanged; each now comes from
`quiet_moment.js` (`quiet_now(appState, null, now)`, `can_switch_in_place`, the same `signals` object). `watch` keeps
passing the page's own `busy` separately, as before.

## Tests

- New: `tests/unit/utils/board-freshness-test.js` "is_quiet: not while a guided-tour step is showing, the same rule as
  quiet_moment" (also checks the signals object and QUIET_MS are quiet_moment's).
- The module's and the wiring test's `beforeEach` now also stub `signals.tour_open` to false (they already stub the
  other three signals), so no test depends on a tour popover left in the page.

## Progress

- [x] Change and test written.
- [x] One Ember build. Filter `/board_freshness|board freshness|home.copy.follow|quiet|start.talking|board-alt|board-detail/i`:
  424/424, the new test among them.
- [x] Mutant: `is_quiet` with the old #1558 body (no tour check) in the built bundle: `/board_freshness/i` 25/26, the
  one failure is the new test. Bundle restored (cmp).
- [x] `npm run -s lint:js:ci`: new=0.

## Adversarial review of 36b6e8e77 (2026-12-15): ship

No fix-before-merge findings. Confirmed: identical behaviour apart from the tour check; the re-export compiles to live
getters; every test module that stubs `signals` restores it; no import cycle; a tour cannot hold an update forever
(Shepherd destroys steps on done; tours cancel on teardown; tour overlays block taps on the board anyway).
Low, follow-up: Modern's route passes its own `busy` (`routes/user/board-detail.js:704`) that duplicates
`quiet_moment.page_busy`; same behaviour today, left as a follow-up (swapping it changes how the controller is found).
