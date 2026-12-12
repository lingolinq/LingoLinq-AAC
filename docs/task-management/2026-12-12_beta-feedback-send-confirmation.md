# Beta feedback: Send jumps the drawer and closes it with no confirmation (KAN-258 staging test)

Branch: `traci/fix/beta-feedback-send-confirmation`, from develop at `1bb9a5edd`.

## Symptom

From Traci's staging test of KAN-258 on 2026-12-12, sending feedback with a screen recording attached. After
Send was clicked, the drawer jumped so the Send button was only partly in view. The drawer then closed, and
nothing in it showed that the click had worked.

## Diagnosis

- CONFIRMED (`components/beta-feedback-form.hbs:157-159` on develop): while the recording uploads, an
  "Uploading recording..." line is inserted in the screen recording section, which is above the Send button.
  The drawer panel is a scroll box (`.beta-feedback-drawer__panel`, `overflow-y: auto`), and the person has
  scrolled down to Send, so the inserted line pushes the button down past the bottom of the view.
  - Reproduced by `tests/integration/components/beta-feedback-form-send-test.js` ("starting the recording
    upload does not move the Send button"): on develop the button moved 12.5 px in the half-size test frame
    (25 px at full size).
- CONFIRMED (`components/beta-feedback-form.js:724-728` on develop): on success, the form clears itself, shows
  the "Thank you!" toast and calls `onSubmitSuccess` in the same step. In the drawer that call is
  `closeBetaFeedbackDrawer` (`controllers/application.js`), so the drawer shuts with nothing in it saying the
  feedback was sent.
- Neither was introduced by #1515 (KAN-258). #1515 lets a recording reach the form far more often, so the
  jump now happens far more often.

## Fix

- The upload status is announced from a visually hidden live region that is always rendered, and is shown on
  the Send button ("Uploading recording...", then "Sending..."). Nothing is inserted above the button.
- After a successful send the button reads "Sent. Thank you!" and stays disabled for 1.5 s, then
  `onSubmitSuccess` runs. The timer is cancelled in `willDestroy`. It is registered with
  `@ember/test-waiters`, so `settled()` waits for it and it cannot land in a later test.
- Both toasts are unchanged ("Sending beta feedback...", then "Thank you!"). The unit test that pins them
  (`beta-feedback-form-recording-test.js`, "sending while a recording runs...") passes unchanged.
- New string: `beta_feedback_sent_button` in `public/locales/en.json`.

## Verification

- Red first: both new tests failed on develop for the reason above.
- Falsified: a throwaway build that put back the visible line and the immediate close failed both tests
  (button moved; "Sent" never shown).
- All `beta feedback` tests pass in timing-strict mode: 29 of 29.
- `lint:js:ci`: the same 11 findings as clean develop in this environment (`no-orphaned-action` in files this
  branch does not touch; CI's lint passes on develop). None from this branch. `ember-template-lint` is clean
  on the template.
- Full-order timing-strict shards: see the PR.

## Not covered

- Not checked in a real browser: the drawer's exact pixel behaviour on staging after the fix. The test frame
  reproduces the mechanism (an element inserted above a scrolled-to button).
- If the person leaves the page during the 1.5 s "Sent" state, the form is destroyed, the timer is cancelled
  and `onSubmitSuccess` does not run. The drawer's open flag then stays set, so the drawer is open (with an
  empty form) when they come back. The feedback itself was already sent. Likelihood: low, since it needs
  navigation within 1.5 s of sending.
