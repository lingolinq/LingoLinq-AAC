# 2026-12-21 Board shudder when a recording stops; beta feedback drawer that fits the screen

Branch `traci/fix/board-resize-and-beta-feedback` from `origin/develop` f437e7750.

Learnings consulted first: `learnings-archive/2026-12.md` "A status line added above a button the person just
clicked pushes it out of view" (measure a layout jump in a test; one-shot timers through `@ember/test-waiters`;
cancel delayed drawer work by its open state) and "beta feedback clear text"; `LEARNINGS-2026-01_to_2026-09.md`
on reacting to layout changes (`ember/no-runloop` is enforced) and on compiling SCSS with dart-sass.

## Part 1: the board shudders when a screen recording stops

### Cause (measured)

On staging (2026-12-21, Traci's Chrome), a `resize` listener in the console logged eight resizes when the app's
Stop recording button was clicked: 849, 852, 856, 879, 883, 895, 903, 905 px. Stopping the recording ends the
tab share, and Chrome's "Sharing this tab" bar slides away in steps.

- CONFIRMED `app/frontend/app/components/button-listener.js:28-42` (develop): every `resize` scheduled its own
  `runLater(..., 100)`, with nothing coalescing them, and each called `computeHeight(true)`.
- CONFIRMED `app/frontend/app/controllers/board/index.js:635-646`: when the new height differs from
  `model.fast_html.height`, the controller drops `fast_html` and runs `editManager.process_for_displaying()`,
  a full rebuild. Each of the eight steps has a new height, so the board was rebuilt up to eight times.
- `ButtonListener` wraps `templates/board/index.hbs` and `templates/user/board-alt/index.hbs`. The board detail
  view (`components/board-detail-grid.js:525-533, 581-583`) already debounces its refit.

### Fix

Each resize clears and restarts one 100 ms timer, so a burst redraws once, after its last step, at the final
height. The timer is a plain `setTimeout` held on the component, with an `@ember/test-waiters` token so
`settled()` waits for it; `willDestroyElement` cancels it. The mobile keyboard guard is unchanged.

Lint: `.eslint-todo` rows for this file are tied to lines 25, 29 and 51. Line 2's `runLater` import became the
`buildWaiter` import and the handler kept its line count, so lines 25 and 51 did not move; the waiter is built at
the end of the file (the `beta-feedback-form.js` precedent). The line-29 `no-runloop` row is now unused, which
the gate treats as harmless. `npm run lint:js:ci`: new=0.

### Tests

`tests/integration/components/button-listener-test.js` (new):
1. A burst of 8 resizes redraws once. Red on develop (actual 8, expected 1), green with the fix.
   Falsified: removing the cancel at the top of the handler fails it again.
2. A single resize still redraws once (passes on both; guards against dropping the redraw).
3. A resize pending when the listener is removed does not redraw (passes on both: `active_tracking` already
   guarded it; this keeps that true).

## Part 2: the beta feedback drawer fits the screen, and no field is required

### Decisions (Traci, 2026-12-21)
- Compact layout, chosen from two mockups: one-line header, faces in one row, one text box, Add screenshot and Record
  screen as two buttons, short notes.
- "Any part" means any feedback field: a face, text, an area, a screenshot, a recording or the video-call box. A
  completely empty form, or one with only a name or email, is not sent.
- The recording consent text keeps its wording and key; it shows once Record screen is clicked (or while a recording,
  a clip or a consent error exists). Consent is Scot's area, so it was not reworded.

### Measured (Playwright against `ember serve` on this branch, panel `scrollHeight` vs `clientHeight`)
| Screen | Before | After |
|---|---|---|
| Phone 390x844 | 2511 px content in 766 | 560 in 560, fits |
| Laptop 1366x657 | 1909 in 565 | 520 in 520, fits |
| Phone landscape 844x390 | 1902 in 298 | 520 in 298, scrolls (accepted) |
With the recording panel open the drawer scrolls on a laptop (715 px); that panel holds the consent text.

### Server
No server change. `ContactMessage` (`app/models/contact_message.rb:91-116`) requires only a subject, which the form
fills with "Beta feedback" when the text is empty (`_subjectFromFeedback`); the area defaults to `other`, the
severity to `minor` (`_severityForReaction`), and the reaction is optional. The two required checks were only in the
browser (`beta-feedback-form.js` `submit_feedback`, develop lines 631-637). `workflow_context` is no longer sent;
the server stores only keys that are present.

### Build
A helper agent built the template, JS and SCSS from a written spec; I reviewed the diff and the screenshots, and made
three changes after it:
1. The existing test "a successful send says so in the drawer before it closes" failed on "and so is its bottom".
   Measured with a throwaway probe: Send's bottom edge was 0.17 px past the furthest the box scrolls, before the click
   as well as after (fractional heights; root font 10px). Fixed with `padding-bottom: 4px` on `.la-beta-feedback__actions`
   (room for the focus ring too). The test was not edited.
2. The recording panel, shown because a clip was attached, disappeared when the send cleared the clip, collapsing
   content above Send during "Sent". It now stays until the drawer closes (`keepPanel` in `submit_feedback`; reset in
   `_confirmSent` and `didUpdateAttrs`). New test "the recording panel stays while it says Sent, and is closed when the
   drawer next opens": falsified by setting `recordingPanelOpen: false` at the send (fails on "still shown while it says Sent").
3. The face labels were `font-size: 1rem` (10px) on the full page, also on develop; the merged rule is now 15px.
   "Area (optional)" became "Area", since the menu already says "(optional)".

### Tests
- New (each red on develop's JS first, per the agent's run): an empty form is not sent and says what to add; the
  message goes once something is added; only a face sends; a few characters of text send (and no `workflow_context`);
  only the video-call box sends; a clip without consent is still not sent (passed before too: existing behaviour).
- Changed (spec changed: the second text box was removed by the approved layout): in "the text boxes are empty when the
  drawer is opened after a send", "the text boxes cannot be typed in while the feedback is sending" and "the text boxes
  keep the text and can be typed in after a failed send", only the `#beta_workflow_context` / `workflow_context` steps
  and assertions were removed; every `#beta_general` assertion is kept.
- Runs (timing-strict): beta feedback 42/42, beta-feedback 2/2, button listener resize 3/3, modal close 12/12.
  `lint:js:ci` new=0; `ember-template-lint` clean; sass compiles.

## Review: /adversary-review-local (local substitute; the canonical /adversary-review did not run here)

Three read-only reviewers on commits e795a3478..68493dca3 (resize fix; form behaviour and markup; stylesheet). No
Critical or High. Each finding checked by me:

| # | Finding | Label | Action |
|---|---|---|---|
| S1 | "Frustrating" spills out of its button on narrow phones (reported Medium, estimated) | CONFIRMED at 320 px (96 px of content in 89), fits exactly at 360 px; Low | Fixed: `flex-wrap: wrap` on the face button, so the label goes under the face only when it does not fit. Remeasured 320/360/390: no button overflows |
| B1 | "Record screen" did nothing while a clip or recording held the panel open; no `aria-controls` | CONFIRMED | Fixed: not offered while a recording or clip holds the panel; `aria-controls="beta_recording_panel"`. New test, red first; falsified by restoring the old condition |
| B4 | Nothing said paste or drop still work (the drop box's hint went) | CONFIRMED | Fixed: "You can also paste or drop a file." added to the limits line (its key is new in this branch) |
| R3 | Resize test 1 counted redraws but not that the redraw came after the last step | CONFIRMED | Fixed: the test records the step the redraw saw (8 of 8) |
| S2 | Header kept 35 px for the 44 px close button | CONFIRMED, cosmetic | Fixed: 52 px |
| R1 | A long window drag redraws only when the drag stops | CONFIRMED, by design (the shudder fix) | Recorded |
| R2 | Resize test 3 does not catch removal of the new cancel in `willDestroyElement` (`active_tracking` already guards the redraw) | CONFIRMED | Recorded; the cancel also ends the test waiter |
| B3 | The empty-form message comes back if text is typed and deleted after a refused send | CONFIRMED, minor | Recorded |
| B5 | A screenshot still being read when Send is clicked counts as no feedback | PLAUSIBLE (reads take milliseconds; on develop the same race sent the feedback without the image) | Recorded |
| B2 | Form text survives a sign-out without a reload on the persistent drawer | PRE-EXISTING (all fields, on develop) | Recorded, not this PR |
| S3 | The face buttons' focus ring is faint | PRE-EXISTING | Recorded, not this PR |

Runs after the fixes (timing-strict): beta feedback 43/43, beta-feedback 2/2, button listener resize 3/3, modal close
12/12; `lint:js:ci` new=0; template lint clean; sass compiles.

## Review: canonical dual review on PR #1637

Preflight: `bash ~/ai-company-brain/scripts/review-preflight.sh pr 1637 lingolinq/LingoLinq-AAC`, exit 0 (no
data-bearing paths). Both passes reviewed only its DIFF_FILE.

`REVIEWED=PR lingolinq/LingoLinq-AAC#1637 at 7fc2e5006cf9eaf8ab98618b9ec1e13361c398b2`

- `/review-pr` (senior-dev): **approve with follow-ups**. No fix-before-merge. Consent move checked: no safeguard
  bypassed.
- `/adversary-review` (red team): **block**, one High.

| Finding | Pass | Label (mine) | Action |
|---|---|---|---|
| "Add screenshot" found the file input with `document.getElementById`. The hidden drawer form is mounted on every page with a header, before `#content`, so on `/beta-feedback` the page's button opened the drawer's picker and the screenshot went to the hidden form (and out with a later drawer send). New in this PR: the visible input used to be clicked directly | both (adversary: High; senior-dev: Medium, plausible) | CONFIRMED: new test rendering two forms, red with the old lookup (the first form's picker opened) | Fixed: the button's own form's input (`event.currentTarget.closest('form')`), same line count so no lint row moved. Falsified: restoring the page-wide lookup fails the test |
| Empty-form error not tied to the text box (`aria-invalid`, `aria-describedby`) | senior-dev, Low | CONFIRMED | Follow-up |
| On `/beta-feedback` the validation focus goes to the drawer's text box (`getElementById('beta_general')`) | adversary, Low | PRE-EXISTING (the old details error used the same lookup) | Follow-up |
| Resize test 3 does not catch removal of the cancel | senior-dev, Low | CONFIRMED (same as R2 above) | Recorded |
| Consent bypass, under-13 text, server consent checks, no-required-fields, `workflow_context` removal, resize debounce | both | clean | none |

After the fix (timing-strict): beta feedback 44/44; `lint:js:ci` new=0.

### Round 2: `/adversary-review` on the fix

Preflight exit 0. `REVIEWED=PR lingolinq/LingoLinq-AAC#1637 at 3d1700387ead3e9ce2e3d218374175a848b9e288`

**Ship with follow-ups.** The round-1 High is fixed on the page, modal and drawer paths, by mouse and keyboard; the
test reproduces production's DOM order and fails on the old lookup. Follow-ups, both Low and PRE-EXISTING (same lookups
on develop): the other page-wide `getElementById('beta_feedback_attachments')` clears (`beta-feedback-form.js` 368,
377, 391, 426, 554, 615, 720) reach the drawer's input on `/beta-feedback`, so re-picking the same file there can do
nothing; the validation focus `getElementById('beta_general')` (645) and the `for="beta_general"` label have the same
problem. Fix as a class: reach every input through the form that owns it.
