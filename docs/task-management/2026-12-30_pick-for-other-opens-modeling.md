# Picking a home board for a communicator opens it, modeling for them (KAN-68 follow-up)

Branch `traci/feat/pick-for-other-opens-modeling`, from develop at c43da3c29.

## Request

Traci, 2026-12-30: when a supervisor picks a home board for a communicator, open that communicator's new home board
instead of their boards list, modeling for them (option 1 of the KAN-68 follow-up proposal; option 2, Speak As, was
not chosen because taps would count as the communicator's own speech).

CoughDrop had no board picker; its Set as Home showed "Great! This is now the user's home board!" and stayed put
(upstream 55aaa8aab, `application.js:486`). The boards-list landing was LingoLinq's own choice (ed3420526,
2026-08-06, "no speak-mode handoff when picking for another user"), made because plain speak mode would log the
supervisor's taps against the wrong person. Modeling answers that concern: the supervisor stays themselves.

## What changed

- `utils/board_picker_landing.js#after_pick_for_other` takes a sixth argument, `model` = `{ app_state, user_id }`.
  In Modern, with it, the landing is `set_speak_mode_user(user_id, true, true, key)`: the caseload Model button's
  entry (`controllers/caseload.js#_enterSpeakModeForSuperviseeId`), with the new key passed so a cached communicator
  record that predates the new home board cannot send the supervisor to the old one. Without it, the boards list as
  before. Basic is unchanged (board-alt, normal mode).
- `model` is separate from `appState` because the trial bar deliberately passes no `appState`: in Basic that
  argument clears the mode, which could drop edits (`components/trial-bar.js`).
- Callers: `components/board-preview-overlay.js#_finishPickForHome` (Pick this Board / Copy as Home Board),
  `controllers/board-picker.js#_afterHomeBoardAssigned` (recommended board), `components/trial-bar.js` (Use this
  board, Modern trial). Each passes the communicator's backend id (`utils/backend_user_id.js`).

## Tests

The old Modern landing was pinned in four places; Traci's request changed that specification, so each Modern
assertion now states the new landing (a `set_speak_mode_user` stub was added where the stub service lacked it):

- `tests/unit/utils/board-picker-landing-test.js`: new test for the modeling landing, with a Basic control; the
  existing call without `model` still asserts the boards list.
- `tests/unit/controllers/board-picker-pick-for-other-test.js`: the Modern case.
- `tests/unit/components/trial-bar-test.js`: the Modern half of "Use, for a communicator", plus a Basic control.
- `tests/unit/utils/home-board-message-test.js`: the other-person case; stubs `set_speak_mode_user` on the real
  service so the unit test fetches no user.

Run: the four modules, 50 tests, all pass (Node 22, filtered against one test build). Falsified: with the modeling
branch disabled, exactly the four new assertions fail; restored. `npm run lint:js:ci`: new=0.

## Expired communicator fix (Traci approved, 2026-12-30)

`services/app-state.js:1955`: `home_in_speak_mode`'s follow-up after the `premium-required` reminder was a plain
`function` calling `this.home_in_speak_mode`, so `this` was undefined and Speak Mode never opened for an expired
communicator (the caseload Model button had the same defect). Now an arrow function; one line, line count unchanged
because app-state.js has line-anchored `.eslint-todo` rows.

Red test: `tests/utils/app_state-test.js`, describe "home_in_speak_mode after the upgrade reminder", placed at the end
of the file so the grandfathered lint rows above it do not shift (the first placement moved a `later` row at 3119 and
the gate failed). Before the fix it fails with "Cannot read properties of undefined (reading 'home_in_speak_mode')".
Test data note: a home board without an `id` would make `home_in_speak_mode:1960` (`preferred.id == home_board.id`,
undefined == undefined) swap the forced key for the stored home board; real home boards carry an id, so the test's
does too. app_state module: 192 tests, 191 pass, 1 skip, 0 fail; with the fix reverted only the new test fails.

## The same defect in toggle_mode (Traci approved after an adversarial review, 2026-12-30)

