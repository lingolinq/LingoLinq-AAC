# 2026-12-13: Basic "Try this Board" and "Pick this Board" open in normal mode, even after Speak Mode was left by a reload (P5)

Branch `traci/fix/basic-try-normal-mode`. Staging problem P5 (`~/lingolinq-handoff/2026-12-11-staging-checks/PROBLEMS.md`):
after the browser had been in Speak Mode and left it by reload or navigation instead of Exit, Basic "Try this Board"
opened the board in Speak Mode with no trial bar (no Use this board / Try another / Close).

LEARNINGS consulted: `LEARNINGS.md` "global_transition ... mode derives only from `stashes.current_mode`" (matches the
cause below).

## Facts (origin/develop 084d5d4ec)

1. **Where the value is read.** The Basic trial bar shows only outside Speak Mode:
   `components/trial-bar.js:57-59` (`!appState.speak_mode && !appState.edit_mode` for `view === 'basic'`).
   `speak_mode` is `stashes.current_mode == 'speak' && currentBoardState` (`services/app-state.js:3493-3495`). CONFIRMED.
2. **Every shape it holds.** `current_mode` is 'default', 'speak' or 'edit' (default `services/stashes.js:100`), saved
   to localStorage on each write and read back on boot (`stashes.js:72-79`). Only Exit (`toggle_mode`) writes
   'default' back after Speak Mode (`app-state.js:1831`); a reload, Back or typed address leaves 'speak' saved. Keeping
   it is intended: the dashboard reopens Speak Mode on login from it (`routes/index.js:204`). CONFIRMED.
3. **Cross-file claims.**
   - The dashboard route clears the mode (`routes/index.js:279`, `clear_mode()`) unless it is jumping into Speak Mode
     on login, so a stale 'speak' reaches the picker only when the dashboard is skipped (reload, Back, typed
     address). CONFIRMED. (The investigation's claim that the dashboard resets only 'edit' was wrong: line 260 resets
     'edit', and line 279 clears every mode on the paths that fall through.)
   - Basic Try and Pick land through `utils/board_picker_landing.js` (`open_picked_board`, `after_pick_for_other`),
     whose header states the intent: Basic opens the board "in normal mode". Neither touches `current_mode`.
     Callers: `components/board-preview-overlay.js:330` (Try), `:457` (Pick for self), `:401` (Pick for a
     communicator), `components/trial-bar.js:140` and `controllers/board-picker.js:211` (pick for a communicator).
     CONFIRMED.
   - `app_state.clear_mode()` (`app-state.js:1628-1631`) is the existing primitive that returns to normal mode, as
     the dashboard and `routes/bento.js:88` use it. CONFIRMED.

## Decision

Clear the mode in the Basic branch of the two landing functions, which take app state as an optional last argument.
Modern is untouched (its board page sets Speak Mode itself). Rejected: clearing a stale 'speak' at boot (breaks the
login resume at `routes/index.js:204`); showing the trial bar in Speak Mode (contradicts its design).

## Progress

- Red tests in `app/frontend/tests/unit/utils/board-picker-landing-test.js`.
- Fix: `basic_normal_mode(appState)` in `utils/board_picker_landing.js` calls the existing `clear_mode()` in the
  Basic branch of `open_picked_board` and `after_pick_for_other`; both take app state as an optional last argument.
  Every caller passes it: `components/board-preview-overlay.js` (Try, Pick for self, Pick for a communicator),
  `components/trial-bar.js` ("Use this board" for a communicator), `controllers/board-picker.js`. The overlay's
  `app_state` is the `utils/app_state.js` proxy, which binds methods to the service, so `clear_mode` runs on it.
- Green: one test build; targeted timing-strict run (board_picker_landing, trial-bar, board-preview-overlay,
  board-picker) 77 of 77 pass, including the two new tests.
- Falsified: a second build with `basic_normal_mode` emptied (the old behaviour) fails "Basic Try and Pick clear a
  saved Speak Mode before opening the board" (1 of 11); restored, `cmp` clean.
- Lint: `npm run -s lint:js:ci` OK, no new findings; `git diff --check` clean.

## Review (adversary, 2026-12-13, reviewed 1f9822638): ship, nothing Critical or High

- F1 Low, fixed: `components/trial-bar.js` no longer passes app state to `after_pick_for_other`. The bar shows only
  outside Speak and edit mode (`trial-bar.js:57-59`), so the clear did nothing at tap time, and after a slow copy it
  could clear an edit mode started meanwhile and get past board-alt's leave guard (`routes/user/board-alt/index.js:223`).
- F2 Low, fixed: a test on the real app-state and stashes services. The fake-state tests did not prove the service's
  own `clear_mode` is what runs.
- Also covered: a stale saved 'edit' mode is now cleared on the same landings.
- F3 Medium, follow-up, pre-existing: `clear_mode` does not reset the "Speak as" identity (`speak_mode_user_id`,
  `speakModeUser`), which start-up restores after a reload (`app-state.js:564-568`); the next Speak entry then speaks
  as the communicator. Issue draft for the PR body.
- F4 Low, follow-up: a stale 'speak' still opens Basic boards in Speak Mode from other entry points (preview visit,
  classic view, search) that skip the dashboard. Exit is available there and no trial bar hides.
- Runs: two more builds. Mutant (clear emptied) fails both P5 tests, the fake-state one and the real-service one (2 of
  12); real build 78 of 78 targeted tests pass; lint no new findings.
