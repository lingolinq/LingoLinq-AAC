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
| B2 | Form text survives a sign-out without a reload on the persistent drawer | ~~PRE-EXISTING (all fields, on develop)~~ Corrected 2026-12-31: not reachable. See "Follow-ups checked and fixed" below | Recorded, not this PR |
| S3 | The face buttons' focus ring is faint | ~~PRE-EXISTING~~ Corrected 2026-12-31: not faint. See "Follow-ups checked and fixed" below | Recorded, not this PR |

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

## Part 3: the beta feedback drawer and page restyled (2026-12-28)

Asked by Traci in a run of screenshot reviews: polish the drawer header, then make the faces glass, then modernize
the rest of the form "consistent with our modern design, even more modern", then bring the page in line with the
drawer, and on the page drop the redundant "LingoLinq BETA" badge and the checklist, fill the screen on a phone, and
tighten the header. Styling only: no behaviour, data or server change, so no flag (a change to a shipped feature).

### Decisions (Traci)
- "Frustrating" reads **"Rough"** (too wide). Only the label: the reaction id stays `frustrating`, so
  `ContactMessage::BETA_FEEDBACK_ALLOWED_REACTIONS`, `_severityForReaction` and the staff email are unchanged. Other
  locales keep their translation of "Frustrating" until updated (`public/locales/*.json`, key unchanged).
- On a phone every face tile stacks its face above its label, so the three always match.
- On a phone the page fills the screen below the navbar: no frame, card or side gutters.
- No badge and no checklist on the page; the title sits on a tinted band with the icon.

### What changed
- **One look, two layouts.** The drawer-only look rules (`.beta-feedback-drawer …`) now apply to the form wherever it
  is (`.beta-feedback-panel …`: drawer, modal, page); only the drawer's compact spacing, its edge-to-edge header and
  footer bands and its 14px text floor stay `.beta-feedback-drawer`. The page's own white-tile rule and its old
  chosen ring were removed. The Support page's button rules now skip this form
  (`.la-support-form__actions:not(.la-beta-feedback__actions)`), so Support keeps its own buttons.
- **Font and controls:** Lexend on `.beta-feedback-panel`; filled 14px-radius text box and dropdown; labels 14px/600
  navy; hints `$brand-slate-gray` (4.8:1).
- **Faces:** glass tiles (translucent white, lit top edge, sheen, soft shadow) on a green-amber-red wash; per-tone
  hover and chosen states from one `@each`. No `backdrop-filter`: the wash behind is flat, so a blur shows nothing and
  costs paint time on old devices.
