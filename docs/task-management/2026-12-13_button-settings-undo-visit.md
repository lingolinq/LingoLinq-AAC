# Button Settings: a visit with no change makes an undo step; folder moves drop dialog-only fields

Branch `traci/fix/button-settings-undo-visit` from develop `3e23d44a8`. Follow-up drafts 3, 4 and 5 from #1537 and
#1546 (handoff `~/lingolinq-handoff/2026-12-13-board-editor/HANDOFF.md` section 3). Draft 1 dropped as very unlikely;
draft 2 waits on a product question (does "[ ]" in the Basic level form mean "remove the rule").

Learnings read first: 2026-12-06 "Undo must put back every copy an edit writes" (`learnings-archive/2026-12.md:249`),
"Speak must sync vocalization via change_button" (`LEARNINGS-2026-01_to_2026-09.md:11525`), save_pending resolving
before the upload (`learnings-archive/2026-11.md:807`).

## Unit 1: drafts 3 and 4

### Symptom

Opening Button Settings and closing it with no change leaves one undo step (seen in every probe for #1537 and #1546),
so leaving edit mode asks about unsaved changes when there are none, and Redo is emptied.

### Diagnosis

A first reading blamed late (async) observers firing after `handle_updates` is set. An adversarial review refuted it,
and I checked the refutation:

- Observers are sync here. ember-source 5.12.0 defaults `_DEFAULT_ASYNC_OBSERVERS: false`
  (`node_modules/ember-source/dist/packages/shared-chunks/env-*.js:140`) and `observer()` takes
  `sync = !ENV._DEFAULT_ASYNC_OBSERVERS` (`@ember/object/index.js:195`); `config/optional-features.json` and
  `config/environment.js` do not change it. CONFIRMED. So `this.set('model', button)` fires the sync observers at once,
  before `handle_updates` is set (`components/button-settings.js:119`), and they return.
- The cause: the `close` action always calls `editManager.change_button(id, {vocalization, sound_id, background_color,
  border_color})` (`components/button-settings.js:1614-1620`), changed or not. `change_button` calls `save_state`
  (`utils/edit_manager.js:1482-1485`), which empties `future` and lets `covers_dialog_edit` push the visit's step
  (`utils/dialog_edit.js:60-65`). CONFIRMED in code; the red test below proves it.

### Fact sheet

(a) Where is it read?
- The history length is read by `noUndo` (`utils/edit_manager.js:1252-1256`), which decides whether leaving edit mode
  asks (`controllers/user/board-detail.js` `edit_session_has_changes`, `cancel_edit`). CONFIRMED.
- The flush exists so `board.buttons` carries the dialog's values: Save serializes `board.buttons`, and `set-field`
  edits only reach the button on screen (learning at `LEARNINGS-2026-01_to_2026-09.md:11525`). `change_button` writes
  both the button `find_button` returns and the `board.buttons` entry (`utils/edit_manager.js:1511-1534`). CONFIRMED.
- The dialog's `model` is the button on screen itself: it is opened with `editManager.find_button(id)`
  (`controllers/user/board-detail.js:6490-6493`, `controllers/board/index.js:1693-1695`), and `find_button` returns
  the `ordered_buttons` entry (`utils/edit_manager.js:1410-1437`). So the only copy the flush can change is the
  `board.buttons` entry. CONFIRMED.

(b) Shapes at close:
- Nothing changed: the four values equal the `board.buttons` entry (empty values all alike).
- Speak text or colour set on the model without its observer reaching `change_button` (the minicolors DOM read in
  `close`, `components/button-settings.js:1603-1610`): the entry differs; the flush must still send it.
- A sound cleared at close because there is speak text (`:1597-1601`): `sound_id` differs from the entry if one was
  stored.
- No `board.buttons` entry for the id: keep today's behaviour (send everything).
- Changes the attributes cannot show: Language-tab words (`translations_hash`, written by `language_word_handler`,
  `utils/button_translations.js`), the level form (`level_style`, `hidden_level`, `link_disabled_level`, `level_json`,
  not in `Button.attributes`, `utils/button.js:900-904`), a picture or sound still uploading (its `change_button` runs
  only when the upload lands, `services/content-grabbers.js:1691` then `:1722`; sound at `:2766`).

(c) Cross-file claims:
- Opening writes `translations_hash` (`components/button-settings.js:118`) and the level form (`:153-201`, plus the
  sync `update_level_json` observer, `:521-532`) after the visit began (`:110`), all synchronously in
  `didInsertElement`. So the form and words must be recorded after that, not at begin. CONFIRMED.
- `person_picture_pending` (`utils/pending_media.js:185`) sees only `pending_image`; sound tokens use field
  `pending_sound` (`services/content-grabbers.js:2766`). CONFIRMED.

### Proposal

- **Chosen.** (1) The close flush sends only the keys whose value differs from the `board.buttons` entry, and skips
  `change_button` when none differ (a helper in `utils/dialog_edit.js`). (2) The check at the end of a visit that adds
  a step when nothing was pushed also compares `translations_hash` and the level form, recorded once opening has
  written them, and counts a picture or sound the person chose that is still uploading as a change.
  A false "changed" only adds a harmless step; a missed change would lose the prompt, so every doubt goes to "changed".
- **Rejected: take the step back out at close when the button looks unchanged.** It would delete another button's only
  step (a picture landing on tile A while B's dialog is open: `save_state` does not look at `button_id`,
  `utils/edit_manager.js:1272`) and the step for a picture still uploading, so leaving would not ask and the picture
  would be lost. It also cannot bring Redo back.
- **Rejected: make `change_button` skip values equal to the current ones.** The dialog writes the live button before
  every `change_button`, and video popup/start/end are mutated in place, so every dialog edit would look unchanged.

Risks: a stored value in another form than the dialog's (a colour as `#fff` against `rgb(...)`) still flushes and keeps
the step, as today. Open question: whether `_runClosing`'s rebuild of `inflections` and `rules`
(`components/button-settings.js:262-275`) changes stored values on some boards; if so the step stays there (safe).

Tests: a component test that sends `close` with nothing changed (no step, Redo kept) and one where a colour reached only
the model (flushed, one step); unit tests on the visit for Language-only words, the level form, and a pending picture
and sound. Mutations that must fail them: always flush; drop each new comparison term.

### As built (`d3cfb27c7`)

- `utils/dialog_edit.js`: `unsaved_values` (the close flush keeps only keys that differ from the `board.buttons`
  entry), `settle_dialog_edit` (records the words and level form once opening wrote them), and the end-of-visit check
  `changed` (attributes, then `translations_hash` and the level form, then a pending picture or sound).
- `utils/pending_media.js`: `person_media_pending` (pictures and sounds); `person_picture_pending` now shares its loop.
- `components/button-settings.js`: the close flush goes through `unsaved_values`; `settle_dialog_edit` runs right
  after the level form is filled in (`didInsertElement`, the `this.set('state', state)` line).
- Not changed: `controllers/button-settings.js` has its own copy of the flush (`:1070`) but never opens a visit, so it
  makes ordinary per-change steps.

### Results (one test build, Node 22, filtered runs; names checked, not only counts)

| Build | `button-settings undo visit` (5) | `visit to Button Settings` (12) |
|---|---|---|
| Fix | 5 pass | 12 pass |
| Develop's code, new tests | fail: no-change close (sent `[4, {...}]`), colour (sent all four keys) | fail: words, level form, opening-writes (no `settle_dialog_edit`), pending picture, pending sound |
| Fix with `settle_dialog_edit` a no-op and `unsaved_values` always `{}` | fail: colour only | fail: opening-writes only (1 step, expected 0) |

A first run with one alternation filter (`/a|b|c/`) silently ran only two of the three groups: check the list of test
names that ran, not the pass count.

### Stopped here (Rule 0.13), 2026-12-13

Three self-inflicted harness errors close together while setting up the browser check: a wait loop that never
accepted `/api/v1/status`'s reply, so the seed never ran; then twice a `pgrep`/`pkill` pattern that matched the shell
running it. The code and the QUnit results above are verified; the browser check is not.

Remaining for unit 1:
- Browser check, local stack (Rails :5000, Ember :8184 from this worktree; link the main checkout's `.env`):
  seed `e2e/support/users-save-waits.rb` directly (no wait loop), then
  `npx playwright test --project=editor-undo e2e/button-settings-visit-editor-undo.spec.js`. The spec is written but
  uncommitted, because it has not run yet. It covers both views (no-change visit: no step, `noUndo` true; Redo kept) and
  a Spanish-only visit on the translated board (one step). Run it with the fix reverted too: the no-change cases must fail.
- Watch for the open question: whether `_runClosing`'s rebuild of inflections or rules leaves a step on some boards.
- To stop servers, match by `/proc/<pid>/cwd` AND exclude `$$`, or use the port's pid from `ss -ltnp`.

### Browser check, 2026-12-14

- **Why the last setup failed:** the local dev database was one migration behind develop
  (`20261212120000_add_upload_retry_at_to_button_media`, #1539), so every API call answered 500 "Migrations are pending"
  and the sign-in button stayed disabled. Traci approved `bin/rails db:migrate` on the local dev database; it ran.
- **The open question was real.** First Chrome run with the fix: all no-change cases still made one step. A probe
  (scratchpad, not committed) showed no `save_state` and no `change_button` call; the step came from `end_dialog_edit`'s
  own comparison. `translations_hash` went from `{"en":{}}` to `{"en":{"inflections":null}}`: `_runClosing`
  (components/button-settings.js:281-296) writes `inflections: null` into every language it built an inflections form
  for, changed or not, through `remember_word`. That null must stay (it is how clearing inflections is recorded), so
  the fix is in the comparison: `dialog_values` now drops empty values and the language objects they leave empty
  (`without_empty`, the rule `saved_values` already had). The unit tests had not run `_runClosing`.
- **New unit tests:** "makes no step for the empty inflections closing writes" and "is undoable when the inflections a
  language had were cleared". Filter "visit to Button Settings": 14/14 pass (names checked). Not yet run red.
- **Playwright with the fix:** desktop Chrome (editor-undo) 5/5, desktop Firefox 5/5, desktop Safari (WebKit) 5/5.
- **Device projects (uncommitted in playwright.config.js):** none reached an undo assertion except iPad Basic (2/2
  pass). Pixel 7 and iPhone 15: the Modern symbol card never became stable for the click (narrow layout). iPad Modern:
  the tap did not open the dialog. Android emulator (AVD `ll_trace`; needed `sudo chmod 666 /dev/kvm` after the WSL
  restart, done by Traci): the spec's `page` fixture timed out in `launchBrowser`. All harness, not results.

### Stopped here (Rule 0.13), 2026-12-14

Two self-inflicted errors close together (a `pgrep -f` wait loop matching its own shell again; the probe's sign-in
wait rejecting `/login/device`). Remaining for unit 1:
- Falsify: revert `without_empty` (keep `|| null`) and confirm the new unit test and the desktop Chrome no-change cases
  fail; revert the whole fix to develop and confirm the no-change cases fail in the browser.
- Devices: how a phone and an iPad open Button Settings in Modern edit (the spec clicks the card's corner); why
  `launchBrowser` hangs on the emulator (support/sync.js does the same and worked on 2026-11-21). Then rerun the six
  device projects, and decide whether those projects stay in the config.
- Adversary review of the fix code, the learnings entry, /pr-preflight.

### Devices, 2026-12-14 (later)

Harness findings, each checked against a page snapshot or screenshot:
- **Phones (iPhone 15, Pixel 7), Modern:** a "Larger screen recommended" overlay (create-board-new.hbs:10) covers the
  board when held upright; a person taps "Continue Anyway". The spec now does too.
- **iPad, Modern:** a tap at the card's top-left corner lands on the label, an inline field (board-detail-grid.hbs:228),
  and starts editing it. The picture takes no taps; the card does. The spec now taps the card's centre.
- **Emulator:** Playwright's Android `launchBrowser` stalls on `ll_trace` (as the 2026-11-21 runs found); the spec
  connects over Chrome's DevTools socket instead, clicks through the DOM there (pointer clicks land off target), and
  clears the site's data through DevTools with the app's tab blanked and other tabs closed. With that, **Basic passes
  2/2 on the emulator**. An `about:blank` intent opens no tab (my error, reverted).
- **Emulator, Modern: still open.** After sign-in the board opens in Speak Mode with "Premium Membership Required"
  (the synthetic users are not premium) and the editor never shows. A leftover `current_mode: "speak"` stash was
  found on the device, but clearing it did not change this, so that diagnosis is incomplete. A guess that dismissed
  the notice and called `toggle_mode('speak')` did not help either and was removed. One emulator run also hung in the
  page setup once (not yet explained).
- Not yet rerun after the overlay and centre-tap changes: iPhone, Pixel 7, iPad, and the desktop projects (the Modern
  tap moved from the corner to the centre there too).

### Stopped here (Rule 0.13), 2026-12-14 (later)

Several misses close together on the emulator. Next: find what puts the emulator's Modern route into Speak Mode
(trace from routes/index.js:204 and services/app-state.js toggle_mode with a probe, before changing the spec); rerun
all seven projects; then the falsification runs listed above.

### Unit 1 verified, 2026-12-15

Harness, each step checked against a probe, snapshot or trace before the spec changed:
- **Emulator, Modern:** sign-in enters Speak Mode on purpose (routes/index.js:204, premium plus
  `auto_open_speak_mode`), on desktop too. The difference is the editor URL's own load: the edit route's
  `check_for_needing_purchase` (services/app-state.js:3073) runs before the signed-in user has loaded on the slower
  emulator, takes the no-user branch and shows "Premium Membership Required"; edit mode starts only once it is
  closed. The spec taps Okay, as a person would. The earlier `current_mode` theory was wrong.
- **Emulator setup:** `goto('about:blank')` never fires load on Android Chrome over DevTools (the hang in page setup);
  the tab now leaves the app with `location.replace` and the spec waits for the URL. `E2E_ANDROID_SERIAL` pins the
  emulator when another one runs (the Sync session booted a second AVD on 5556).
- **Phones, Basic:** the bar's Edit Board is hidden; the board menu (hamburger) has it, and Save sits behind the
  toolbar's wrench, so the spec waits for edit mode instead of a visible Save.

Results, all against a served bundle checked for the code under test (`curl` of `/assets/frontend.js`):

| Run | Chrome | Firefox | Safari | Pixel 7 | iPhone 15 | iPad | Android emulator |
|---|---|---|---|---|---|---|---|
| With the fix (5 tests) | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 |
| Mutant A: develop's app code (4 no-change tests) | 4 fail | 4 fail | 4 fail | 4 fail | 4 fail | 4 fail | 4 fail |
| Mutant B: no empty-value comparison (4 no-change tests) | 4 fail | 4 fail | 4 fail | 4 fail | 4 fail | 4 fail | 4 fail |

Every mutant failure is the undo assertion (`history: 1`; in the Redo tests also `future: 0`), none a timeout or setup
error. Unit mutant B (filter "visit to Button Settings"): 13 pass, only "makes no step for the empty inflections closing
writes" fails. The first browser mutant B batch was discarded: `git checkout` deletes and recreates a file, Ember
rebuilt on the delete only, so that batch may have been served mutant A's bundle. Lesson: change files in place during
a mutant run, and check the served bundle before trusting a result.

Follow-up (not in this PR, pre-existing): on a slow device, opening the board editor's URL directly shows a premium
user "Premium Membership Required" before their account has loaded (check_for_needing_purchase's no-user branch).
Draft issue for the PR description.

Remaining before the PR: adversary review of the fix code, learnings entry, /pr-preflight.

## Unit 2: draft 5

To be written after unit 1 is verified.
