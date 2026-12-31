# 2026-12-13 Classic board page: a refused save looks saved

Branch `traci/fix/classic-board-save-failure` from `origin/develop` 3e23d44a8.

## Problem (reproduced on production, test account, throwaway board)

On the Classic (Basic) board page, with the account switched to the Classic view: Edit Board,
change a button, Save, with the board PUT refused. Result:

- edit mode closed at once and the edited label stayed on screen;
- "Failed to save board" showed from 0.2 s to 3.0 s after the click, then went away;
- after a reload the board showed the original label.

The same check on the Modern page (the default) does not lose the edit: it stays in edit mode
until the server answers, and "Exit to Home" asks "Discard Changes?". Production request logs
(last 60 days) show no board save from real use refused; the two firewall refusals on 2026-11-15
were an automated scan, not saves.

Method caveat: the scripts' "server" check used `findRecord(..., {reload: true})`, which reads the
local store (LEARNINGS: "`findRecord(..., {reload: true})` never reaches the network"). Only the
fresh-page reloads are server reads. Any claim that "a later save carries the earlier edit" is
therefore UNVERIFIED and nothing below depends on it.

## Fact sheet

(a) Where is the decision READ?
- `controllers/board/index.js:358` `this.appState.toggle_mode('edit')` runs before the save starts
  (`board.save()` at :383). CONFIRMED.
- `toggle_mode` is a toggle: called in edit mode it persists `current_mode` back to `last_mode` or
  `default`, clears `board_layout_mode` and `copy_on_save` (`services/app-state.js:1762-1775`);
  called outside edit mode it ENTERS edit mode (:1777-1800). CONFIRMED.
- `appState.edit_mode` is computed from `stashes.current_mode` (`services/app-state.js:3505`).
  CONFIRMED.
- Failure handler `controllers/board/index.js:402-404`: `console.error` and
  `modal.error(i18n.t('board_save_failed', ...))` with no sticky flag, which `utils/modal.js:527-534`
  sends to `show_toast` for 3000 ms. CONFIRMED.

(b) All shapes and writers
- Save outcomes: resolves (online success, or offline where the persistence adapter stores the
  record locally and resolves); rejects (403, 500, 401-shaped errors, network reset, 20 s timeout).
  CONFIRMED for 403, 500 and reset by the production runs; offline-resolve from
  `utils/persistence.js` updateRecord (reviewer cite, not re-read here: ASSUMED, not load-bearing).
- Early returns before line 358: `save_after_media` waiting for uploads (:264-273) and the
  `copy_on_save` branch, which hands off to `tweakBoard` with its own failure message (:354-356).
  CONFIRMED. Both are out of scope.
- Other writers of edit mode while a save is in flight: Cancel (`resetBoard`,
  `controllers/application.js:1413-1420`, toggles edit and rolls back the model), entering speak
  mode, navigation. Today none can overlap with a pending save in edit mode, because edit mode is
  already closed when the save starts. CONFIRMED by reading.
- Guards keyed on edit mode: `willTransition` on `routes/board/index.js:242-247` and
  `routes/user/board-alt/index.js:219` blocks leaving while in edit mode; the media observer at
  `controllers/board/index.js:253-254` cancels pending uploads when edit mode closes. CONFIRMED.

(c) Cross-file claims
- Classic and legacy board pages both use `controller:board/index`
  (`routes/user/board-alt/index.js:18-19`). CONFIRMED.
- The toolbar Save and the More menu Save call `saveButtonChanges`
  (`templates/application.hbs:949,957` -> `controllers/application.js:1410-1411`). CONFIRMED.
- ~~A flash can be sticky and carry an action button~~ WRONG (review round 1): `components/flash-outlet.hbs:5-15`
  tests `sticky` before `actionText`, so a sticky flash always shows "Got It", and "Got It" runs the action
  callback (`flash-outlet.js:56-65`). CONFIRMED by reading. Pre-existing; `services/content-grabbers.js:3190-3203`
  hits it today. Out of scope here, recorded for follow-up.
- `hasDirtyAttributes` is not a usable "unsaved" signal: the production run showed it true right
  after entering edit mode, before any edit. CONFIRMED.