- **Attachments:** a dashed drop zone, glass pill buttons with icons, the hint beside them where it fits.
- **Video call:** the checkbox drawn as a switch (`role="switch"`, `aria-checked`), still a real checkbox.
- **Notes:** one block with a lock icon. **Buttons:** Send a blue gradient (white on #2B6FB8 is 5.1:1); Hide and
  Go to Support glass; on a phone they fill the row.
- **Headers:** the drawer's header is the dialogs' band (`.modal .md-modal-header` gradient, hairline) with an `h3`
  title (an `h2` takes the global `h2 { font-size: 25px !important }`). The page's title sits on a rounded band.
  Both use `components/beta-feedback-icon.hbs` (new, template-only): a chat bubble with a sparkle in a glass chip.
  The drawer's close button is glass too.
- **Page on a phone:** the workspace frame is all `!important` and shared app-wide, so its phone side padding and
  corners (`.md-workspace`, 820px rule) and the Support workspace's border and shadow now come from variables whose
  fallbacks are the old values; only `.la-wrapper--beta-feedback` (new, `templates/beta-feedback.hbs`) sets them, at
  480px and below. The page's top margin likewise (`--beta-feedback-hero-margin-top`).
- **Header space:** the title row no longer carries `la-hero-title-wrap` (23px below it), the card's section padding
  is dropped on this page, and the header's bottom gap is 1rem.

### Measured (Playwright against `ember serve` on this branch)
| | Before Part 3 | After |
|---|---|---|
| Drawer, phone 390x844 | 589 in 589, fits | 642 in 642, fits |
| Drawer, laptop 1366x657 | 520 in 520, fits | 549 in 565 available, fits |
| Drawer, phone landscape 844x390 | scrolls 222 | scrolls 251 (accepted) |
| Page, phone 390x844 | frame and 37px gutters each side | edge to edge; Send ends at 830 of 844 |
| Page header space, laptop | 46px above the title, 47px below | 30px above, 19px below |
- Face tiles at 320, 360, 390 px: all three stacked and the same height; at 481 px all three beside.
- Support page on a phone: workspace 12px sides, 20px corners, border and shadow, card at x=37 (unchanged). Both
  pages at 1366 px: unchanged frame.
- The navy focus ring on the text box is the app's global `#within_ember :focus-visible` ring (`!important`),
  pre-existing and app-wide; kept.

### Checks
beta feedback 48/48, modal close 12/12, support 93/96 (3 skipped, untouched files), button listener resize 3/3;
`lint:js:ci` new=0; `ember-template-lint` clean on the four templates; sass compiles; `git diff --check` clean.

### Not done
- ~~Part 3 has not been through review~~: reviewed 2026-12-28, see "Review of Part 3" below.
- ~~The PR description does not describe Part 3 yet~~: it does since 2026-12-28.
- The board-shudder fix has not been seen in a real browser: Chrome's "Sharing this tab" bar cannot be raised by
  automation, so it waits for manual step 3 in the PR (record on staging, stop, watch the board).
- Now unused in `public/locales/*.json`: `beta_feedback_eyebrow`, `beta_feedback_checklist_aria`,
  `beta_feedback_checklist_what`, `beta_feedback_checklist_felt`, `beta_feedback_checklist_attach`.
- Other locales still say "Frustrating" (key unchanged).
- ~~A stray duplicate `git stash` entry in this worktree~~: dropped 2026-12-29 after checking it held only content
  the commits had replaced (the badge, the checklist, the old icon and frame styles).

## Review of Part 3 (2026-12-28)

`/review-pr` senior-dev pass, `REVIEWED=PR lingolinq/LingoLinq-AAC#1637 at 5204b3a673c29b883d4561e86651f3b91908ad8e`
(PII preflight exit 0). Verdict: approve with follow-ups. A Codex connector review was requested on the PR. Each
finding was then checked against the code and the running app before acting on it:

| Finding | Verdict | Action |
|---|---|---|
| Drawer scrolls 5px sideways at 720px and below (Medium) | CONFIRMED, introduced by Part 3. The 720px rule sets the panel's padding to `1rem`; the header and actions bands reached out by `1.5rem`. Reached on a phone through the menu's "Beta feedback" item: `scrollWidth` 379 vs `clientWidth` 374 at 390px, and the icon chip and Hide clipped when scrolled. | Fixed: the side padding is `--beta-feedback-panel-pad-x` on `.beta-feedback-drawer__panel` (1.5rem, 1rem at 720px and below), and the bands reach out by the same variable. |
| `aria-checked` on the native checkbox drawn as a switch (Low) | Real deviation from ARIA in HTML, but not reachable: one property drives both `checked` and `aria-checked`, the input is never disabled, and nothing reads the attribute. | Recorded, not changed. |
| Other locales still say "Frustrating" (Low) | Refuted as a defect of this PR: each locale keeps the source text after `[[` (`Frustrante [[ Frustrating`), so the translation tooling sees the 13 entries are stale. | None. |

After the fix, measured on `ember serve` at 320, 390, 720, 721 and 1366px, normal and Speak Mode drawers: no
sideways scroll, both bands meet the panel's edges exactly, the icon lines up with the form and Send with its right
edge. Vertical sizes are unchanged (only the side padding is a variable; 320px and Speak Mode at 1366x657 scrolled
before too).

## Merge (2026-12-29)

- A second Codex connector review, requested on `d9b3c7008`, found no major issues.
- CI on `d9b3c7008`: every check passed or was skipped, and GitHub showed the PR as mergeable with nothing pending.
- Squash-merged into `develop` as `19fcce610`, pinned to head `d9b3c7008` so nothing pushed later could ride along.
- GitHub deleted the remote branch on merge; the local branch and the `LingoLinq-AAC-board-resize` worktree were
  removed afterwards.
- Still open after the merge: manual step 3 in the PR on staging (record, stop, watch the board), the only
  real-browser check of the shudder fix; and the Low follow-ups listed under "Not done" in Part 3.

## Follow-ups checked and fixed (2026-12-31)

Each follow-up above was checked against develop `d1f70b885`: is it still there, who hits it, how likely it is, and the
harm. No commit after `19fcce610` touches the beta feedback files or `button-listener.js`. Two corrections, then the fixes.

### Corrections

- **B2 is not reachable.** Sign-out reloads the page by default (`auth_spa_transition` is available but not enabled,
  `lib/feature_flags.rb`). With that flag on, `clear_user_state` sets `sessionUser` and `currentUser` to null
  (`services/app-state.js`), and the drawer sits inside `{{#if (or this.app_state.currentUser this.app_state.sessionUser)}}`
  (`templates/application.hbs`), so the form is destroyed. The recording, clip and consent live in the
  `beta-feedback-recording` service, which is reset at sign-out. The next person on a shared device starts with a new form.
- **S3 is not faint.** The local teal ring loses to `#within_ember *:focus-visible:not(...)` in `styles/app.scss`
  (`!important`, higher specificity), which draws a 3px navy ring. The drawer and the page are inside `#within_ember`.

### Fixed (branch `traci/fix/beta-feedback-page-form-ids`)

- **Two forms shared every id** (the round-2 follow-up, as a class). On `/beta-feedback` a signed-in person has the hidden
  drawer's form, mounted first, and the page's form, with the same nine ids. So the "What happened?" and "Area" labels named
  the drawer's fields, the empty-form focus went to the drawer's text box (inert, so focus stayed on Send), and every clear of
  the file picker cleared the drawer's (re-picking the same file after Remove, a send or a refused file did nothing). Each
  id now comes from `fieldIds` in `components/beta-feedback-form.js`, with the suffix the mount site passes
  (`@idSuffix="drawer"` in `templates/application.hbs`, `"modal"` in `components/beta-feedback-modal.hbs`); the page passes
  none and keeps today's ids, so every existing test and selector is unchanged. The seven picker clears go through
  `_attachmentsInput()`.
- **The empty-form message is tied to the text box:** `aria-describedby` points at the message while it shows. Not
  `aria-invalid`, because a face or a screenshot also clears the message, so the text box alone is not what is wrong.
- **`aria-checked` kept** on the native checkbox drawn as a switch: `ember-template-lint`'s
  `require-mandatory-role-attributes` requires it with `role="switch"`, and one property drives both it and `checked`.
- **Five unused locale keys removed** from all 19 locale files: `beta_feedback_eyebrow`, `beta_feedback_checklist_aria`,
  `beta_feedback_checklist_what`, `beta_feedback_checklist_felt`, `beta_feedback_checklist_attach`. No code uses them.

### Kept as they are

- R1 (a long drag redraws when it stops): this is the shudder fix. B3 (the empty-form message comes back after typing and
  deleting): the message is right. Dropped.
- R2 (resize test 3 does not catch removal of the cancel) and B5 (a screenshot still being read when Send is clicked):
  recorded. B5's window is milliseconds and the same race was on develop before #1637.

### Tests

Four new tests in `tests/integration/components/beta-feedback-form-send-test.js`, written first and red on develop for the
reason each tests: no id is used twice and every label, `aria-controls` and `aria-labelledby` stays inside its own form;
an empty send on the page form focuses that form's text box; a refused file clears only the page form's picker; the
empty-form message is named by the text box's `aria-describedby`.

The picker test watches the page input's `files`, not its `value`: `triggerEvent` with `files` replaces that input's
`value` setter with its own and empties `files` when the value is cleared (`@ember/test-helpers` `buildFileEvent`), so a
spy on the triggered input's `value` never fires.

### Review: /adversary-review-local (local substitute; the canonical passes did not run here)

One read-only reviewer on the branch diff. No Critical, High or Medium, and no regression. Checked by me:

| Finding | Label | Action |
|---|---|---|
| A refused send with a recording but no consent scrolls to the consent line but focuses nothing: the target is a `<label>`, and the focus step focuses only inputs (`beta-feedback-form.js` submit) | CONFIRMED, PRE-EXISTING (same on develop; the lookup now reaches the right form) | Recorded |
| The text box's `aria-describedby` names a `role="alert"` banner, so a screen reader may read the message twice after a refused send | PLAUSIBLE (needs a VoiceOver or NVDA pass) | Recorded; the description still helps when the person returns to the box |

Clean: no hard-coded id or aria reference left in the form, panel or modal; no e2e spec, QA script, Rails view or style
selects the old ids; all three mount sites covered; `this`/`_this` right at each of the seven picker clears; no
`aria-describedby` is rendered while the message is hidden; only the import and the four appended tests changed in the
test file.
