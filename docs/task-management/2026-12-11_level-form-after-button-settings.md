# Levels changed after Button Settings are reverted at Save

Branch `traci/fix/level-paint-after-button-settings`, from develop 4aa38c486. Follow-up 1 of
`2026-12-11_button-settings-undo.md` (#1527's description, unfiled).

Learnings read first: LEARNINGS.md `.eslint-todo` is line-anchored (lines 285, 312); learnings-archive/2026-12.md:474
(an added import line turns every later row "new"); 2026-11.md:685 (put imports at the end of the file).

## Reproduced (2026-12-11, local stack, Playwright probe, `e2e_editor_undo_*` users)

| Steps | Saved `level_modifications` of tile 2 |
|---|---|
| Modern: paint a level on tile 2, Save | `{"1":{"hidden":false},"pre":{"hidden":true}}` |
| Modern: open and close Button Settings on tile 2, paint the same level, Save | `null` (lost) |
| Basic: Paint > Level Modifications (level 3) on tile 2, Save | `{"3":{"hidden":false},"pre":{"hidden":true}}` |
| Basic: open and close Button Settings on tile 2 first, then the same | `null` (lost) |
| Modern, tile 2 saved with a level: "Remove level rules", Save | `null` |
| Modern, tile 2 saved with a level: open and close Button Settings, "Remove level rules", Save | the level comes back |

The editor's button held the painted value in every case (`ordered_buttons`, read directly, not through `find_button`).

## Fact sheet

**(a) Where is the value read?**
- CONFIRMED `utils/edit_manager.js:2325-2354` (`process_for_saving`): when the button has `level_style`, Save rebuilds
  `level_modifications` from the dialog's form fields: 'none' writes `null` (:2327); 'basic' writes `hidden_level` /
  `link_disabled_level` into the rules (:2328-2351); otherwise `level_json` replaces them (:2352-2353). Then
  `newButton.level_modifications` is read from the button (:2356). Nothing checks that the form still describes the
  button's current rules.

**(b) Every shape, and its writer**
- The form (`level_style`, `hidden_level`, `link_disabled_level`, `level_json`) is written only by Button Settings:
  - CONFIRMED `components/button-settings.js:153-200`: on open, only when `level_style` is empty, derived from the
    current rules: 'none' (no rules), 'basic', or 'advanced' plus `level_json` (`update_level_json`, :521-532,
    an observer of `model.level_style`).
  - CONFIRMED :1214-1216 (the three selects) and `button-settings.hbs:1676` (the level JSON textarea).
  - `controllers/button-settings.js:47-93` holds the same code; ASSUMED unused (the modal opens the component:
    `modal-container.js:37` lists 'button-settings' as converted). Not load-bearing: the fix does not depend on it.
  - Nothing ever removes the form: it stays on the button until the board is loaded again.
- `level_modifications` has these writers besides the dialog, none of which touches the form:
  - CONFIRMED `utils/edit_manager.js:1877-1928` `paint_button` (hidden paint via `Button.set_attribute` :1888,
    link paint :1926, clear :1928);
  - CONFIRMED `utils/button.js:1349-1362` `Button.set_attribute` (stamps `override` when a painted color, link or
    other attribute has a level rule);
  - CONFIRMED `controllers/user/board-detail.js:10312` ("Remove level rules", every button);
  - CONFIRMED `components/button-settings.js:1305-1316` `clear_override`, inside the dialog.
- So a form taken at open goes stale as soon as any of those writes after it, and Save then puts the stale form back.

**(c) Cross-file claims**
- CONFIRMED (probe): the dialog's button is the same object as the one in `ordered_buttons` (the form appears there
  after the dialog closes).
- CONFIRMED `utils/edit_snapshots.js:45`: Undo copies carry the four form fields (`UNSAVED_KEYS`), and :55 drops
  `level_style: 'none'` from a copy of a button with no rules, a partial guard for this same bug, added in #1527.
- CONFIRMED `components/button-settings.js:310-316`: `willDestroyElement` runs on every close and calls `_runClosing`
  there.

## Proposal

Diagnosis: Save trusts the Button Settings form over the button's rules even after something else changed the rules.