## Candidate fixes

A. Leave edit mode only after the server confirms (what Modern does).
   - Needs a guard against a second Save while one is in flight (each success would toggle edit
     mode, and two toggles put the user back in edit mode), and must exit only if still in edit
     mode (Cancel during the save already toggled it off).
   - New risk: an edit made while the save is in flight is not in the saved state, and closing
     edit mode on success leaves it unsaved. Today that cannot happen. Blocking edits during the
     save needs new UI on the Classic page.
   - While saving, leaving the board is blocked by the willTransition guard.
   - On old, slow devices Save appears to do nothing until the server answers, unless a "Saving"
     state is added.

B. Keep today's immediate exit; on failure, re-enter edit mode if the person is still on that
   board and not in speak mode, and show a sticky message.
   - Re-entering edit mode resets `button_locale` and other edit state (`app-state.js:1777-1800`);
     the localized-edit branch (:288-347) has already rewritten buttons and translations, so
     re-entry with those is untested ground.
   - Must not pull a person out of speak mode mid-sentence.

C. Keep the flow; replace the 3-second toast with a sticky error carrying a "Try again" action
   that re-saves the same board record, reusing the same success and failure handlers.
   - Smallest change; no edit-mode juggling, no new loss path, nothing new on slow devices.
   - The edit still looks saved until the person reads the message, but the message stays until
     dismissed, and Try again saves what is on screen.
   - Lost if the person dismisses it and then reloads.
   - Try again must re-run the success steps (image_urls merge, cache drop, locale persist), so
     the save and its handlers move into one helper called by both Save and Try again.

Recommendation (round 0): C. REJECTED by review round 1, findings verified:
- C would show "Got It" not "Try again", and dismissing would run a hidden re-save (fact above).
- C's retry runs `editManager.process_for_displaying()`, which rebuilds from the model even in edit mode (its
  edit-mode return is commented out, `utils/edit_manager.js:1957-1960`): edits made after the failure are wiped.
- The retry closure outlives the page (nothing clears a sticky flash on navigation) and carries `update_locale`.

## Revised proposal (round 1): A, with Modern's saving overlay

1. `saveButtonChanges` no longer calls `toggle_mode('edit')` before the save. On success, it closes edit mode
   first (only `if(appState.get('edit_mode'))`, so a toggle never re-enters it), then runs the existing success
   steps in their existing order. On failure it stays in edit mode and shows the existing message.
2. A `board_saving` flag on `controller:board/index`, set just before the save and cleared in both handlers. A
   Save while it is set returns at once (no second PUT, no second toggle).
3. While `board_saving` is set, the Classic page shows the same full-screen "Saving Changes..." overlay as Modern
   (`templates/user/board-detail.hbs:1459-1466`, global styles `styles/app.scss:72844-72900`, key
   `board_detail_saving_changes`). Extract that markup into one template-only component used by both pages, class
   names unchanged. The overlay is `position: fixed` with z-index 9999, so it blocks edits, Save, Cancel and
   navigation clicks for the length of the save; that closes the in-flight-edit, double-Save and Cancel-mid-save
   paths that A otherwise opens.
4. With edit mode still on after a failure, the existing `willTransition` guards keep the person on the board
   with Save and Cancel available, as on Modern.

Not changed: the copy_on_save branch (returns before any of this), save_after_media (re-enters before the flag is
set), the failure message text and duration (Modern parity), the flash-outlet bug (separate).

Risks:
- Close of edit mode moves from before the save to after it; anything that relied on edit mode being off while
  the PUT is in flight. Callers: only `controllers/application.js:1411` (toolbar Save). CONFIRMED by grep.
- On the 20 s timeout path the overlay stays up until the request gives up (Modern has the same).
- The media observer (`controllers/board/index.js:253-254`) now fires after the save instead of before it;
  uploads have already finished by then (save_after_media).

