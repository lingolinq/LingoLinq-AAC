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

## Unit 3: "Premium Membership Required" on a slow load (Traci, 2026-12-15: fix it in this PR)

### Symptom
Chrome on the Android emulator, premium synthetic user, opening `/<user>/board-detail/<board>/edit` directly (a load,
not an in-app transition): "Premium Membership Required / This user's premium access has ended" appears and edit mode
waits until it is closed. Same user and URL on desktop Chromium: no notice.

### Fact sheet
- (a) Where read: `check_for_needing_purchase` reads `this.get('sessionUser')` once, at its first line
  (services/app-state.js:3074), and opens the notice when it is null OR really_expired OR modeling_only (:3080).
  The edit route calls it from setupController (routes/user/board-detail/edit.js:55) and enters edit mode only in its
  `.then`. CONFIRMED (code).
- (b) Shapes of `sessionUser` at that read: (1) a loaded user; (2) null while signed in, with the user fetch in flight
  (cold load: `global_transition` stores that fetch as `session_user_promise`, app-state.js:775-781, and
  `refresh_session_user` sets `sessionUser` when it lands, :2288-2309; `find_user` from setup_controller is a second
  writer, :471-544); (3) null while signed in with no fetch in flight or a failed one (offline, error); (4) null when
  signed out. Writers: find_user, refresh_session_user, reset (:426), logout (:2150). CONFIRMED (code).
- (c) That the emulator took the null branch: INFERRED by elimination, not observed. The user is premium
  (`currently_premium` true on the emulator after the load) and desktop shows no notice, so really_expired and
  modeling_only are false; null is the only branch left. Three probes to observe it directly failed (instrumentation,
  not results) and were stopped under Rule 0.13. The red unit test below demonstrates the mechanism instead.
- (c) Callers: about 25 (grep `check_for_needing_purchase`). Most run on a click after the app has loaded (shape 1);
  the cold-load ones are route hooks: routes/application.js:204, user/index.js:31, user/board-detail/edit.js:55,
  user/account.js:39, user/boards.js:98. CONFIRMED (grep), reachability of each on a cold load ASSUMED.

### Proposal
- **A (recommended): wait inside the check.** When `sessionUser` is null and the session is signed in, wait for the
  fetch already in flight with the existing helper (`utils/session_user_wait.js wait_for_session_user`, as
  routes/user/board-detail.js `_session_user_loaded` does), then judge the user it returns (or `sessionUser`). If the
  wait ends with no user (timeout, failure, nothing in flight) or the session is signed out, behave exactly as today
  (show the notice). Fixes every cold-load caller at the shared root.
- **B: wait in the edit route only**, before calling the check. Smaller, but leaves the other cold-load route hooks
  with the same defect.
- Rejected: treating "no user yet" as premium. It would let an expired or modeling-only account past the gate
  whenever its record is slow; modeling-only accounts are PREVENTED there (reject), not only reminded.
- Timeout: the helper's default is 1200 ms (`DEFAULT_WAIT_MS`); the emulator's user load is slower than that is
  unknown. routes/user.js uses 10000 ms offline. Proposal: 10000 ms, with no change of outcome on expiry (notice).
- Risks: (1) a cold-load caller now waits up to the timeout before its notice or its action, only when the user has
  not loaded; (2) the promise can resolve a different record than `sessionUser` if the session changes mid-wait
  (logout); judge `sessionUser` after the wait, falling back to the resolved record only if it is still null;
  (3) gating: the outcome for a really_expired or modeling_only user must be unchanged once known.
- Open questions: does any caller depend on the check resolving synchronously in the same runloop (guided-tour.js:529
  mentions the edit route's promise)? Is `session_user_promise` always set on a cold load (it is set only on
  routeWillChange with no sessionUser)?