Candidates:
1. **Remember which rules the form was made for (recommended).** When the dialog closes, store the rules as they are
   (`level_form_basis`, as JSON). Save uses the form only while the rules still match it; when another edit changed
   them since, that later edit wins. Opening the dialog again drops a form that no longer matches, so the dialog shows
   the current rules. Three same-line hooks (open, close, Save) and one small module; the stored value travels with
   the form in Undo copies (`UNSAVED_KEYS`).
2. **Turn the form into rules when the dialog closes**, and drop the form. Cleanest result, but it needs Save's 30-line
   compile block moved into a module (the file has line-anchored lint rows), sets `hidden` / `link_disabled` on the
   button while editing (what Save does today), and changes when the undo visit sees the change.
3. **Every other writer drops the form.** Four writers today, more later; `Button.set_attribute` is also called
   inside the dialog (:398), where dropping the form would lose the dialog's own level choice. Rejected.
4. **Do not stamp 'none' on open.** Fixes only the first repro; "Remove level rules" would still be reverted. Rejected.

Trade-off of 1: when a person changes the level in the dialog and then anything else changes that button's levels
before Save, the later edit wins and the dialog's choice is dropped. Corrected after review: "anything else" includes a
level paint of either kind, and a link or color paint whose attribute also has a level rule, because
`Button.set_attribute` (`utils/button.js:1349-1361`) then stamps `override` into the levels.

Risks: a form without a stored basis (none today but the legacy controller) keeps today's behaviour. JSON comparison
depends on key order; every writer copies the rules with `$.extend` / `Object.assign`, which keep it.

Not resolved: inside the dialog, 'advanced' `level_json` is not refreshed after `clear_override`, so Save restores
the override. A dialog-only defect with a different cause; left as a follow-up.

Tests:
- Playwright (`e2e/editor-undo.spec.js`): both views, Button Settings then paint, Save keeps the level; Modern, a
  saved level, Button Settings then "Remove level rules", Save keeps it removed.
- QUnit (runs in CI): `tests/utils/edit_manager-test.js` Save with a stale form; `button-settings-undo-test.js`-style
  open and close recording the basis.
- Mutation that must turn them red: drop the basis check at `edit_manager.js:2325`.

## As built

- `app/frontend/app/utils/level_form.js`: `record_level_form_basis` (dialog close, `components/button-settings.js:313`),
  `level_form_is_current` (Save, `utils/edit_manager.js:2325`), `drop_stale_level_form` (dialog open,
  `components/button-settings.js:153`), `drop_level_form` / `drop_level_form_by_id`.
- After the review, the writers that empty the levels also drop the form: `clear_button` (`edit_manager.js:1480`,
  every caller including the dialog's Clear), the paint tool's "Clear All Level Settings" (`edit_manager.js:1928`) and
  "Remove level rules" (`controllers/user/board-detail.js:10301`).
- `level_form_basis` travels in Undo copies (`utils/edit_snapshots.js:45`).
- Every edit in the three line-anchored files is on an existing line; the imports are folded into existing import lines.

Trace to the read: Save reads the form only inside `edit_manager.js:2325`, whose condition now checks
`level_form_is_current` first on every path; `drop_stale_level_form` runs before the only derivation of the form
(`button-settings.js:153`).

## Adversarial review (adversary agent, ce53d0010)

Verdict "ship with conditions", no Critical or High. Each finding re-checked here:
1. Medium, no CI test for the dialog hooks: agreed. Added `tests/unit/components/button-settings-level-form-test.js`.
2. Medium, Clear inside the dialog: CONFIRMED (`clear_button` empties only `Button.attributes`, `edit_manager.js:1470-1480`;
   the close then records the emptied levels as the basis). Pre-existing, same cause: fixed in this branch.
3. Low, the two clear tools on a button whose only level is the dialog's: CONFIRMED by reading, same cause: fixed. The
   A-B-A case (a paint that rebuilds exactly the recorded levels) is left: very unlikely.
4. Low, the trade-off sentence understated the cases: corrected above.

## Tests

- Playwright `e2e/editor-undo.spec.js`, four new tests. Red on develop's code: three (painted level saved as `null`,
  removed level came back). The fourth ("Remove level rules" with a level chosen in the dialog) was red with only the
  `board-detail.js` hook removed. Full `editor-undo` project: 23 passed on ce53d0010, 24 passed on the final code.