Red test (unit, `controller:board/index`, queryLog PUT fixtures as in `board-save-board-cache-test.js`, with an
appState stub whose `toggle_mode('edit')` really toggles `edit_mode`):
1. PUT rejects: `edit_mode` still true, `board_saving` false, failure message shown.
2. PUT resolves: `edit_mode` false, `board_saving` false. (Kills "never leave edit mode".)
3. PUT pending: `board_saving` true; a second `saveButtonChanges` records no second PUT and no toggle.
Mutation that must turn 1 red: restore the toggle before the save. Mutation for 3: drop the flag check.


## Red test (before the fix): SUPERSEDED, written for the rejected option C (sticky Try again)

Unit test on `controller:board/index` `saveButtonChanges`, modelled on
`tests/unit/controllers/board-save-board-cache-test.js` (queryLog PUT fixture, editManager and
modal replaced through their descriptors and restored):

1. PUT rejects -> `modal.error` called with the failure text AND `sticky` true AND an action whose
   callback, with the PUT now resolving, saves the board (a second PUT is recorded with the
   edited label) and runs the success steps.
2. PUT resolves -> no error message (the weakest passing state "always show the sticky error"
   must fail this).

Mutation that must turn it red: restore the non-sticky `modal.error(...)` call.

## Unresolved: SUPERSEDED, option C only

- Whether Try again should also work after the person has navigated to another board (the record
  is still in the store; the callback holds the record, not the page).
- Whether the message should name the board.

## Review round 2 (verified) and status, 2026-12-13

Round 2 findings applied: flag checked and set synchronously at the top of `saveButtonChanges`, before
`process_for_saving`, via a split into `_save_button_changes` with a try/catch that clears it; toolbar Save and
Cancel `disabled` while saving; `resetBoard`, `undoEdit`, `redoEdit`, `editBoardDetails` return while a Basic save is
pending (`controllers/application.js` `basic_save_pending`); overlay extracted to `components/board-saving-overlay.hbs`,
used by both pages, class names unchanged. Test 3 strengthened (synchronous flag check, one serialization, one PUT,
no errors after settle); test 4 added (edit mode already closed when the save lands: no toggle).
Correction to the risks above: there are two default request timeouts, 20 s (`utils/extras.js:186-191`) and 45 s
(`utils/persistence.js:3863-3866`); which one a board PUT takes is UNVERIFIED. An overlay that never clears is an
accepted risk shared with Modern.

Status (stopped under Rule #0 item 13 after two self-inflicted slips in the test file: a stray line, then an extra
closing brace):
- Red before the fix: tests 1 and 3 failed for the right reasons (edit mode closed on a refused save; no saving state).
- With the fix: the 4 tests in "board Save leaves edit mode only after the server confirms" pass.
- NOT YET RUN: the module "application Basic toolbar waits for a Save" in the same file did not appear in the
  filtered run (4 tests reported, 6 expected). Cause unknown; next step is to run it by its own name.
- Not done: falsification (revert the fix, confirm red, restore), full-suite baseline, lint (`npm run lint:js:ci`,
  `.eslint-todo` line anchors), a click-through on a real Classic page with the overlay, /pr-preflight.
- Pre-existing, out of scope: sticky flash with an action shows "Got It" and runs the action
  (`components/flash-outlet.hbs:5-15`); a sticky flash's live region; possible display-language board name on a
  localized save (review round 2 finding 7, unverified).

## Continued 2026-12-18

- The toolbar module had not run because the combined regex filter did not match it. Run by its own name, both
  tests died in setup: setting `board` on `controller:application` fires `update_level_buttons`
  (`controllers/application.js:464-472` at the final head), which calls `board.model.load_button_set()`, and the test's fake model had
  none. The fake now has `load_button_set` (rejecting, so the observer does nothing). This is a gap in the new,
  never-run test, not a change to any existing test. Both pass.
- Falsified: with both controllers restored to their develop versions (fixed copies kept in the scratchpad and
  restored with `cp`, `cmp` clean), the "while saving" toolbar test, the refused save, the double Save and the late
  landing all fail; the two "as before" tests pass on both versions, as they should.
- Brought up to date with develop (`50199f868`, 33 commits). Develop's only overlap is `templates/application.hbs`
  (the Set as Home condition, other lines); nothing on develop touches `toggle_mode`, the board save or the
  toolbar actions.