### Red test (before the fix)
Unit test of `check_for_needing_purchase` in services/app-state tests: session signed in, `sessionUser` null,
`session_user_promise` resolving shortly with a premium user (and setting `sessionUser`): expect `{dialog: false}` and
no `modal.open`. Fails today (opens the notice). Companions: the promise resolving with a modeling_only user rejects
after the notice; with really_expired it resolves after the notice; signed out and no promise: notice as today.
Mutation that must fail them: the current code (no wait).

### Adversary review of the proposal (round 1, 2026-12-15) and what I verified
- High, verified: the edit route's `.then` (routes/user/board-detail/edit.js:55-83) has no check that the person is
  still on the editor. With a wait of up to 10 s in front of it, a late continuation sets `edit_mode` on a page they
  left. Plan A blocked.
- Medium, verified: fact (c) callers above is wrong. routes/application.js:204, user/index.js:31, user/account.js:39
  and user/boards.js:98 are inside `actions:` handlers (taps after load). Only edit.js:55 runs during a load.
  So the shared-root argument for A falls away.
- Medium, verified: `wait_for_session_user` listens only to `session_user_promise`. `find_user` can set `sessionUser`
  from the device copy while that fetch is still pending (refresh_session_user reloads first when the record is over
  5 minutes old, models/base.js:44-52, app-state.js:2288-2309), so the wait can sit out its whole timeout with a user
  already present.
- Medium: the red test plan above passes with a plain fixed delay; it needs cases a delay cannot pass.
- Low: check the session is the same signed-in one after the wait. Low: assert the notice's `reason`, not only that
  it opened.
- Separate root-cause question (not this PR): `refresh_session_user` withholds the device copy until the reload lands.

### Revised proposal (plan B), for review round 2
Change the edit route only; `check_for_needing_purchase` is untouched.
1. In `setupController`, after the existing setup and before the check, if `appState.sessionUser` is null and the
   session is signed in, wait for the FIRST of: `sessionUser` becoming non-null (observer on appState), the
   `session_user_promise` settling (`wait_for_session_user`, which always resolves), or a timeout (default 10000 ms,
   overridable on the route for tests). Cancel the observer and timer when the wait ends. If `sessionUser` is already
   set, no wait: the call happens in the same runloop as today.
2. After the wait: if the session is no longer signed in, or the route is no longer current for the same board
   (an entry token bumped in `setupController` and `resetController`, plus `model` identity), do nothing.
   Otherwise call `check_for_needing_purchase()` exactly as today; it re-reads `sessionUser` itself, so a still-null
   user shows the notice as today (no gate weakened).
3. In the check's `.then`, repeat the "still current, same board, same entry" guard before setting `edit_mode`
   (a notice the person dismisses late must not switch a page they left).
- Rejected: plan A (wait inside the shared check): the four other callers run after load and gain nothing; it
  changes timing for about 25 tap handlers.
- Rejected: treat "no user yet" as premium (lets expired / modeling-only accounts past while the record is slow).
- Risks: the editor stays in view mode up to the timeout when the user record is slow; the grid_loading fallback
  (edit.js:47-52) clears at 800 ms regardless. A leftover observer if cancel is missed (test asserts teardown).
- Open questions: is 10000 ms right (offline wait in routes/user.js is 10000)? Does guided-tour.js:529 rely on
  edit mode starting in the same runloop as setupController?

### Red tests for plan B (before the fix), route unit tests
1. sessionUser null, signed in, promise resolves later with a premium user: no notice, edit_mode set.
2. sessionUser set mid-wait by another writer while the promise never settles: no notice, edit_mode set before the
   timeout (a fixed delay shorter than the timeout cannot pass this and 3 together).
