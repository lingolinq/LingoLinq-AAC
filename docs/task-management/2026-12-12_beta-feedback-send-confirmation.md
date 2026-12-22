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

## Adversary review (local substitute, 2026-12-12)

`/adversary-review-local`, two slices: the form change, and the test plus the written claims. This is the local
substitute; the canonical `/adversary-review` did not run here. Each finding was checked again after the reviewers
reported.

- **CONFIRMED, Medium. The longer button label recreates the jump on 402 to 414 px screens.** A temporary probe
  rendered the form inside `.beta-feedback-drawer` at widths from 300 to 480 px. With the form 318 to 330 px wide,
  "Uploading recording..." (227 px) no longer fits beside Hide, while "Send beta feedback" (208 px) did, so Send
  wraps and drops 62 px. (The probe used the test page's fallback font; the screen widths in Lexend are below, and
  the "402 to 414 px" first written here was wrong.) The committed test misses it: its scroller has no width and no
  drawer styling.
- **CONFIRMED, Low. Hide then reopen within 1.5 s closes the drawer again.** The drawer is hidden, not destroyed
  (`betaFeedbackDrawerOpen`), so the pending timer still calls `onSubmitSuccess`. The reopened form also shows the
  disabled "Sent" button until the timer fires.
- **CONFIRMED in code, Low. Opening a board within 1.5 s leaves the drawer marked open.** `willDestroy` cancels the
  timer, so `onSubmitSuccess` never runs. Calling it from `willDestroy` instead is not safe for every caller: on the
  signed-out page it would transition to `index` over the person's own navigation. Recorded, not fixed.
- **PLAUSIBLE, Low. Signed-out page: text typed during the 1.5 s is lost to the transition.** Needs a second report
  started within 1.5 s. Recorded, not fixed.
- **CONFIRMED, Low (convention). The test asserts English text and selects Send by a styling class**
  (`.claude/rules/testing-frontend.md` section 4).
- **CONFIRMED, Low. Test 2's "in view" assertions can hardly fail** with the upload preset. They are kept, but they
  are not evidence for the jump fix; test 1 is.
- **REFUTED. "Screen readers may not hear Sent."** The "Thank you!" toast is announced (`app-toast.hbs:2`,
  `role="status" aria-live="polite"`).