- `npm run lint:js:ci` first reported 32 "new" findings: all grandfathered findings in the two controllers, moved by
  the added lines (`.eslint-todo` anchors line, column and hash). The baseline was not regenerated. Instead the
  guards now sit on existing lines and the new code is module functions at the end of each file
  (`start_basic_save`, `finish_basic_save` in `controllers/board/index.js`; `basic_save_pending` in
  `controllers/application.js`), the pattern develop already uses. Gate: `new=0`. Template lint on the four changed
  templates: clean. The 6 tests pass on the restructured code.
- Full frontend suite: NOT COMPLETED locally (2026-12-18/19). Every full run was cut short by
  "Browser timeout exceeded", on a different test each time, on clean develop as well (a detached worktree at the
  same commit): with the fix at tests 924, 1466 and 307; clean develop at 389. The first two runs were under heavy
  machine load (load average about 88); the last two had low load and a 900 s disconnect timeout (a copy of
  `testem.js` outside the repo) and still froze. `button-settings automatic symbol` hangs locally even alone, with or
  without the fix, while develop's CI ember shards pass at `50199f868`; nothing in that test or component reaches the
  changed code. The regression check therefore rests on CI's ember shards on the PR.
- Stopped under Rule #0 item 13 (two shell slips this session: an unset variable in a lint log path, then a stray
  `cat` that waited on input). Remaining: /pr-preflight, review, commit and PR on Traci's go-ahead, click-through on a
  real Classic page after deploy.
- CORRECTION (2026-12-19): the local freezes were not machine load or a local hang in a test. `pmset -g log` shows
  the lid closed at 20:25:37 on 12-18 ("Clamshell Sleep"); the Mac then slept, with maintenance wakes of 10 to 60 s
  about every 15 minutes, until 11:46 on 12-19. Every frozen run fell in that window (the first froze at about
  20:25 after 923 passing tests). Tests advanced only during the short wakes; the low load figures were a sleeping
  machine; and with no display, tests that wait on `requestAnimationFrame` never resumed. With the display on,
  `button-settings automatic symbol` passes 16 of 16 in about 12 s. The full-suite comparison still has to be run,
  with the Mac awake.
- Full frontend suite, 2026-12-19, Mac awake (`caffeinate`, lid open), repo `testem.js`, no filter, at `50199f868`:
  with the fix 6374 tests, 6332 pass, 37 skip, 0 fail; clean develop (detached worktree, same commit) 6368 tests,
  6326 pass, 37 skip, 0 fail. The difference is the 6 new tests. No regression.

## Review round 3 (local adversary review, 2 slices), 2026-12-19

Local substitute (`/adversary-review-local`), not the canonical `/adversary-review`. No Critical or High.

1. Medium, CONFIRMED, both reviewers independently: while a Basic save is out the page is still in edit mode and
   the keyboard still reaches the rest of the editor. Unguarded: toolbar `modifyGrid`, `paint`, `noPaint`,
   `openButtonStash`, `preview_levels`, `shift_level`, `suggestions` (`templates/application.hbs:814-960`), and the
   board's own buttons, which are `tabindex="0"` links in edit mode (`templates/board/index.hbs:131`) leading to
   `buttonSelect` (`controllers/board/index.js:1678`, opens Button Settings), `buttonPaint`, `clear_button`,
   `stash_button`, `button_event`. A change made then is lost silently on success: `finish_basic_save` leaves edit
   mode, then `editManager.process_for_displaying` rebuilds the grid from the saved board
   (`utils/edit_manager.js:2024`, `board.contextualized_buttons`). See "Round 3 finding 1: need, decision, fix" below.
2. Low, PLAUSIBLE: if `board.find_content_locally()` never settles, the overlay never clears
   (`controllers/board/index.js:378-384`). The documented pending-forever case (`utils/extras.js:564-569`) is the
   database open at app start, which stops the app loading at all, so it cannot strand a save. Not fixed; follow-up.
3. Low, PLAUSIBLE: in `board_layout_mode` (setup flow) `willTransition` lets navigation through during a save, so
   the overlay can show on the next board until the old save settles (bounded by the request timeout). Not fixed.