3. Nothing ever arrives: after the timeout the notice opens with reason "combo2-true.no-user", as today.
4. Signed out during the wait: no notice, no edit_mode.
5. Route exited during the wait: no notice, no edit_mode. And exited while the notice is open: no edit_mode after.
6. sessionUser already set (premium): no wait, same behaviour as today; modeling_only user: notice, no edit_mode.
Mutants that must fail: no wait (today's code); wait without the observer (fails 2); wait without the route guard
(fails 5); wait without the session check (fails 4).

### Adversary review of plan B (round 2, 2026-12-15, at 4d3beb083) and what I verified
Verdict: guard design sound; plan not ready. Verified by me at file:line:
- F1 Medium, verified: `wait_for_session_user` ends at its own 1200 ms default unless given a timeout
  (session_user_wait.js:33,37), and returns null at once with no promise in flight. routes/user/board-detail.js:722-725
  passes a timeout explicitly; plan B did not. As written the fix would stop working past 1.2 s, the reported case.
- F4 Medium, verified: during a setupController wait the page is live Speak Mode, not view mode
  (routes/user/board-detail.js:570-574 persists current_mode speak). Taps speak, are logged, folders navigate.
  The `afterModel` option (wait before the route resolves) was never weighed.
- F8 Low, verified: `global_transition` closes modals on routeWillChange (app-state.js:749), before resetController,
  so a wait ending in between could open the notice on the next page.
- Follow-up, verified: today a null-user notice RESOLVES when dismissed for everyone (app-state.js:3091-3096:
  `user && user.get('modeling_only')` is false when user is null). The no-user path is a reminder, not a gate;
  the earlier "rejected" reasoning overstated it.
- Taken as reported, not re-verified: F2 (emulator spec clicks Okay, so it cannot show the fix fails), F3 (router
  reset skips resetController; timers must be cancelled in willDestroy too), F5 (tests must use the real check with
  only modal.open stubbed; more mutants), F6 (token bump placement), F7 (observer judges the device copy).
- Checked sound by the reviewer: only edit.js:55 runs during a load; guided-tour question moot; the check re-reads
  sessionUser so expired / modeling_only outcomes are unchanged.

### Revised proposal (plan C), for Traci's go-ahead
Move the wait into the edit route's `afterModel`: if signed in and `sessionUser` is null, wait (10000 ms, passed
explicitly) for the first non-null `sessionUser` (observer) or the fetch settling with a user; resolve either way.
Ember keeps the loading page up and abandons the wait's continuation if the person navigates away, so no live Speak
Mode during the wait and no entry token for the wait itself. setupController is unchanged except the step-3 guard
(still on the editor for the same board) before setting edit_mode after a late notice dismissal. Cancel observer and
timer on settle and in willDestroy. To confirm first: afterModel of the child runs before the parent's setupController
(Ember resolves all models before any setupController); the loading template shown is board-detail-loading.
Tests: F5's list plus an emulator run asserting the notice never opens (F2), recording its reason if it does.