- **PLAUSIBLE, Low. Font loading between two measurements could flake test 1.** Not seen in any run.
- **Checked and true:** the cited develop lines, "not introduced by #1515" (`git blame`: `9aa0007c06` and
  `a94c951245`, both before #1515's `1ce02d61c`), test-waiter balance and production no-op, no double send, the
  `.eslint-todo` rows unshifted.

### Findings checked again, then fixed (2026-12-12)

Each finding was challenged before fixing:

- **The wrap, measured in Lexend** (the test page does not load it). Button widths, padding and border included: Hide
  83 px, Send beta feedback 200, Uploading recording... 218, Sending... 122, Sent. Thank you! 176. The gap is 12 px. On
  screens up to 720 px the drawer panel is the screen width less 16 px, with 1rem of padding (`app.scss`, the
  `max-width: 720px` block), so the form is 48 px narrower than the screen. (The 84 px first used here is the desktop
  rule; the second review caught it, and the ranges first written, 379 to 397 and 300 to 378, were wrong.)
  - "Uploading recording..." wraps Send on screens about 343 to 361 px wide, which includes 360 px Android phones;
  - on screens about 265 to 343 px, where Send already sits on its own line, the shorter "Sending..." lets it jump up
    beside Hide. That half is on develop too.
  - Any label change can move the button. **Fixed:** all four labels are rendered in one grid cell
    (`.la-beta-feedback__send-labels`), so the button is as wide as its longest label in every state, in any
    language. Hidden labels are `visibility: hidden`, so they are not part of the button's accessible name.
- **Hide then reopen.** The first fix (Hide ran `onHide`, which cancelled the pending close) covered only Hide; see the
  second review below for the fix that covers every way the drawer closes.
- **Test conventions: fixed.** Assertions read the labels through `i18n.t` with the app's keys, and Send and Hide are
  found by `data-test-send-button` and `data-test-hide-button`.

New tests, each red before its fix and red again when the fix is removed in a throwaway build:

- "the Send button keeps its width whatever it says": in the drawer's styling, the width is the same in the idle,
  uploading, sending and sent states. It was 104 px idle and 114 px uploading before the fix (half-size test frame).
- "hiding the drawer while it says Sent ends the confirmation" (since replaced, see below).

All `beta feedback` tests pass in timing-strict mode: 31 of 31.

## Second adversary review: the fix commit `7291848a4` (2026-12-12)

`/adversary-review-local` on the fix commit only, one slice. Each finding was checked again:

- **CONFIRMED, Medium. The Hide fix covered one way of closing the drawer out of several.** The panel's chevron
  (`beta-feedback-panel.hbs`, `@onClose`) and the drawer tab (`toggleBetaFeedbackDrawer`) only clear
  `betaFeedbackDrawerOpen`, so a pending close still shut a drawer reopened within 1.5 s (a double tap on the tab).
  **Fixed for the class:** the drawer passes `@isOpen={{this.betaFeedbackDrawerOpen}}` through the panel to the form,
  and the form's `didUpdateAttrs` ends a pending close whenever it turns false. `onHide` is removed, so there is one
  mechanism. Test "closing the drawer while it says Sent ends the confirmation" renders the panel and closes the drawer
  through the flag: red before the fix (the drawer closed again), green after, and red again in a throwaway build
  that dropped the panel's pass-through. The wiring in `application.hbs` itself is one attribute and is not under test.
- **REFUTED. "Send overflows a 320 px screen in every state."** The 218 px measured for the widest label already
  includes the button's padding and border; the reviewer added them again. At 320 px the form is 272 px, so the
  button fits on its own line.
- **CONFIRMED, Low. The phone width ranges in this log were wrong** (the desktop panel rule was used). Corrected
  above.
- **CONFIRMED, Low. The log and the code comment overstated the Hide fix.** Corrected with the fix above.
- **Checked and clean:** vertical centring and height of the stacked-label button (`.la-btn` is `inline-flex`,
  `align-items: center`), the accessible name (hidden labels are `visibility: hidden`), `sendState` precedence, waiter
  balance in every path, the tests' fidelity, i18n, the `.eslint-todo` rows, and Rule #0 item 7 (new selectors only).

All `beta feedback` tests pass in timing-strict mode: 31 of 31.

## Third adversary review: the fix commit `564bf298c` (2026-12-12)

Run with `/adversary-review-local` on that commit alone, after merging `develop`. A `@codex review` of the whole PR was
requested at the same time.

- **CONFIRMED, Low. A send that finished after the drawer was closed still started the "Sent" close.** Hide is not
  disabled while sending (`beta-feedback-form.hbs:172`), and `_confirmSent` started the 1.5 s timer whether the drawer
  was open or not. Closing the drawer during a slow upload, then reopening it within 1.5 s of the send finishing,
  showed "Sent" and shut the drawer by itself. The cancel in `didUpdateAttrs` runs only when the drawer goes from open
  to closed, so it never saw this timer. On develop the close ran at once and did nothing to a closed drawer. **Fixed:**
  `_confirmSent` calls the close at once when `@isOpen` is false, as develop did. Test "a send that finishes after the
  drawer was closed does not shut it once reopened": red before the fix (the timer shut the reopened drawer after
  1.6 s), green after.
- **CONFIRMED, Low, mostly pre-existing. Going to a board within 1.5 s of Send leaves `betaFeedbackDrawerOpen` true.**
  The drawer is unmounted on board pages, `willDestroy` cancels the close, and the flag stays set, so the drawer is
  open on the next page that shows it. Going to a board with the drawer open has always left the flag set on develop;
  nothing resets it on a route change. Not fixed: no harm beyond an open drawer, and the fix belongs with that older
  behaviour.
- **Checked and clean:** the modal (`beta-feedback-modal.hbs`) and signed-out page (`templates/beta-feedback.hbs`)
  pass no `@isOpen`, so they keep the timer; `didUpdateAttrs` fires on a change to `@isOpen` alone; waiter balance in
  every path; the toast and the clearing of the form run before `_confirmSent`, so a cancelled close loses neither;
  the replaced Hide-only test was a real change of specification.

All `beta feedback` tests pass in timing-strict mode: 32 of 32. `lint:js:ci` shows the same 11 local-only findings as
develop, none in these files.
