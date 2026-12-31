## 2026-12-19: Classic board page: a refused save looked saved

- **Leave edit mode only after the server has the board.** The Classic (Basic) page called `toggle_mode('edit')`
  before `board.save()`, so a refused save closed the editor, kept the edit on screen and showed a 3-second message;
  on reload the edit was gone. Reproduced on production with a test account. Modern already waits
  (`controllers/user/board-detail.js` `finish()`). `toggle_mode` is a toggle, so a late success must check
  `edit_mode` before calling it, or it reopens the editor the person already closed.
- **A full-screen overlay stops the pointer, not the keyboard.** The saving overlay blocks clicks, but the toolbar's
  Cancel, Undo, Redo and Edit Name & Details stay reachable by Tab and Enter, and each changes the record while it is
  with the server. Guard the actions themselves (`basic_save_pending`), not only the screen. List every control the
  keyboard can reach during the wait, not only the obvious ones: the first pass guarded four and left Grid +/-, the
  Button Stash and Ideas open (Grid +/- opens with the arrow keys even though its items are `tabindex="-1"`). The
  Codex review found them; the "Modern has the same exposure" argument held for the grid only, and parity is not a
  reason to keep a gap this branch opened.
- **A page kept in edit mode during a save must take its board out of reach.** Classic board buttons are
  `tabindex="0"` links, and `utils/raw_events.js` acts on Enter and Space even in edit mode, so a button could be
  edited mid-save and the edit lost when the save landed. Hide the grid while saving, as Modern does
  (`md-board-detail-grid--hidden`); display none also takes the buttons out of the tab order on every browser.
- **Set an in-flight flag before the work it protects.** Setting `board_saving` after `process_for_saving` lets a
  second Save serialize again; set it first and clear it on every way out, including a throw.
- **`.eslint-todo` anchors line, column and hash.** Lines added above grandfathered findings make them "new" (32
  here). Never regenerate the baseline; put guards on existing lines and new code in module functions at the end
  of the file.
- **A test filter that reports fewer tests than expected is a finding.** A combined regex filter silently skipped
  one module; run each module by its own name and match the count.
- **A long local run that "freezes" at random tests: check sleep first.** `pmset -g log` showed clamshell sleep at
  the moment the first run froze; later runs only advanced during short maintenance wakes, and a sleeping Mac reads
  as low load. Keep the lid open and use `caffeinate -dims`.
- **Review a follow-up's need before filing it.** Four follow-ups came out of this PR's reviews; an adversarial
  check of each found two pre-existing Lows to record, one test for a branch that is dead code (its only setter's
  caller was removed in July), and one question with nothing to decide. Grep for a guarded branch's setter before
  asking for a test of it.

See [classic board save failure](../../2026-12-13_classic-board-save-failure.md).
