# Offline Speak with no home board (2026-12-01)

Report (CONFIRMED by Traci on the Android emulator and desktop Chromium, develop, 2026-11-29): a signed-in account
with NO home board, offline, cold start, lands on the dashboard (Basic: Speak, Reports, Modeling Ideas, Settings).
Tapping Speak shows "You haven't selected a home board yet." and stays put, although boards saved on the device are
listed by "Boards on This Device" (PR #1328) and the Always-Available Boards (`/offline-boards`) open with no internet.
Follows #1209 (offline board fallbacks, `leave_unsaved_board`).

Decided (Traci, 2026-12-01, option B): offline AND no home board, tapping Speak (Basic and Modern) opens Boards on
This Device when any board is saved on the device for this person; otherwise the Always-Available Boards. Online
unchanged, start-up routing unchanged, Speak Mode itself untouched, no feature flag (a fix).

Learnings consulted:
- learnings-archive/2026-11.md "A test that releases 'the latest' pending read can pass a mutant when an observer
  starts a second read" (keep every resolver; run the mutation) and "Ember test runs from two sessions: a separate
  --test-port" (used: --test-port 7471).
- learnings-archive/2026-11.md "Stubbing utils/_stashes from a test" (stub the component seams, not the import).
- learnings-archive/2026-09.md "Before redirecting a page away for a view, check what only that page provides":
  `/offline-boards` is bundled and opens offline; Basic search does not. Checked: no route redirects a Basic viewer
  away from `/offline-boards` (only the View menu maps it, `utils/basic_landing.js:46`).
- No LEARNINGS.md entry matched home board / offline-boards / device_boards / Speak tile / no_home_board.

## Fact sheet

(a) Where is "no home board" READ, and where is the message shown? Per view.

- Basic Speak tile: `components/dashboard/classic-view.hbs:936` sends `homeInSpeakMode` (no args) through
  `ctrlAction` (`classic-view.js:70`). The action is the parent's, `components/dashboard/authenticated-view.js:1829`
  (ClassicView extends AuthenticatedView, `classic-view.js:49`). For a person with no communicators it ends in
  `this.appState.home_in_speak_mode()` (`:1840`). CONFIRMED.
  `services/app-state.js` `home_in_speak_mode` (:1925) computes `preferred = force_board_state || user_preferred ||
  fallback_board_state || stashes root_board_state` (:1945), where `user_preferred` is the starred-boards board when
  `sync_starred_boards` is on (and the person has starred boards or a home board), else `preferences.home_board`
  (:1938-1944). Only when `preferred` is empty does it show `no_home_board_yet` with `modal.warning` (:1960-1977).
  CONFIRMED. So the message needs no home board AND no last board (`root_board_state`).
- Modern Speak card: all four variants (`authenticated-view.hbs:329-411`) send `go('speak')`
  (`authenticated-view.js:1383`). `speak_target` (:1888) returns the home board, else `root_board_state`, else the
  session-history last board, else null; null goes to `user.boards` (:1405-1410). CONFIRMED by reading. Modern's card
  never shows the message: offline it lands on the Modern boards page, whose Mine tab offline is Boards on This Device
  (`controllers/user/index.js:1379` `update_selected` -> `show_device_boards` :1958), with its empty state "No boards
  are saved on this device yet" (`components/device-boards-grid.hbs:38`) when nothing is saved. NOT run in a browser.
- `routes/index.js` has its own `homeInSpeakMode` action (:322) with no sender found (grep of `homeInSpeakMode` in
  app/); untouched. CONFIRMED by grep.
- Out of this change: the header Speak menu's "Speak Mode" (`components/speak-menu.hbs:522` `speak_mode_toggle`) and
  `toggle_mode` (`app-state.js:1489`) also reach `home_in_speak_mode()` with no options, so they keep the message.

(b) Shapes.

- `persistence.online`: true / false (`!online` is what both device-list readers test: `classic-view.js:694`,
  `controllers/user/index.js:1379`). CONFIRMED.
- `preferred` in home_in_speak_mode: home board object, starred-boards `{key: 'obf/stars-<id>'}`, `root_board_state`,
  or null (only null shows the message). CONFIRMED (:1938-1960).
- "A board is saved on the device for this person": the #1328 reader `device_board_list` (`utils/offline_board_list.js`
  :215) with the same options the two views pass (`classic-view.js:712`, `controllers/user/index.js:1977`):
  `me = current_device_db_user()` (null unless the open device DB is the signed-in person's), `shared` = device not
  "trusted" (`utils/offline_shell.js:144`), `sync_log`, `board_verdicts`. It resolves a list (possibly empty), or an
  empty list marked `read_failed` when the database read throws; it never rejects (:226-230). When `me` is not this
  person, the Basic view shows "can't be shown" (`deviceBoardsRefused`) and the Modern view leaves the device view.
  CONFIRMED.
- The read is async (IndexedDB / SQLite `find_all('board')`).

(c) Cross-file claims.

- `/offline-boards` is route `offline_boards` (`router.js:117`), template + controller only (no route file), opens
  bundled boards with no network; `leave_unsaved_board` already uses it (`utils/board_device_copy.js:85`). CONFIRMED.
- Basic's Boards tab offline renders `Dashboard::DeviceBoards` from `deviceBoards` when `showOffline`
  (`classic-view.hbs:658-668`); `showOffline` is set true offline by `checkForBlankSlate`
  (`authenticated-view.js:441-443`), and `load_device_boards` runs on insert offline (`classic-view.js:138`).
  Switching tab is `set_index_nav('boards')` (`classic-view.js:509`, parent `authenticated-view.js:1656-1672`).
  CONFIRMED.
- Start-up calls of `home_in_speak_mode` (`routes/index.js:147`, `:264`) require a home board key and pass no new
  option, so they are unchanged. CONFIRMED.
- Line-anchored lint: no `.eslint-todo` rows for `services/app-state.js` lines 1900-1999 or for
  `authenticated-view.js` near :1405/:1840 (its last row is :1794); none for `classic-view.js`. CONFIRMED.

## Proposal

Answer to the sub-question, "a board is saved on the device":
the #1328 reader decides, with the options its views use. Speak goes to Boards on This Device exactly when that view
would list at least one board for this person (own device database, the shared-device rule, revoked boards and sync
verdicts applied); an empty list, a failed read, or a device database that is not this person's goes to the
Always-Available Boards, so Speak never lands on an empty or "can't be shown" list. A read that has not finished in
`DEVICE_READ_WAIT_MS` (5 s, `utils/board_device_copy.js:44`, via its `within`) counts as saved, as `device_has_board`
treats a slow database: the view then shows its own "Finding the boards on this device..." until its read lands.
Reaching the view: Basic switches the home page to its Boards tab (`set_index_nav('boards')`, the tab click's own
action; we are already on that page); Modern goes to `user.boards` (the route the card already uses).
The wait: the read is local; a second tap while it runs is ignored (one landing), and nothing navigates if the
dashboard was torn down meanwhile (the person went elsewhere).

Trigger: only where today's flow has nowhere to go (no home board AND no last board), so a saved last board still
opens as today (Rule #0.3). Basic: exactly where `home_in_speak_mode` would show `no_home_board_yet` for the person
themself; Modern: `speak_target` null. A no-home person whose last board is not saved still goes through #1268's
`leave_unsaved_board` (to `/offline-boards`): not changed here.

A. (chosen) A small shared unit plus one hook per view.
   - New `utils/offline_speak_landing.js`: `offline_speak_landing(view, user)` returns false when online (caller keeps
     today's flow), else reads the device via `device_board_list` and navigates (view `_openDeviceBoards` or
     `offline_boards`); returns true.
   - Basic: `authenticated-view.js:1840` passes `{when_no_board: ...}` to `home_in_speak_mode`; app-state's no-preferred
     branch, on the person-themself line only, calls it and returns when it handled the tap. The option is passed by
     nothing else, so every other caller (start-up, header Speak Mode, Model for / Speak as) is unchanged.
   - Modern: `go('speak')`'s no-target branch gets `&& !this._offlineSpeakLanding(user)`.
   - ClassicView overrides `_openDeviceBoards` (tab switch); AuthenticatedView's goes to `user.boards`.
   Edits to existing lines are in place (same line count), so the line-anchored lint baseline holds.
B. Decide in the dashboard only, replicating `home_in_speak_mode`'s `preferred` rule (home / starred / last board) in
   the Basic handler. No app-state edit, but a second copy of that rule that can drift (Rule #0.6); rejected.
C. Put the branch in `home_in_speak_mode`'s no-preferred branch for every caller. Also fixes the header Speak Mode,
   but app-state cannot switch Basic's tab in place, and it would change every caller at once; rejected for this
   scope (follow-up below).
Simplest alternative considered: link to `/offline-boards` always. Rejected: the decision is to prefer the person's own
saved boards.

Risks: a store push of the listed boards on the tap (the same records the view pushes when it opens, so none new);
a 5 s worst case before the tap acts on a very slow database (bounded).
Unresolved: whether the header Speak Mode (`speak_mode_toggle`) and the supporter "Speak as me" path should follow
(left as is; follow-up).

Tests (red first): unit tests on both components: offline + no home + saved board -> Boards on This Device
(Basic: `index_nav_state` 'boards'; Modern: `user.boards`), offline + nothing saved -> `offline_boards`, read failed or
another person's database -> `offline_boards`, online -> today's behaviour (Basic: message shown, no device read;
Modern: `user.boards`, no read). Mutation: make `offline_speak_landing` return false (no offline branch) and the offline
tests go red.

## Implementation (A)

- `app/frontend/app/utils/offline_speak_landing.js` (new): `saved_for_speak` (the decision) and
  `offline_speak_landing(view, user)` (the tap).
- `services/app-state.js:1974`: `when_no_board` asked on the person-themself line of the no-board branch, in place
  (same line count).
- `components/dashboard/authenticated-view.js:1405` (Modern `go('speak')`, no target) and `:1840` (Basic
  `homeInSpeakMode`, last branch), in place; a `reopen` at the end adds the device seams, `_offlineSpeakLanding` and
  Modern's `_openDeviceBoards` (`user.boards`). `classic-view.js` overrides `_openDeviceBoards` (Boards tab).
- No new user-facing text; no template changed; no flag.

Trace to the read: the Basic guard runs inside `home_in_speak_mode`'s `!preferred` branch, after the starred / home /
last-board resolution (:1945) and only on the person-themself line (:1974), so it precedes the only `no_home_board_yet`
warning on that path. The Modern guard is the `else if` that precedes the only `user.boards` transition of the
no-target case (:1405).

## Tests

Red first (before the fix, `--filter "/offline speak with no home board|when_no_board/i"`, 14 tests): 8 failed for the
right reasons: Basic offline tap showed the message (`warned` 1, expected 0); Modern offline tap never read the device
(reads 0) and opened `user.boards` with nothing saved; app-state never asked `when_no_board`. The 6 guards (online
unchanged in both views, option declined keeps the message, board to open, another person's message, torn-down page)
passed before and after.

Green: the same filter plus the util module, 18/18. Neighbours timing-strict
(`--query timingStrict=1 --filter "/classic-view|dashboard|app_state|offline speak|offline board|device boards/i"`):
437 tests, 436 pass, 1 skip, 0 fail.

Mutations (one test build, switched by `?mut=<n>`, tree restored with `git checkout` and checked clean):
1 offline branch removed: 7 red. 2 app-state hook ignored: 1 red. 3 Basic opens Modern's boards page: 1 red.
4 another person's device database accepted: 1 red. 5 double-tap guard removed: 1 red. 6 torn-down check removed:
1 red. 7 always "saved": 6 red. None survived.

Lint: `node scripts/eslint-todo-gate.js`: new=0 (findings 1545, baseline 1548). No .hbs changed.

E2E: not run. The emucheck harness folder named in the brief is not in this session's scratchpad any more, and the
`lingolinq-e2e-emucheck` database is not listed locally; rebuilding both was not cheap.

## Not covered / follow-ups

- Header Speak menu "Speak Mode" (`components/speak-menu.hbs` `speak_mode_toggle`) and `toggle_mode` still show the
  message offline with no board (they pass no `when_no_board`). Same root idea; left for a decision.
- A supporter with communicators taps Speak, picks themself in the switcher: `set_speak_mode_user` path, unchanged.
- A no-home person whose LAST board is not saved: #1268's `leave_unsaved_board` sends them to `/offline-boards` even
  when other boards are saved (unchanged here).
- The device-list options (`me`, `shared`, `sync_log`, `verdicts`) are now built in three places (classic-view,
  controllers/user/index.js, this util); a shared builder would be a separate refactor.
- Real-device check (Android emulator, desktop Chromium Pixel 7) of: offline cold start as a no-home account, Speak
  opens `/offline-boards`; with a saved liked board, Speak opens Boards on This Device.