- QUnit, filter `/level form|Button Settings closed|unsaved work|undo visit/`: 29 tests, all new ones green on the fix.
- Falsified, each mutation red in the expected tests only:
  - Save check removed (`edit_manager.js:2325`): the three "levels changed after Button Settings closed" tests that
    depend on it.
  - `level_form_basis` out of `UNSAVED_KEYS`: "keeps that through undoing another button's edit".
  - open hook removed: "opening again makes the form again from levels painted since".
  - close hook removed: "closing records the levels the form was made from".
  - `clear_button` hook removed: "clearing the button clears a level chosen in Button Settings" (red only after that
    test was corrected; see the learnings entry).
  - paint clear hook removed: "the paint tool's Clear All Level Settings clears a level chosen in Button Settings".
- Flaky, pre-existing: `Unit | Component | button-settings undo visit: closing ends it even when the closing work fails`
  failed 2 of 4 runs on this branch and 1 of 4 on develop's code (same filter, same error: `edit_mode` read on a
  destroyed app-state). CONFIRMED cause: the frame `_symbol_for_new_label` schedules
  (`components/button-settings.js:1729-1731`; the stack maps to it in a test build of develop). Fixed on develop by
  #1533, merged into this branch.

## Follow-ups (not in this branch)

- Inside Button Settings, an 'advanced' `level_json` is not refreshed after `clear_override`, so Save restores the
  override. Dialog-only, different cause.
- Opening and closing Button Settings with no change added an undo step in the probes (history 2, not 1, before the
  paint). Not traced. Later traced (2026-12-14): closing the dialog writes `inflections: null` into every language's
  translations, so the dialog compared unequal. Fixed on `traci/fix/button-settings-undo-visit`
  (see [button-settings undo visit](2026-12-13_button-settings-undo-visit.md)).
- Moving a button into a folder (`move_button`) copies it through `raw()`, which leaves out a form set in the dialog.
  Not checked for reachability.

## Follow-up 2 from #1527 ("Modern: Undo can bring back discarded edits"): not reproduced, no change

Checked 2026-12-11 on this branch (local stack, Modern, probe kept in the handoff folder as
`probes/history-after-exit.spec.js`):

| Steps | History on return | Undo | Saved |
|---|---|---|---|
| Edit two labels, Discard, enter edit again, Undo, Save | 0 entries | nothing to undo | the original labels |
| Edit a label, Save, enter edit again, Undo, Save | 0 entries | nothing to undo | the saved edit, kept |

The unsaved-changes check (`controllers/user/board-detail.js` `edit_session_has_changes`) also reported no changes after
re-entry. The draft assumed `clear_history` ran only from `editManager.setup`, `toggle_edit_mode` and the Home action, and that Modern's
edit route never reached it. CONFIRMED by a stack trace in the browser: leaving edit mode by any route change runs
`services/app-state.js` `global_transition` -> `toggle_edit_mode` -> `clear_history` (`app-state.js:767-769`, skipped
only when the destination is the edit route itself). The exit it skips leads to another board's edit page, and changing
board runs `editManager.setup`, which clears too (`routes/user/board-detail.js:509`). The draft in #1527's description can be dropped.

## Already on develop: the full-PR review's P1 to P4, checked in the browser (2026-12-12)

Traci asked to verify each and fold the real ones into this PR. Probe: `probes/prior-bugs.spec.js` in the handoff
folder; P3 needs `probes/seed-folder.rb` (a second synthetic user's public board as tile 3's folder).

