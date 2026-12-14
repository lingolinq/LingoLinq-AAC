# 2026-12-11: button-settings undo test leaves an animation frame behind

## Symptom

`ember-shard-main` failed on #1530 and #1531 (Arabic `ar.json` changes only) with one test:
`Unit | Component | button-settings undo visit: closing ends it even when the closing work fails`.

```
global failure: Error: Assertion Failed: Attempted to access the computed
<frontend@service:app-state::ember2508>.edit_mode on a destroyed object
```

This is Ember's own assertion, thrown inside an animation frame and recorded by QUnit as a global failure. It is not a
leak-check result (those read `leak check: ...`, `tests/helpers/leak-check.js` `report`), and no `leak check:` line was
charged to this test, so it is not limited to timing-strict runs: any run where the frame lands in time fails.

Both runs tested develop `175936c19` plus `ar.json` (checkout line `Merge <pr head> into 175936c19`). Develop's own push
run at `175936c19` passed the same 4,086 tests in the same order, as did the push runs for `7e21a213e` (#1527, which
added the test) and `182361e46`. Timing-dependent, not caused by the PRs.

## Diagnosis

- CONFIRMED: the test stubs `load_image` to throw, so `didInsertElement` stops before it sets `label_at_open`
  (`components/button-settings.js` `didInsertElement`, `this.set('label_at_open', ...)` comes after `load_image`).
- CONFIRMED: the test then sets `model` to the tile (`id` 4, label `dog`), so `willDestroyElement` calls
  `_symbol_for_new_label`, which sees `'dog' !== undefined` and schedules a `requestAnimationFrame`.
- CONFIRMED: the frame reads `editManager.get_app_state().get('edit_mode')`. CI's stack points at `frontend.js:27429:38`;
  in a local build of develop `4aa38c486` the same expression is `frontend.js:27495`, column 38 = `get('edit_mode')`
  (the 66-line offset is newer develop code earlier in the bundle; the only such change is `components/batch-recording.js`
  from #1529, PLAUSIBLE).
- CONFIRMED: `get_app_state` reads its own slot through `live_service`, which drops a destroyed service, but its fallback
  `window.appState` is not checked (`utils/edit_manager.js` `get_app_state`). `window.appState` is only set when an
  app-state service starts (`services/app-state.js` `init`).
- PLAUSIBLE (well supported, not probed): the destroyed service is an EARLIER test's. This test's path never reads
  `appState` (the component's reads come after the point where `load_image` throws), and the module passes alone.
  Whether the frame lands before the test is reported or later is frame timing, so it fails on some runs only.
- Run alone, the module passes in 10 of 10 runs (no earlier test leaves `window.appState` behind). A full `main` shard on develop
  `4aa38c486` locally (`pool=exclude&timingStrict=1`) passed once: 4,124 tests, 0 failures. Neither reproduces the race.
- Deterministic check (temporary probe, not committed): with `window.requestAnimationFrame` recording calls, the test's
  steps schedule exactly 1 frame on close as written on develop and 0 with the fix.

No app failure follows: every place that opens Button Settings passes a button and a board
(`controllers/board/index.js`, `controllers/user/board-detail.js`, `controllers/button-settings.js`), so the steps before
`label_at_open` have no known throw path, and the app-state service is not torn down while the app runs. The frame's
missing guard is recorded under Remaining.

## Fix

The test records `label_at_open` as opening would (`this.tile.get('label')`), so closing an unchanged label schedules
nothing. No assertion changes; the test still checks that a visit ends when the closing work throws.

## Verification

- Module, timing-strict: 3/3 pass.
- `npm run lint:js:ci`: OK, no new findings.
- Full `main` shard locally, timing-strict (`pool=exclude&timingStrict=1`), with the fix: 4,124 tests, 4,094 pass,
  30 skip, 0 fail, no `[late-read]` lines. Same totals as the develop baseline run above. CI's PR runs counted 4,086
  at `175936c19`; the two newer develop commits add at least 20 tests, and the other 18 are not accounted for.
- Not verified: that CI's `ember-shard-main` stays green over many runs; the race was never reproduced locally, so
  the evidence is the frame count (1 before, 0 after), not a red-to-green CI run.

## Adversary review (local substitute, `/adversary-review-local`; the canonical pass did not run here)

Two read-only reviewers (the test change; the claims in this log and the learnings entry). Each finding was then checked
against the code and the CI log, trying to refute it. Nothing blocking. Fixed in this PR (wording only):

- The failure was first described as a timing-strict leak-check failure; it is Ember's assertion as a global failure
  (CONFIRMED from the CI log). Corrected above, in the learnings entry, the commit message and the PR body.
- The learnings advice read as replacing the full-order run with a frame count; `.claude/rules/testing-frontend.md`
  section 7 requires both. Reworded.
- The learnings entry implied the destroyed service was this test's own. Reworded to the earlier test (PLAUSIBLE).
- "Always records `label_at_open`", the 66-line offset and the test-count gap were imprecise. Reworded above.

The test change itself held: no assertion removed or loosened, the stand-in sets the value real opening sets, and the
path the test exists for (`end_dialog_edit` queued before `_runClosing` throws) is unchanged.

## Remaining (pre-existing on develop, not reachable in the app; recorded, not fixed)

- The frame in `_symbol_for_new_label` (`components/button-settings.js`) reads `get_app_state().get('edit_mode')` with no
  destroyed check, and `get_app_state`'s `window.appState` fallback can return a destroyed service. App occurrence: none
  (the service is not torn down while the app runs). Test recurrence: medium; any new test that closes Button Settings
  with a changed label and does not wait a frame or stub `get_app_state` brings this flake back
  (`button-settings-auto-symbol-test.js` stubs `get_app_state` and waits with `nextFrame`). A guard would be
  `live_service` on the fallback or an `owner_gone` check in the frame (`testing-frontend.md` section 5).
- `button-settings-undo-test.js` "closing ends it, so the next edit has its own undo step" leaves
  `editManager.lastChange` set (`utils/edit_manager.js` `save_state`); the module's `afterEach` does not restore it. A
  later test calling `save_state` with the same details on a fresh history would be skipped as a repeat. Occurrence
  today: none found. Recurrence: low.