4. Low, CONFIRMED: no test fails if the copy-on-save clear or the try/catch in `start_basic_save` is removed.
5. Low: focus drops to the page when the focused Save is disabled; on failure it is not returned. Modern does the
   same. Pre-existing pattern: the overlay's live region is inserted already filled, so it may not be announced.

## Round 3 finding 1: need, decision, fix (2026-12-21)

Traci: fix it only if it is necessary, and only after an adversarial review of the need. A fresh reviewer, asked to
refute the claim, returned OPTIONAL overall but split it, and each point was checked here:
- Board buttons: NECESSARY. Enter or Space on a board button acts in edit mode (`utils/raw_events.js:496-502`, its
  edit-mode return is commented out) and reaches `buttonSelect` (Button Settings) or `buttonPaint`. An edit made
  during the save is lost silently on success. New with this branch: on develop the page had already left edit mode
  at Save (`toggle_mode` before the request). Modern hides its grid while saving
  (`components/board-detail-grid.hbs:3`, `md-board-detail-grid--hidden`, `styles/app.scss:72926`, display none).
- Toolbar: NOT NECESSARY (SUPERSEDED 2026-12-30, see "Codex P1: the rest of the toolbar" below). `modifyGrid`, the Button Stash and Ideas (`suggestions`, whose dialog adds a button through
  `editManager.change_button`, `components/button-suggestions.js:324-333`; corrected 2026-12-21 after the review of the
  pushed commits) can lose data; `paint`, `noPaint`, `preview_levels` and `shift_level` change mode or view only. Modern has the same overlay-only
  exposure for its toolbar. Follow-up, not fixed.