| # | Claim | Browser result | Verdict |
|---|---|---|---|
| P1 | Raising a level in Button Settings has no effect | Level 3 raised to 5 saved `{3, 5, pre}`; the lowest level wins (`utils/button.js:352-366`, `app/models/board_downstream_button_set.rb:569`) | REAL, fixed |
| P2 | A level-only change can be discarded without a prompt | History 1, `edit_session_has_changes` true, Home showed the discard prompt | NOT REAL |
| P3 | Move to a view-only folder, then Copy the Board, moves an empty button | Tile 1 was emptied before the prompt; the copied folder got a blank button | REAL, fixed |
| P4 | Applying a stash keeps the tile's old level | Stashing "apple" onto tile 2 saved "apple" with ball's level 3 | REAL, fixed |

Found while fixing P4, also on develop: Clear on a button with a level threw Ember's tracking assertion in a
development build (Basic: the label cleared, the dialog stayed open). `change_button` copied each change onto the
board's own button list with a bare assignment (`utils/edit_manager.js:1531`), and `models/board.js:461` `levels`
tracks `buttons.@each.level_modifications`. Production builds strip the assertion, so there it left `levels` stale.
Fixed with `set`.

Fixes:
- P1: `set_basic_level` (`utils/level_form.js`), called at `utils/edit_manager.js:2333,2337`: the rule moves to the new
  level. Also fixes hidden and link rules at the same level (the second assignment replaced the first).
- P3: `move_button` clears the dropped button after the folder's board is saved (`utils/edit_manager.js:1675,1710`),
  so a refusal, Cancel or failure keeps it and Copy moves the real button.
- P4: `stash_options` (`utils/stash_apply.js`), at `utils/edit_manager.js:1611`: every `Button.attributes` value the
  stash lacks is emptied, and so are the tile's shown picture and sound URLs, its "add to sentence" flags, its
  other-language words and painted part of speech, and its Button Settings level draft. Each applied stash is one undo
  step of its own. The tile's Button Settings Language-tab copy (`translations_hash`) is emptied as well.

Two existing tests encoded the old behaviour and changed with Traci's approval ("follow best practice", 2026-12-12):
- `edit_manager-test.js` "should clear the dropped button" is now "should keep the dropped button when the move fails"
  (same setup, the assertion flipped);
- "should apply a stashed button properly" now expects the tile's vocalization to go.

The repo e2e seed (`e2e/support/users-save-waits.rb`) now also resets the board's translations. A test that relabels a
button stores the label there too, and Basic shows it, so the next run started with a stale label.

Tests for these fixes:
- Browser: the full `editor-undo` project passes, 28 of 28 (4 new tests: raising a level in both views, a stash
  replacing a tile, Clear on a button with a level).
- QUnit, filter `/level form|Button Settings closed|unsaved work|undo visit|move_button|stash/i`: 124 of 124 pass.
- Falsified in one build, with develop's code put back for P1's two lines, P3's clear timing, P4's stash line and the
  bare assignment: exactly the 9 tests aimed at them failed (3 level moves, 3 folder moves, 2 stash, 1 tracked clear),
  and the other 115 passed.

## Adversarial review of the P1 to P4 fixes (397d7dcd2)

Verdict "ship with conditions", no Critical or High. Each finding re-checked:
1. Low, P3's later clear is not tied to its drop: CONFIRMED path. It needs the "Moving button..." dialog dismissed and
   a second drop, a Save or a board change within the folder save (1 to 3 s). Left as a follow-up draft: very unlikely.
2. Low, the stash replaced only `Button.attributes`: CONFIRMED by reading:
   - the shown picture URL (`utils/button.js:798` skips loading while it is set);
   - the "add to sentence" flags (`utils/button.js:102-110` ignores nulls);
   - the other-language words (`utils/edit_manager.js:2372-2375`).

   Same cause as P4: fixed in fe7803623.
3. Low, two lines without a test: added "should keep the dropped button when the folder's board fails to save" and the
   picture-URL assertions.
4. Low, two stashes pasted in a row merged into one undo step (`save_state`'s same-button merge,
   `utils/edit_manager.js:1272`), new with the fixed key list: fixed with `clear_text_edit()`.

Falsified together (stash keys back to `Button.attributes` only, `clear_text_edit` removed, the folder clear moved
before the save): exactly the 3 new tests failed, 124 passed. All editor-related modules, filter
`/editManager|button-settings|level form|stash|board-detail/i`: 609 tests, 608 passed, 1 skipped, 0 failed.
