# Beta feedback screen recording survives opening a board (#1479, KAN-258)

Branch: `traci/fix/beta-feedback-recording-survives-boards`, from `origin/develop` @ 93cd07e03.

## Report

Scot, 2026-12-06: start a screen recording from the Beta feedback form, open a board (Speak
Mode especially), and the recording stops by itself, a toast says "Recording attached. It will
upload when you send feedback.", and the form is empty when you come back.

## Diagnosis (CONFIRMED on develop @ 93cd07e03)

- The drawer and the form inside it are not rendered on any board page:
  `templates/application.hbs:1567` wraps the drawer in
  `{{#unless this.hide_beta_feedback_on_boards}}` (`controllers/application.js:204`). That
  wrapping came from #1404 (#1399 section 9, 2026-12-02), on purpose: the template comment
  says a drawer left mounted would follow the user onto a board with its trigger gone.
- "Hide feedback form" does NOT unmount anything: it only toggles `betaFeedbackDrawerOpen`,
  which switches CSS classes and `inert` (`application.hbs`, `#beta-feedback-top-drawer`). So
  the only unmount is the route change onto a board (or off the `beta-feedback` page).
- All recording state lives on the component (`components/beta-feedback-form.js:26-38`, plus
  `mediaRecorder`, `recordingStream` and the stream refs set in `startRecording`).
- `willDestroy` (`beta-feedback-form.js:617`) calls `recorder.stop()`. `onstop`
  (`:686`) then builds the Blob on the dying component and calls
  `modal.success("Recording attached...")`. The next form is a new component with empty state.
  That is the whole bug: the toast is true for an object nobody can reach any more.
- Sign-out reloads the page, EXCEPT with `auth_spa_transition` on (off by default), where
  `services/session.js` moves to `index` and calls app-state `clear_user_state` with no reload. A
  clip in a service would reach the next account there, so `clear_user_state` resets it. (An
  earlier version of this log said every path reloads; the review found that wrong.)
- `window.LingoLinqBetaFeedbackRecordingActive` (`utils/speecher.js:434`) switches speech to a
  capturable path while recording. Keeping the recording running on a board is what makes
  Speak Mode audio land in the clip, which is the recording's stated purpose.

## Fix

Move the capture lifecycle and the clip into a service (`services/beta-feedback-recording.js`),
the same pattern as `services/copy-progress.js` (state that must outlive a component that
route changes destroy). The form reads and writes the same property names through aliases, so
its template is unchanged. `willDestroy` no longer stops the recorder. The drawer stays off the
board pages (no change to #1404's decision); while on a board, the browser's own
"Stop sharing" control ends the recording, and the clip is waiting in the form afterwards.

On board pages a small round stop button (`components/beta-feedback-recording-control`) shows while a
recording runs (Scot's suggestion in #1479; Traci agreed 2026-12-10). A first version, a labelled
"Recording... Stop recording" pill at the bottom left, covered yes, done and no on Vocal Flair 60, so it
became one 48px button at the bottom right: over the Modern board's side panel, and over a corner of the
last button on the Basic board.

## Verification

- Lint: the new service and test file are clean. `node scripts/eslint-todo-gate.js` reports 4
  "new" rows, all in `components/beta-feedback-form.js` and all line shifts of grandfathered
  findings, checked with `eslint --stdin` on develop's file vs this branch's:
  develop 488/631/681/687/726/846/846:43; branch 386/506/644/644:43 (same rule, column,
  severity). The three missing ones are the `run()` calls that moved to the service and no
  longer use `run`. The four rows were re-anchored
  in `.eslint-todo` with Traci's approval; the gate then reports 0 new.
- New tests in `tests/unit/components/beta-feedback-form-recording-test.js` (own file, so the
  existing test file's rows do not move), registered in `tests/test-helper.js`.
- Targeted run (`ember test --path <test build> --filter "beta feedback"`, Node 22.23.5):
  18 tests, 18 pass, 0 fail, 0 skip (the 5 new tests, the 4 existing form tests, the 9
  off-boards controller tests). Port 7357 was taken by another session's run, so `--test-port 7381`.
- Falsified with mutants (two builds): M1 form `willDestroy` stops the recorder (develop's root
  cause), M2 `onstop` keeps no clip, M3 a failed start drops the attached clip, M4 `clear()`
  keeps the clip. Every new test failed on its own assertion ("still recording after the form is
  gone", "the clip is in the form opened afterwards", "the next form shows the recording as
  running", "the earlier clip is still attached", "expected falsy"). Source restored from the
  commit and the served bundle checked for leftovers.
- In-app (Playwright, headless Chromium with `--auto-accept-this-tab-capture`, local stack from
  this worktree: Rails 5006, `ember serve` 8196, signed in as `example`): start a recording in
  the drawer, open the home board in-app (`user.board-detail.index`; the drawer is out of the
  DOM there), come back.
  - Fixed: the recording kept running on the board (size grew to ~400 KB); stopping it from the
    form afterwards attached the clip; ending the capture on the board (the browser's "Stop
    sharing", sent as the track's `ended` event) attached the clip there, with the "Recording
    attached" toast, and the form showed it on return.
  - Baseline (develop's `beta-feedback-form.js` swapped in, bundle rebuild confirmed): the
    recording was gone on return in both scenarios and no clip was attached. In the dev build
    no toast fired (I think the destroyed-component `set` asserts first); Scot's toast is the
    production build, where assertions are stripped.
- Not tested: a real browser's own "Stop sharing" bar (simulated by the `ended` event), Safari,
  the installed apps (Cordova/Electron have no `getDisplayMedia` path offered here).

## Adversary review (f2801eafc): nothing blocking, 2 Medium and 4 Low

- Fixed: sign-out reset; Send or Remove during a recording bringing the clip back; a throwing
  `start()` leaving "Recording..." stuck; upload results lost when the form is gone; the unrealistic
  test fake.
- Not fixed: no automatic stop at the 100 MB cap (new behaviour).
- Two mistakes caught on the way. The sign-out reset was first appended after a `//` comment on the
  same line, so it never ran, and lint and the tests stayed green because they called the service
  directly; it is now tested through the real `clear_user_state`. And a mutant showed the upload test
  passed without its fix, because the form was not destroyed yet when the upload ended.
- Final run: `beta feedback` 26 of 26, `clear_user_state handoffs` 9 of 9. Each fix's mutant fails a test.
- In the app after the review fixes (Playwright, same local setup): the stop button appears on the Modern
  and Basic boards in Speak Mode, not on the home page; it stops the recording, shows the toast, goes away,
  and the clip is in the form. (Send during a recording discarded it at this point; see the PR review below.) Calling the real `clear_user_state` during a recording clears the recording, clip and consent.
- Not covered: the stop button is a dwell target on the Modern board only, is not a switch-scanning target, and a copy or sync notice in the same
  corner covers it until dismissed. The browser's own "Stop sharing" works in both cases.

## PR reviews (9e639b2a0, PR #1515)

- Both reviews found that Send during a recording threw the recording away, which is #1479's own loss by
  another route, and that a test pinned it. Send now stops the recording, waits for the clip and sends it.
- A recording stopped on a board and over 100 MB showed nothing; it now shows the error.
- Left: a sign-out while the microphone prompt or an upload is pending (needs `auth_spa_transition`, off by
  default); Enter or Space on a focused control in Speak Mode types a space (already so for other controls).