`services/app-state.js:1817`: `toggle_mode`'s reminder follow-up called `this.toggle_mode(mode, opts)` from a plain
`function`, so Speak Mode never turned on after the reminder for an expired user or a modeling-only supervisor. That
includes modeling for a communicator (every `set_speak_mode_user(..., keep_as_self=true)` caller: the caseload Model
button, remote modeling, the dashboard, and this branch's picker landing), where `home_in_speak_mode` has already
changed the route, so the board showed with Speak Mode off.

Adversarial review (an independent reviewer, then each key claim checked here):
- `premium-required` cannot be dismissed by Escape or the backdrop (`@uncloseable`); its X and Okay buttons call
  `modal.close(true)` (`components/premium-required.js:50`), which resolves (`utils/modal.js:396-405`). So every close
  takes the broken path. CONFIRMED.
- Intent: upstream (869c59c2f, 2016) called the module's `app_state.toggle_mode` / `app_state.home_in_speak_mode`;
  the service migration 48a055d55 changed both to `this.` (blame on 1817-1819). The comment above calls it "a
  closeable notice". CONFIRMED.
- Re-running is safe: the first pass returns before `current_mode` is persisted; `opts.reminded` prevents a loop;
  the level logic is idempotent on the re-run. No existing test encodes the broken behaviour.
- Recorded, not fixed (separate behaviour change): an expired user entering through `home_in_speak_mode` as
  themselves gets two reminders in a row, because `home_in_speak_mode` does not pass `reminded` on to its
  `toggle_mode` call (`app-state.js:2029`). It is upstream behaviour (869c59c2f:330, :352). Before this fix the
  second close left Speak Mode off; now Speak Mode opens.

Fix: the one line becomes an arrow function (no line-count change). Red test: "should enter Speak Mode through
toggle_mode after the upgrade reminder for an expired user" (does not stub `toggle_mode`); before the fix it fails with
"Cannot read properties of undefined (reading 'toggle_mode')". app_state module 193 tests, 192 pass, 1 skip; a slice
of speak, model, premium, caseload, picker, trial bar and home board modules: 837 tests, 0 fail. A full local suite
was not run because another session's `ember test` was running (contention truncates runs); CI runs it.

## Local click-test (2026-12-30, branch at 4fb915afb)

A separate local stack, so the other sessions' stacks were not touched: Rails on 5195, a Resque worker, Ember on 8195,
with `REDIS_NAMESPACE_SUFFIX=-development-pickmodel` (`config/initializers/resque.rb:102-115`; the database number in a
`REDIS_URL` is ignored by `redis_options`, so a namespace is the only isolation). Two fake accounts made by a runner
(`pmk-sup-*` supporter, `pmk-comm-*` communicator, `@example.com`, supervisor linked with edit).

Supervisor: Caseload, choose board, All Available Boards, Vocal Flair 112, Copy as Home Board:
- 0 to 8.1 s overlay, then "Setting up your board... Copying the full board set"; 12.9 s "Great! This is now the
  user's home board!".
- 16.0 s, one navigation, to `/pmk-comm-*/board-detail/vocal-flair-112` in Speak Mode with the MODELING badge; the
  first-visit "Welcome to Speak Mode" tip showed (a new account).
- The server already had the communicator's home board as their own copy (parent `lingolinq/vocal-flair-112`, 96
  linked boards) at the moment of landing; the supervisor's own home board stayed null; category grouping stayed off.
- 404s: the existing-copy lookup at 0.0 s and the new copy's button set at 10.5 s, both seen on staging before as benign.

Not exercised live: the expired-communicator reminder (unit-tested), Basic (unchanged), the trial bar and the
recommended-board path (unit-tested; same util). Cleanup: both accounts flushed (`boards_left` 0), the three processes
stopped, the 1002 keys under the namespace removed, local session files and the password file deleted.

## Open

1. **Lifecycle risk, by reading:** if the user lookup inside `set_speak_mode_user` fails, it shows an error and the
   supervisor stays on the picker. The copy needs a connection and the communicator record is already in the store,
   so this is unlikely.

## Local adversary review (/adversary-review-local, 2026-12-30, at 488aa511b)