Fix: `display_class` (`controllers/board/index.js:1300-1320`) adds `md-board-detail-grid--hidden` while
`board_saving`, as Modern does; display none also takes the buttons out of the tab order on every browser (chosen over
`inert`, which needs Chrome 102 or Safari 15.5). Both edits on existing lines; `.eslint-todo` gate new=0. Red test
first ("board grid is hidden while a Save is out": failed with the grid shown during the save), green after.
Checked: `computeHeight` measures the window and header, not the board; `label_fit.js` `applyClassic` skips
zero-width labels while hidden and the class change refits on the next frame. A comment on the CSS rule names Basic
as a second user (on the rule's own line).
Review of the change (local adversary pass): no finding above Low. Low, not fixed: a failed save may lose the page's
scroll position if the Classic edit page scrolls (it is sized to the window, so normally not).
Full frontend suite with the grid-hiding change (2026-12-21, Mac awake, repo `testem.js`, on `3417d79c4`): 6378 tests,
6336 pass, 37 skip, 0 fail. The CSS comment was added after that build; it is a comment only.

## Review of the pushed commits (local adversary pass), 2026-12-21

Both commits together and every written claim. No code finding; the commits interact correctly. Five Low, all
documentation, all fixed in a third commit: Ideas missing from the toolbar follow-up (above); the superseded option-C
sections were not marked; three line references were stale after rebasing; the PR body's test-count wording and the
"as before" test names; the learnings entry lacked commit 2's lesson.

## Codex P1: the rest of the toolbar (2026-12-30)

The Codex connector's review of `73583baca` rated the toolbar gap P1: Grid +/-, the Button Stash and Ideas stay
reachable by keyboard while a save is out, and a change made there is dropped when the save lands. Traci asked for an
adversarial review of the finding first. A fresh reviewer, given the claim and the code, returned REAL, Low; each
point was checked here at `cead1061d`:
- Reach: the overlay (`components/board-saving-overlay.hbs`) has no focus handling, the toolbar stays while
  `edit_mode` holds (`templates/application.hbs:814`), and only Save and Cancel are disabled. Bootstrap's dropdown
  opens Grid +/- with the arrow keys although its items are `tabindex="-1"`. CONFIRMED.
- Effect: `modifyGrid` (`controllers/application.js:1432`), `openButtonStash` (`:1535`) and `suggestions` (`:1840`)
  had no `basic_save_pending` check; on success `finish_basic_save` then `editManager.process_for_displaying`
  (`controllers/board/index.js:384`, `:395`) rebuild from the saved model, so the change is lost without a message.
  CONFIRMED. On a refused save it is kept.
- New with this branch: develop leaves edit mode at `board/index.js:358`, before `board.save()` at `:383`. CONFIRMED.
- Parity: Modern's Rows and Columns steppers have the same exposure, so the earlier argument held for grid size only;
  Stash and Ideas are in Modern's Board Actions dialog, not checked. Switch scanning runs only in Speak Mode.
- Rating: Low (deliberate keyboard steps onto hidden controls, a window of seconds, the saved board intact, one
  action redoes it). Fixed anyway at Traci's direction (same class as the board buttons; three one-line guards).

Fix: `if(basic_save_pending(this)) { return; }` on the existing first lines of `modifyGrid` and `suggestions`, and
`|| basic_save_pending(this)` on `openButtonStash`'s existing edit-mode check; the `basic_save_pending` comment lists
all seven actions. In JS, not `disabled=`, which Bootstrap menu links ignore. Red test first (new module
"application Basic toolbar board changes wait for a Save"): with `board_saving` it got
`modify_size row add, clear_paint_mode, open button-stash, open button-suggestions` instead of nothing; green after,
and its control case passes on both. Falsified one guard at a time: removing each makes the test fail with only that
action's call. `lint:js:ci` new=0. Follow-up, not in this PR: Modern's Rows and Columns steppers
(`templates/user/board-detail.hbs` Board Layout) and its Board Actions dialog during a save.

## Canonical reviews (2026-12-30)

PII preflight `REVIEWED=PR lingolinq/LingoLinq-AAC#1627 at ac2d07be552f2abe98ef77787095dd96819bb68e`, exit 0. Both
passes ran as Claude Code subagents following `~/ai-company-brain/commands/review-pr.md` and
`agents/adversary.md` (Codex CLI is not installed on this Mac). This PR is in the dual-review tier (core
communication: boards, since 2026-12-21).

`/review-pr` (senior-dev): Approve with follow-ups, no Critical or High. Its open questions, checked here:
- Another early `return` in `_save_button_changes` leaving `board_saving` set: REFUTED. The only one is copy-on-save
  (`controllers/board/index.js:356`), cleared at `:355`; the others are inside `find` callbacks.
- A retry after a refusal re-runs the localized rewrite on a rewritten model: PRE-EXISTING. Develop also sets
  `model.buttons` before the request (`:349`) and does not roll back on a refusal; Edit then Save re-ran it there.
- Undo or Redo shortcuts bypassing the guard: REFUTED. The only direct `editManager.undo`/`redo` callers are Modern's
  (`controllers/user/board-detail.js:9514`, `:9518`).
- Another control leaving edit mode during a save: REFUTED (the red team confirmed: the header and board bar are
  inside `{{#unless this.app_state.edit_mode}}`, `templates/application.hbs:320`, `:353`; the sidebar is Speak Mode
  only; `willTransition` aborts navigation in edit mode).
- Low, follow-up: no test for the copy-on-save clear or the throw clear; focus not returned to Save after a refusal
  (already listed). Your call: an overlay that never ends if a request never settles (bounded by the 20 s timeout and
  one retry, about 40 s, per the red team; Modern has the same).

`/adversary-review`: Ship with follow-ups, no Critical or High. Two Low:
- A refused save made in a non-default board language shows the old labels in the editor (the localized branch
  writes each button's `translations`, while the edit-mode redraw reads the board-level `model.translations`,
  `models/board.js` `translated_buttons`), and a different second label can be dropped (`btn_trans.label ||
  btn.label`). The in-place rewrite is on develop; staying in edit mode makes the retry likelier. Follow-up.
- The test "a save that lands after edit mode was already closed" never proved the save landed (both waits swallow a
  timeout). FIXED: it now asserts one PUT, no error and one `process_for_displaying` before the toggle check; with
  `&& controller.appState.get('edit_mode')` removed from `finish_basic_save` it fails, and it passes with it.
- Disposition change it proposed: `board_layout_mode` navigation during a save is unreachable today (its only setter
  is commented out, `components/board-actions.js:197-206`). Kept as a note, not closed.

Full frontend suite on `ac2d07be5` (Mac awake, AC power, `caffeinate -dims`): 6476 tests, 6433 pass, 37 skip, 1 fail:
"Integration | Visual Scenes launch: sidebar Help speaks literally and flags independently gate sidebar and board
launches" (a `hasText` lookup found no element). Run alone on the same head it passed twice (2 of 2). No full-suite
baseline was run at `cead1061d`, so this is not claimed as either a regression or a flake; the change cannot reach
that module except while a Basic save is pending, which no test there sets.

## Follow-ups after merge: need reviewed (2026-12-30)

#1627 merged to develop as `348d14ee1`. Four follow-ups were proposed from the reviews. Traci asked for an adversarial
review of whether each is needed before any issue is opened. A fresh reviewer tried to refute each at `348d14ee1`;
its load-bearing claims were checked here. Result: none needs an issue. Two are recorded below; two are dropped.

1. **Modern: Rows/Columns steppers and Board Actions during a save. Record only (Low, pre-existing).** While a Modern
   save is out (`board_saving` set at `controllers/user/board-detail.js:6293`, cleared in `finish()` at `:6335`),
   `edit_mode` stays on, the overlay blocks only the pointer, and neither the steppers
   (`templates/user/board-detail.hbs:3018-3028`, shown only while the Board Layout section is open, `:3002`) nor
   `modify_size` (`board-detail.js:10189`) nor `other_board_actions` (`:8503-8505`, the Board Actions panel starts
   collapsed, `:361`) checks it. On success `_build_from_raw` rebuilds from the server copy, so a grid change made
   during the save is dropped. Not caused by #1627, which changed only the overlay markup on that page. Reaching it
   takes deliberate keyboard steps onto blurred controls; the saved board is intact and one click redoes it. If it is
   ever fixed, the Classic pattern (`basic_save_pending` in `controllers/application.js`) is the model.
2. **Classic: a refused save while editing in a non-default language. Record only (Low, pre-existing).** Reached by
   entering Edit on a board that has the person's label language (`services/app-state.js:1779-1797`) or through
   Current Language in Edit Name & Details. The localized branch (`controllers/board/index.js:288-347`) writes each
   button's `translations` array, puts the source label back, and sets `model.buttons` (`:349-352`); nothing rolls this
   back on a refusal. The edit-mode redraw reads the board-level `model.translations` hash (`models/board.js:546-570`),
   so the editor shows the old labels. Two corrections to the earlier description: it is wider, since the first
   attempt writes a target-language entry for every button, so on a retry any new target-language label on any button
   is kept at the first attempt's value (`emberSet(btn_trans, 'label', btn_trans.label || btn.label)`, `:314`); and it
   is milder, since a retry with no new typing saves what the person meant. The same path ran on develop before
   #1627 (Edit, then Save again). No board save from real use was refused in 60 days of server logs (lines 15-17
   above); those logs would not show a client-side timeout on a request the server completed.
3. **A test for the two non-request exits that clear `board_saving`. Dropped.** The copy-on-save branch
   (`controllers/board/index.js:354-356`) is unreachable: the only setter is `services/app-state.js:1800-1801`, used
   only when `toggle_mode` gets `{copy_on_save: true}`, and no caller on develop passes it (checked by grep for the
   option and for direct assignment). The caller was removed in `9aa0007c0` (#625, 2026-07-17). Modern's twin branch
   (`board-detail.js:6266`) is dead for the same reason, and the comment at `board-detail.js:9573` ("It is set when
   edit mode is entered on a board the user does not own") is stale. The throw catch in `start_basic_save` is six
   lines; a break would strand the overlay, which shows at once in manual use. Write that test if `start_basic_save`
   is edited.
4. **Ask Scot about an overlay that stays up when a request never answers. Dropped.** The PUT has a 20 s timeout
   (`utils/extras.js:186-191`) and is retried once after a timeout (`:361-364`), so about 40 s, then the save is refused
   with an error and the person stays in edit mode to retry or Cancel. The steps before and after it read and write
   the device database only. Modern is the same in kind and longer (its follow-up GET adds up to about 48 s). It is
   bounded and recoverable, so there is no decision to ask for.
