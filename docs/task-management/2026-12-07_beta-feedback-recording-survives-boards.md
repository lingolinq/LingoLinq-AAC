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
- Sign-out reloads the page on every path (`services/session.js` `reload`, `location.reload`),
  so app-lifetime state is dropped on logout; a clip kept in a service cannot follow the
  person to another account on a shared device.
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

Not done (decision for Traci): an in-app "Recording... Stop" control on board pages. It would be
a floating element on a board, which #1404 removed on purpose.

## Verification

- Lint: the new service and test file are clean. `node scripts/eslint-todo-gate.js` reports 4
  "new" rows, all in `components/beta-feedback-form.js` and all line shifts of grandfathered
  findings, checked with `eslint --stdin` on develop's file vs this branch's:
  develop 488/631/681/687/726/846/846:43; branch 386/506/644/644:43 (same rule, column,
  severity). The three missing ones are the `run()` calls that moved to the service and no
  longer use `run`. The rows are not re-anchored in `.eslint-todo` without approval (Rule #0.14).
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