The local substitute, not the canonical `/review-pr` or `/adversary-review`. Two read-only reviewers (landing slice;
app-state slice); each finding checked here.

1. **Medium, CONFIRMED: the landing leaves Speak Mode's root without an id.** `board_picker_landing.js:42` passes only
   the key, so `set_speak_mode_user` builds `force_board_state: {key}` (`app-state.js:2403`) and `toggle_mode` stores
   `root_board_state = {key}`. Find a Button reads `root_board_state.id` first and otherwise
   `currentUser.preferences.home_board.id` (`components/find-button.js:272-273`); while modeling, `currentUser` is the
   supervisor, so it walks the supervisor's home board, not the communicator's. Home is not dimmed on the home
   board (`controllers/application.js:2175`). Same pattern already exists for caseload's eval-avoid `forceKey`.
   Introduced by this branch. Fix pending Traci's decision.
2. **Medium (UX), CONFIRMED by trace: two reminders in a row.** `home_in_speak_mode` does not pass on that it showed
   a reminder to its `toggle_mode` call (`app-state.js:2029`), so an expired user entering as themselves, or a
   modeling-only supervisor modeling an expired communicator, sees `premium-required` twice, then Speak Mode opens.
   develop: once, then nothing. Upstream had the double prompt (48a055d55^, utils/app_state.js:1199-1210). Not a loop.
   Possible fix: pass `reminded: true` only when this call actually showed one (not the caller's `reminded`, which
   `set_speak_mode_user` sets from `!jump_home` and would suppress a modeling-only supervisor's own reminder).
3. **Low, PLAUSIBLE: the picker is live briefly before the landing.** The click-test trail shows about 0.3 s between
   the preview closing (12.9 s) and the loading overlay (13.2 s); a second pick in that window would start a second
   copy. Not reproduced.
4. **Low, PLAUSIBLE: trial bar's Use for another user ends in Speak Mode after a long copy** even if the supervisor
   moved on meanwhile; before, it sent them to the boards list (also a navigation away). Not traced further.
5. **Low: test 1 of 'Speak Mode after the upgrade reminder' stubs `toggle_mode`**, so it cannot see finding 2's second
   reminder. Correct for what it tests.
6. **Nit, not acted on:** `aiden_parker` in new test data follows the existing fixtures (8 uses in
   `board-picker-landing-test.js` on develop).

Checked clean: communicator id in all three callers; Basic unchanged; the edited tests are not weaker (exact
`deepEqual`, Basic controls added); stubs restored; no lint-row shift; no new user-facing strings.

## Review findings 1 and 2 fixed (Traci approved, 2026-12-31)

1. **Root without an id.** `set_speak_mode_user`'s `board_key` may now be a board state `{id, key}` as well as a key
   (`services/app-state.js:2356`, `:2403`); the landing passes `{ id: model.board_id, key }` when the caller has the
   board's id (`utils/board_picker_landing.js`), and all three callers pass it (the overlay's `homeBoard`, the
   picker's `home`, the trial bar's `home`). Red test: "should keep the given board's id as Speak Mode's root when
   modeling" (before: the whole object became the route key); util test "hands over the new board id with its key".
2. **Two reminders.** `home_in_speak_mode` marks `opts.reminder_shown` when its own reminder closed (`:1956`) and
   passes `reminded: !!opts.reminder_shown` to its `toggle_mode` call (`:2029`); the caller's `reminded` is not
   forwarded, so a modeling-only supervisor still gets their own reminder when the communicator's did not show.
   One reminder per entry: a modeling-only supervisor modeling an expired communicator now sees the communicator's
   reminder only. Red test: "should show the upgrade reminder once when an expired user goes home in Speak Mode"
   (before: two `premium-required` opens).

Every app-state edit stays on its own line (baseline rows at 2040 and 2085). Falsified by putting the pre-fix
`app-state.js` and util back in a mutant build: all three new checks failed; restored. app_state module 195 tests,
194 pass, 1 skip; slice (speak, model, premium, caseload, picker, trial bar, home board, find button) 862 tests,
0 fail; `lint:js:ci` new=0. Findings 3 and 4 (PLAUSIBLE, low) stay recorded, not fixed.
