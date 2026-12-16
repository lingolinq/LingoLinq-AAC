# A dialog closed through the modal service no longer leaves `modal.is_open()` true

Date: 2026-12-15. Branch `traci/fix/service-close-clears-modal-flag`, from `origin/develop` at `5a3108a04`.
Found by the dev check before the freeze (`~/lingolinq-handoff/2026-12-15-dev-check/RESULTS.md`, local).
Learnings consulted: `learnings-archive/2026-12.md` "2026-12-10: modal.close('flash')..." ("Close a utils-opened dialog
with utils/modal.close: the service's close leaves `_component_based_template` set"). That lesson fixed callers one
by one (copy-board, copying-board); this fixes the source.

## Symptom (dev, develop 5a3108a04)

A new communicator taps "Start talking now" at once. The library starter opens; the sign-up copy lands ~10 min later
and is adopted (home and Speak Mode root become the person's copy), but the board on screen never switches and "Your
own copy of this board is ready." never shows. Logged every 3 s for 20 min: every quiet-moment input was quiet except
`dialog_open` (`modal.is_open()` true) with no dialog on the page.

## Facts

- CONFIRMED live (probe on dev, account devcheck076310): the Speak Mode tip (opened by `services/app-state.js:3271`
  through `utils/modal.open`) sets `utils/modal._component_based_template` and the service's `currentTemplate`;
  "Got It" (`components/speak-mode-intro.js:73`, `this.get('modal').close()`) clears only the service's. After it:
  flag "speak-mode-intro", service null, no dialog in the page, `is_open()` true, `quiet_moment.quiet_now` false and
  `board_freshness.is_quiet` false. Clearing only the flag by hand made both true.
- CONFIRMED in the run: the tip was shown then (`progress.speak_mode_intro_done` = 21:58:53Z, the second the board
  opened).
- CONFIRMED (code): every dialog `utils/modal.open` opens takes its component branch (`utils/modal.js:110-156`), which
  sets the flag; `services/modal.js _closeModal` never cleared it; `utils/modal.close` does (`:451`), and so does the
  Escape path (`claim_document_escape`, `:740-748`). 132 component files call the service's close().
- Readers of the flag: `is_open()` / `is_open(name)` (`utils/modal.js:241,245`); the open paths (`:136`, `:198`) clear
  a stale one before opening. 15 no-argument `is_open()` call sites outside utils/modal.js (raw_events 6, scanner 3,
  app-state 2, board_freshness, quiet_moment, edit_manager, sync): each means "a dialog is on screen, hold off", so
  "not open" is right once nothing is shown.

## Candidates

- A (chosen): the service's `_closeModal` clears the flag. One place, the source. The service shows one dialog at a
  time and the flag only names one it shows, so after its close the flag is stale. `last_template` (outlet-rendered,
  not the service's) is untouched; highlight / flash / board-preview closes do not reach `_closeModal`.
- B: `is_open()` counts the flag only while the service shows that dialog. Rejected: `tests/unit/utils/modal-escape-test.js`
  models an open dialog with the flag alone (service empty); B changes what those tests specify (Rule #0.14).
- C: only the quiet rule ignores the flag. Rejected: leaves scanning, typing and Speak Mode keys on the stale flag.

## Red test first

`tests/unit/services/modal-close-flag-test.js`: the state `utils/modal.open` leaves, closed by the real
`speak-mode-intro` close action -> `is_open()` false (red before the fix); an outlet `last_template` survives a service
close; a highlight close keeps the dialog flag.

## Progress

- [x] Facts, candidates, red test written, fix written (`services/modal.js`: one call on an existing line, the method
  and import at the end, so `.eslint-todo` rows keep their lines).
- [x] One Ember build. Filter `/modal|escape|quiet|home.copy|freshness|start.talking|scan|raw.events|copy.board|
  copying.board|big.button|batch.recording|sign.out.devices|save.waiting|device.settings|translate.dialog|speak.mode.intro/i`:
  470 tests, 464 pass, 5 skip, 1 todo, 0 fail; the 3 new tests among them.
- [x] Mutant: the `_clearOpenedThroughUtils()` call removed from the built bundle: `/modal|escape/i` 140/143, the 2
  failures are the new "Got It" and outlet tests. Bundle restored (cmp).
- [x] `npm run -s lint:js:ci`: first run found 1 new finding in the new test (qunit/require-expect, assertions in a
  `.then`), committed by mistake in 268897ebb; fixed with `assert.expect(5)` in the next commit, then new=0.
- [x] Adversarial review of 85f879907: ship with conditions, 4 Lows, nothing blocking (below).
- [x] Merged develop 1a18f3704 (#1565: when the tip opens, app-state.js only); learnings conflict kept both entries.
- [ ] Dev re-run after deploy (needs the PR merged to develop), including closing "Importing boards" with X.

## Adversarial review (2026-12-15): ship with conditions

Refuted: clearing a flag for a dialog still open (replace paths never reach `_closeModal`; highlight, flash and preview
closes return before it), Escape clearing the sentence (`skip_clear_for_escape`), an import cycle (scanner already
imports utils/modal), the stale `last_promise` beyond the case below.
Behaviour changes, all restoring intended behaviour (listed in the PR):
- "Importing boards" closed with X (`components/importing-boards.js:66-67`): when the import finishes the app no longer
  navigates to the imported board; it shows "Board(s) successfully imported!" (`services/content-grabbers.js:3205-3208`,
  `components/import-from-json-bundle.js:213-218`). CONFIRMED by reading. Same rule as copying-board ("dismiss means
  dismiss").
- The import failure branches (`content-grabbers.js:3211, 3230`) and `save_after_media.js:32` no longer close whatever
  dialog happens to be open; `guided-tour.js:734` stops waiting for an AI notice already closed;
  `swap-or-drop-button.js:95` shows its error as a toast; `sync.js:856` follow navigation runs again.
- A service close followed in the same tick by a utils open now gives the first opener its real close result instead
  of `{replaced: true}` (reviewer's probe). Reachable at `voice-output.js:173-174` and `speak-menu.js`; their openers
  ignore the promise; the Article 50 gate re-checks before resolving.
Low, not done: the new tests build the opened state by hand; a rendering test can run the real open (as
big-button-nested-open-test.js does). The reviewer's probe ran the real path on head: correct.