### Plan C as built (Traci approved 2026-12-15), and results
- Built as planned except step 3 (the "still on the editor" guard in setupController's `.then`) was left out:
  with the wait in afterModel the notice opens at the same moment as before the fix, so a late dismissal is
  today's behaviour, not something this fix introduces (Rule 16). The wait watches `sessionUser` only:
  refresh_session_user sets it before its promise resolves (app-state.js:2288-2304), and find_user cannot run
  during the wait because it runs from the application route's setupController, after every afterModel.
- Commits: 1521cb838 tests (red on develop's route), b3d1584a4 fix (utils/session_user_wait.js
  `wait_until_session_user`, routes/user/board-detail/edit.js afterModel + willDestroy), then a test correction:
  "a null write does not end the wait" first set a user then null, and the observer rightly ended on the user;
  it now sends a null change notice, which is what the test is about.
- Red (develop's route): 4 of 8 route tests fail for the right reason (3 "still waiting" assertions, 1 no wait to
  replace); 4 pin unchanged behaviour and pass.
- Green: 105 of 106 in the filtered run (new + device-copy + edit-route neighbours); the one failure was the
  test corrected above. Green NOT yet re-run after that correction.
- Mutants, one combined build: 1.2 s limit fails "outlasts 1.2 s"; no signed-in check fails "signed out";
  no cancel in willDestroy times out the last test (60 s timer kept). The two helper mutants (observer ends on
  null; no single-finish flag) did NOT run: the util module was filtered out.
- Lint: the CI gate (`npm run lint:js:ci`, ci.yml:377) is line-keyed; it reports edit.js 49->82, 79->112,
  80->113 and button-settings.js 1666->1667 (unit 1) as new. Updating `.eslint-todo` needs Traci's approval
  (Rule 14). device-settings.js:54 orphaned-action warning: likely the worktree reading the main checkout's
  templates; unverified.

### Stopped here (Rule 0.13), 2026-12-15
Two filter mistakes in a row: `--filter "a|b"` is a substring, not a regex (red run 1 matched nothing), and
the regex form seems to match lower-cased names, so "sessionUser" never matched the util module (red run 2 and
the mutant run). Next: rerun with `--filter "/waits for the signed-in user|until sessionuser is set/"` (check the
util tests actually run), first green after the test correction, then the two helper mutants; then the emulator
run asserting the notice never opens (F2), the device reruns, and an adversary review of the code.

### Resumed 2026-12-16
- `.eslint-todo`: Traci approved; only the four moved rows changed (ad64fae70). A full `lint:js:todo` also pruned
  stale rows and added the device-settings.js warning, so that output was discarded. The gate now reports only the
  device-settings.js:54 warning (not this branch's file; worktree artifact suspected, unverified).
- Filter lesson: `--module "<exact name>"` selects a module reliably; the `/a|b/` regex form did not match the util
  module even lower-cased.
- Green: route module 8/8; util module 5/5 (includes the corrected null-notice test).
- Helper mutants: observer ends on null fails "a null write does not end the wait"; no single-finish flag fails
  "cancel ends it..." (second removeObserver throws). With the earlier three, all five mutants are caught.
- Left: device-settings warning check on the main checkout, emulator run asserting the notice never opens (F2),
  device reruns, adversary review of the code. Paused to save Traci's usage.

### Devices and code review, 2026-12-16
- Lint warning device-settings.js:54: worktree artifact (the main checkout's template lacks the action; develop and
  this worktree have it). CI is unaffected.
- e2e now fails if the premium notice opens on a direct load (56e0e33ca). With the fix: 35/35 on seven projects.
  With the wait switched off (in-place edit, served bundle checked): the 3 direct-load Modern tests fail on the
  emulator with "Received: notice"; the other 2 open the editor another way. This confirms fact (c) directly.
- Adversary review of the code (at 56e0e33ca): no Critical/High. Medium "not shown end to end": answered by the run
  above. Low, accepted: the claim above that find_user "cannot run during the wait" is WRONG; entering the
  board-detail loading substate sets up the application route, so find_user runs and usually ends the wait early.
  The edit.js comment is corrected. Follow-ups for the PR: the wait can end on find_user's provisional local record
  (a just-upgraded modeling-only user could be blocked where develop let everyone in; suggest also requiring
  user.id == session.user_id); Speak to Edit with sessionUser still null waits up to 10 s with no loading page
  (needs both find_user tries to fail; very rare, leave).

## Unit 2: draft 5

### Reachability, traced in code 2026-12-16 (not yet reproduced in a browser)
- Path: dragging a button onto a folder in the editor (controllers/user/board-detail.js:10166 `switch_buttons`)
  opens "swap-or-drop-button" (utils/edit_manager.js:1641-1646); choosing move calls `move_button`
  (edit_manager.js:1667). CONFIRMED (code).
- `move_button` copies the button with `Button.create(button.raw())` (:1671) and the folder board takes it with
  `add_button`, which copies `button.raw()` again (models/board.js add_button). `raw()` keeps only
  `Button.attributes` (utils/button.js): `level_modifications` and `inflections` yes; `level_style`, `hidden_level`,
  `link_disabled_level`, `level_json`, `translations_hash` and `translations` no. CONFIRMED (code).
- Those dialog fields become saved data only in `process_for_saving` (edit_manager.js:2236; level form :2325,
  translations :2372), which runs when the SOURCE board is saved. After the move the button is cleared from the
  source (`clear_button`, :1709), so that save never sees it. CONFIRMED (code).
- So: change the levels or Language words in Button Settings, close it, drag the button into a folder and pick
  move before saving: the folder's copy carries the OLD level rule and none of the new words. INFERRED from the
  above; browser reproduction pending.
- Wider, unverified: saved translations live on the board (`board.translations_for_button`), and `add_button`
  copies none, so even saved words may not follow a moved button. CONFIRMED (code): translations are per board,
  keyed by button id (models/board.js:513); the server takes a button's words from its `translations` or the folder
  board's own entry for that id (app/models/board.rb:2323); the moved copy has neither. Saved words are lost too.

### Fix, 2026-12-16 (Traci: fix draft 5 on this branch, one PR)
- Tests 41fa14f6a (red on develop's move_button: 4 of 4 new fail, 10 existing pass). Fix: the level-form step in
  process_for_saving is now `apply_level_form`, shared with move_button; `carried_for_move` adds the button's words
  (unsaved `translations_hash`, else the source board's entry for its id) and the converted level form to the
  folder board's new button entry.
- Green: editManager module 194 pass, 1 skip, 0 fail (save path included).
- Mutants (one build): no board-words fallback fails only "saved words"; no level-form step fails only the two level
  tests; "unsaved words" still passes.
- Lint: nine edit_manager.js no-runloop rows moved (2008, 2015, 2060, 2075, 2512, 2537, 2615, 2813, 2884); moving
  them in `.eslint-todo` needs Traci's approval. Not done: browser check of the move, adversary review of the code.

- Browser check (desktop Chromium, real server, outside the repo: /home/tracid/bs-undo-probe/move-check.js): moving
  a translated button with an unsaved advanced level form into a new folder board stored es "manzana" and the level
  rule on the server. With the carry switched off (in-place, bundle checked): neither arrived.
- Adversary review of the code (2aa805bc1): no Critical/High. Fixed: Medium, Button Settings' empty language slots
  became the English label saved as that language's word (now dropped before building the list); Low, a refused or
  cancelled move changed the source button's levels (the form is now applied to a copy). Red then green: editManager
  197 (196 pass, 1 skip). Follow-ups: clear_button leaves the moved button's words on the emptied cell (pre-existing);
  the move still drops _pending_cascade_level and painted/suggested part of speech.
- `.eslint-todo`: the nine moved edit_manager.js rows updated (Traci approved); gate shows only the two worktree
  artifacts (copy-board.js:347, device-settings.js:54: the main checkout's older templates).
- Pre-PR adversary review (2026-12-17, at ce097da5b): ship with conditions, all met. Medium: the move's empty-slot
  filter only dropped `{}`, but closing leaves `{inflections: null}` (this log, line 131); the test used `{}` and
  proved nothing. Test now has both shapes (red: "es,de"), filter uses `without_empty` (now exported from
  utils/dialog_edit.js); editManager 196 pass, 1 skip. Medium: the PR body's draft 3 cause was wrong (develop's step
  came from the close action calling change_button every time, button-settings.js:1615); body rewritten. Medium:
  "modeling-only same outcome" holds only with a current record; reworded.
- Targeted review of those fixes (2026-12-17, at 6b84c308e): ship. Low, confirmed: a direct load now stops a
  modeling-only user (develop's no-user notice let them in); the edit.js comment and PR body said "same outcome",
  both reworded. Low, added: a test that a slot with a word but no label is kept (guard, passes; move_button 17/17).
  Low, accepted: a slot holding only `rules: []` is not dropped, so the label is saved for that language. CONFIRMED
  by me: closing writes rules only when the language's rules box has text (button-settings.js:298), `parse_rules`
  returns [] when no line is a valid "a=b" rule (edit_manager.js:238), and `without_empty` keeps every array
  (dialog_edit.js:36). Rare, loses nothing.
- Checked by me after that review: a filter that drops every slot without a label fails only "should keep a
  language slot that has a word but no label" (got ["es"]); restored.
