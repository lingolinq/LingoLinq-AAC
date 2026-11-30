# Undo or redo during a picture or sound upload (2026-11-29)

A gap #1354 left open ("an undo/redo rebuild during an upload: the rebuilt button does not show its loading
state"), plus the worse bug the trace found. Traci decided 2026-11-29: fix both in one PR.

## Fact sheet (read on origin/develop at the branch point)

- **Loading state:** `Button.pending` = `pending_image || pending_sound` (`utils/button.js:546-547`); Basic's edit
  grid shows a spinner for it (`templates/board/index.hbs:125`, `button.js:442-443`). Set by `begin_pending_media`
  on the button object; lowered by `lower_flag` on `token.button` only (`utils/pending_media.js:36-45,63-68`).
  CONFIRMED.
- **Undo/redo rebuild:** `undo`/`redo` set `ordered_buttons` to a stored copy built by `clone_state`, which makes new
  `Button` objects and forces `pending_image`/`pending_sound` false (`utils/edit_manager.js:1281-1347`). So the
  rebuilt button never shows the upload. Save still waits (the registry is not per object). CONFIRMED.
- **Where a landing applies:** every apply site goes through `change_button(id)`, which finds the current button
  by id (`services/content-grabbers.js:626,1722,1733,2850`). The picture lands on the rebuilt button. CONFIRMED.
- **The worse bug:** `change_button` calls `save_state`, whose first line clears `future`
  (`edit_manager.js:1271`). A pick makes no undo entry until it lands, so: edit A, pick a picture, undo (A goes to
  the redo list), the picture lands, and the redo list is gone: A can no longer be redone. CONFIRMED.
- Also: undo/redo copies taken while the upload ran do not contain the picture, so keeping the redo list alone
  would make redo drop the picture again.

## Design

- `pending_media.js`:
  - every token gets an order number;
  - `rebind_pending_media(find)` raises the flag on the button undo/redo rebuilt (same id), and `lower_flag` lowers
    it there too;
  - `land_media_in_snapshots(manager, id, options)` runs when a landing passes its token as
    `options._media_landing`: it puts the landed media on that button in every redo copy (never in an undo copy, see
    "Codex review" below), and returns true so `save_state` keeps the redo list.
- `edit_manager.js` and `content-grabbers.js` get one-line edits only (their `.eslint-todo` rows stay anchored).
- The landing still makes its own undo step, so undo takes the picture back off.
- Not changed: the automatic symbol lookup writes without `save_state` and makes no undo entry (pre-existing); the
  drop's placeholder token (a plain `{id}`) is not rebound, since the drop shows its own spinner.

## Tests

Red first, `tests/utils/edit_manager-test.js` "undo/redo during an upload": keeps the loading state after
undo/redo; keeps the redo list and redo keeps the picture; undo takes the landed picture back off (also with the
afterRender re-apply); an ordinary edit still clears the redo list.

## Result

- **Red first:** on develop, "keeps the loading state..." failed (the rebuilt button's `pending` was false) and
  "keeps the redo list..." failed (redo list 0 after the landing, expected 1). The two guard tests passed, as they
  should.
- **One existing test caught a first draft:** "change_button should update attributes on the button when found"
  checks the exact shape of `lastChange`; putting `keep_future` in the details object changed it. The test was
  left alone: `keep_future` became a second argument to `save_state` instead.
- **Mutations** (one at a time, restored from a copy): no rebind after undo, lowering only the original button,
  a landing that clears redo, and patching every undo copy each turned exactly the intended test red.
- **Green:** `npx ember test --filter "/pending media|pending image|save after media|save-waiting|Save waits for
  uploads|soundGrabber|pictureGrabber|editManager|contentGrabbers|undo/i"`: 335 tests, 332 pass, 3 skip
  (existing), 0 fail. After extending the third test: `--filter "/during an upload|change_button|undo\/redo/i"`
  19 of 19.
- **Lint:** `lint:js:ci` new=0. `edit_manager.js` and `content-grabbers.js` keep their line counts.
- **Not run:** a browser run of undo during a held upload (unit tests drive `undo`, `redo` and `change_button`
  with the same objects); the full Ember suite (CI runs it).

## Codex review (2026-11-29): overlapping landings

Codex found a real bug in the first version (P2, `pending_media.js`): with two uploads in flight, the first
landing's own undo step was taken after the second upload began, so the second landing patched it; undoing both
landings brought the second picture back. Reproduced with a new test ("undoes two overlapping landings in order,
without bringing either picture back"), red on the PR code.

The rule was wrong: undo goes back in time and a landing's own undo step is always the newest, so every older undo
copy predates the landing. Fix: a landing patches only the redo copies, never an undo copy; the order stamps
(`stamp_media_order`, `token.order`) were only used for undo copies and are gone. Green: the targeted groups, 336
tests, 333 pass, 3 skip (existing), 0 fail. The earlier mutation "patch every undo copy" is now the same as the
bug, and that test plus the new one cover it.
