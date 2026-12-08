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

(filled in below as it runs)
