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

Trade-off of 1: when a person changes the level in the dialog AND then paints or removes levels on the same button
before Save, the later edit wins and the dialog's choice is dropped. Painting "Un-Hide at level N" already replaces
every other hidden level, so that only loses a dialog "link" choice followed by a hidden paint.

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
