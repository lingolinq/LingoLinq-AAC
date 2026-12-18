# 2026-12-13: "Start talking now" speaks at once while the sign-up copy is pending (P11)

Branch `traci/fix/start-talking-at-once` (from origin/develop 3e23d44a8). Local only.
Background: `~/lingolinq-handoff/2026-12-11-staging-checks/PROBLEMS.md` P11 and P8.

## The problem (verified at origin/develop)

"Start talking now" (`components/guided-tour.js` `_welcomeAction`, ~1412-1424) calls
`utils/tours/start_talking.js#start_talking_now`, which shows "Loading your board..." (cleared by app-state's 15 s
overlay guard), then `copy_or_reuse_as_home(starter)`. That waits for the sign-up copy job up to
`SIGNUP_COPY_WAIT_MS` = 60 s (`utils/board-copy.js:95-127`), then `findExistingUserCopy`; with nothing found it starts a
SECOND copy (`edit_manager.copy_board`, no timeout). On staging under the P8 backlog (each starter job ~9 minutes) the
person waited 25+ minutes with no board, and a duplicate copy is likely.

## Learnings consulted

- `learnings-archive/2026-12.md` "2026-12-06: Check that a code path is reachable before you design a fix for it"
  (signup copy race #1482): traced the entry point live: the welcome card's `data-tour-action="speak"` ->
  `guided-tour.js` `_welcomeAction('speak')` -> `start_talking_now`. Reachable for every new communicator.
- "2026-12-12: Heavy work in an after_save callback" (the home save from Start talking now hit Rack::Timeout): the
  home save stays one `saveHomeBoard` call; nothing new is saved server-side.
- "A green freeze can still carry problems nobody ran on a deployed site" (each starter copy ~9 min on staging).
- LEARNINGS.md: no entry on start talking / signup copy / copy-progress beyond these.

## Q1. Can the sign-up copy's boards be found and reused before its job reports done?

- CONFIRMED `lib/user_board_provisioner.rb:111-134`: sign-up schedules one `Progress` per library board
  (`copy_board_to_library`, starter with `like_copy`) and records it in Redis (`lib/signup_copies.rb:19-28`,
  source key => progress id, 6 h TTL). `SignupCopies.pending` lists only progresses with `finished_at: nil`
  (`signup_copies.rb:51-53`); the user JSON carries it as `pending_signup_copies` (`models/user.js:83`).
- CONFIRMED `app/models/user.rb:4211`: the job's FIRST step is `original.copy_for(self)`, which saves the root copy at
  once (`app/models/concerns/relinking.rb:40-44`, `board.save!`), key `username/vocal-flair-60`, `parent_board_id` set.
  So `findExistingUserCopy` (`utils/board-copy.js:30-86`: `username/<slug>` + parent lineage) WOULD find the root
  seconds into the job.
- CONFIRMED `user.rb:4212-4220` then `BoardSetCopier#copy_and_relink` (`app/services/board_set_copier.rb:22-80`):
  phase 1 copies every downstream board, phase 2 relinks the new copies, including rewriting the ROOT's own buttons
  (mapper seeded with the root, `board_set_copier.rb:36`). Then `update_available_boards` and `like_library_copy!`
  (`user.rb:5205`, `4221`). The Progress reaches a terminal state only after all of that (P8: 534-635 s on staging).
- Answer: yes, the root is findable early, but it is not finished: until phase 2 its folder buttons still point at
  the LIBRARY sub-boards, and phase 2 saves the root again. Adopting it early would (a) save a half-linked tree on the
  device with the home-board sync, needing another sync later, and (b) let an edit the person makes to "their" board
  race the job's relink save. So the design follows the job to its END (a progress event with `finished_at`, which an
  errored job sets too: `signup_copies.rb:33`), then looks for the copy with the existing `findExistingUserCopy`.
  Effect on steps 1-2: none to the shape; it fixes WHEN the copy is adopted (job end, not root existence) and confirms
  that the library board is the right thing to speak on meanwhile (the root copy is the library board's content).
- Client give-ups are not job ends: `progress_tracker` reports `errored` with a `sub_status` and no `finished_at`
  after 6 failed polls (`utils/progress_tracker.js` check, `server_unresponsive`), for a missing status url, or an
  unreadable answer. CONFIRMED there. The follow treats only `finished_at` as the end and tracks again later on a
  give-up, so a network blip never starts a second copy.

## Q2. The library board as home before the swap

- CONFIRMED `user.rb:4478-4483`: a home board the person may VIEW is stored as is (`allows?(self, 'view')`, the
  library board is public). The trial bar's "Use this board" for yourself already stores a library board as home
  (`components/trial-bar.js:155-158`).
- Nothing writes into the library board: CONFIRMED `app/controllers/api/boards_controller.rb:857`
  (`allowed?(board, 'edit')` on update). In the app, edit mode on a board you cannot edit goes through the existing
  copy-first prompt (`copy_on_save`, `services/app-state.js:1800-1801`, `controllers/application.js` tweakBoard /
  edit_copy): the person makes their OWN copy. That copy is user-initiated and is the same as editing any library
  board today; it can be a second copy while the job runs. Not changed here (Rule 16); noted below.
- The home change schedules `update_home_board_inflections` (`user.rb:4010-4016`) for the library board and its
  downstream boards: `check_for_parts_of_speech_and_inflections` (`board.rb:2151`) writes only system part-of-speech
  annotations and skips buttons already at `INFLECTIONS_VERSION`. Same as the trial bar today. Cost: one extra round
  of these queued jobs per Start-talking user (once for the library board, once for the copy). ASSUMED cheap (no-ops
  on an annotated library board); not measured. Flagged for P8 follow-up.
- Sync: `sync_after_home_change` (`utils/home_board.js:76-82`) saves the library tree on the device, so the person can
  speak offline at once; a second home-board sync runs when the copy lands (as the trial bar's finishPick does).
- `like_library_copy!` (`user.rb:4235-4243`): home is not their copy, so it likes the newest copy: the job's copy.
  Unchanged.
- Supervisor views read `preferences.home_board`: they show the library board until the copy lands. Read-only.

## Q3. Offline at "Start talking now"

- Today (CONFIRMED by reading the chain): `wait_for_signup_copy` -> `progress_tracker` gives up after its retries ->
  `findExistingUserCopy` (forced server lookup) fails -> resolves null -> `copy()` -> `copy_board` rejects offline ->
  the error "We couldn't set up your board. Please choose one." and the board picker.
- New: offline (`persistence.online === false`) keeps EXACTLY today's path (the library board may not be on the device,
  and a home save made offline could not be confirmed). Online with no pending sign-up copy also keeps today's path
  (`copy_or_reuse_as_home`: a ready copy is reused at once). So offline behaves as today, never worse.

## Fact sheet

- (a) Where is the pending job READ? `user.get('pending_signup_copies')[starter.key]` (`utils/board-copy.js:107-108`),
  from the user JSON (`lib/json_api/user.rb`, `SignupCopies.pending`). CONFIRMED. The on-screen board is read from
  `appState.currentBoardState.key`; Speak Mode from `appState.speak_mode`; the root from
  `stashes.root_board_state` (`app-state.js:1359`, `jump_to_root_board`). CONFIRMED.
- (b) Shapes: pending entry absent (no flag, past TTL, job already finished when the user loaded); present and job
  still running; present but job finished/errored since the user loaded (first poll ends it); present and the server
  unreachable (give-ups). Home: none; already set (unchanged path). Online: true/false/undefined (undefined = treated
  as online, as `sync_after_home_change` treats it).
- (c) Cross-file claims: stage E (`utils/board_freshness.js`, PR #1558) is NOT on origin/develop (CONFIRMED: file
  absent at 3e23d44a8). Its quiet-moment rule reads `edit_mode`, `button_list`, `last_activation` (1.5 s), a finger
  down (`raw_events` `buttonTracker.buttonDown`), an open dialog (`modal.is_open()` / `modal.board_preview_open()`),
  scanning (`scanner.actively_scanning()`), Modern's own `sentence_parts` / `edit_mode`, and dwell/scanning prefs
  (`currentUser.preferences.device.dwell|scanning`). Written here as a small helper of its own
  (`utils/quiet_moment.js`) over those same signals; UNIFY with board_freshness's `is_quiet` / `in_place_allowed`
  after #1558 merges.

## Candidates

1. CHOSEN: speak at once on the library starter (saved as home, trial-bar style), follow the sign-up job with no
   timeout to its end, then the existing `copy_or_reuse_as_home` (reuses the job's copy; copies only if the ended job
   left none), then switch on screen at a quiet moment. One copy, no wait.
2. Adopt the root copy as soon as it exists (Q1). Rejected: half-linked tree synced to the device, and edits race
   the job's relink save.
3. Keep blocking, but with a longer wait and a status. Rejected: the person still waits minutes before speaking.
4. Server sets the copy as home at job end when home is the library board (`like_library_copy!`). Rejected: a job
   saving the user row is the documented hazard (`user.rb:4231-4234`), and it would not switch the board on screen.

## Design as built

- `utils/quiet_moment.js`: `can_switch_in_place(appState)` (no dwell, no scanning), `quiet_now(appState, busy)`, and
  `page_busy(appState, router)` (Modern's own sentence / edit mode). A guided-tour step on screen also counts as busy.
- `utils/home_copy_follow.js`: `follow_signup_copy` (track until `finished_at`, track again after a give-up, stoppable,
  every timer handle kept), `home_copy_superseded` / `adopt_landed_copy` (the trial bar's marker logic, now shared:
  `components/trial-bar.js` calls them), and `stop_all_follows` for the test harness.
- `start_talking_now`: online + pending sign-up copy + no home board -> save the library board as home, mark
  `home_copy_pending`, home-board sync, Speak Mode on it at once, quiet status in the copy-progress drawer (no
  percentage; hidden while in Speak Mode), follow the job, adopt, swap at a quiet moment with the note "Your own copy
  of this board is ready." Every other case: today's path unchanged.
- No feature flag: Traci treats this as a fix restoring intended behaviour (the welcome promises "Start talking now").

## Progress and results

- [x] Q1-Q3 answered (above).
- [x] Tests (commit 66cfc972a), then the fix (cabbcfc0b). Honest order: the tests were written in the same session
  after the code was drafted, and committed first; "red" is shown by mutant m1 below (the old path restored in the
  built asset), not by a separate pre-fix build (one Ember build per task: feedback_ember_build_once_at_end).
- [x] One test build (`ember build --environment test`), targeted timing-strict runs:
  - `/home_copy_follow|communicator welcome|copy-progress-drawer quiet|trial-bar|trial bar|copy-progress/i`:
    71/71 pass. New modules ran by name: home_copy_follow 11, communicator welcome 22 (14 existing + 8 new),
    copy-progress-drawer quiet 2; trial-bar modules 25 (the shared-helper refactor), copy-progress 7+2.
  - `/guided.?tour|poller|board-copy|board_copy|signup copy|start talking/i`: 63/63 pass (incl. the poller hook
    tests and "a home-board copy waits for the signup copy").
- [x] Mutants on the built asset (literal replace, exactly one match each, restored and `cmp`-checked), filter
  `/home_copy_follow|communicator welcome|copy-progress-drawer quiet/i` (35 tests):
  - m1 `status_url ? speak_on_library_board(` -> `false ? ...` (the old path, i.e. RED): 5 fail (speaks at once, no
    second copy, quiet status, drawer left alone, home save fails). The 3 others guard unchanged paths and pass.
  - m2 adopt on any progress event, not only `finished_at`: 3 fail.
  - m3 adopt on a progress_tracker give-up instead of re-tracking: 2 fail.
  - m4 sentence bar ignored by `quiet_now`: 1 fail. m5 dwell allowed in place: 2 fail.
  - m6 quiet copy shown in Speak Mode: 1 fail. m7 offline check disabled: 1 fail.
- [x] Lint: `npm run -s lint:js:ci` new=0; `ember-template-lint` on `copy-progress-drawer.hbs` clean.
- [x] Learning added: learnings-archive/2026-12.md "2026-12-13: A background job's first saved record is not its
  result".
- i18n: one new key `own_board_copy_ready` added to `public/locales/en.json` only (as recent PRs do, e.g. #1541);
  the other locales get it from `ruby i18n_generator.rb --generate` then `--merge` (memory note
  project_home_tour_i18n_pending; docs/TRANSLATIONS.md does not describe the developer steps). Not run here: it
  rewrites all 13 locale files.

## Decisions to confirm with Traci

- The quiet status is the copy drawer marked `quiet`, which the drawer does NOT show in Speak Mode (her 2026-11-16
  rule: nothing interrupts Speak Mode, and the drawer is fixed over the bottom-right board buttons). It shows when the
  person leaves Speak Mode (home page, boards). If she wants a status inside Speak Mode, it needs a new spot that
  covers no button.
- The note "Your own copy of this board is ready." shows at the in-place switch, or at landing when not in Speak
  Mode. Dwell/scanning users, and anyone on a folder when it lands, get no note (Home and their home board simply
  open the copy, which looks the same).

## Left / follow-ups (not in this change)

- If the app is closed before the copy lands, the library board stays the home board (as the trial bar's "Use this
  board" documents); nothing resumes the follow on the next sign-in. Candidate: on load, a home board that is the
  library starter while the account owns a confirmed copy of it. (Partly superseded: round 2 M2 added the resume on app load and round 3 limits
  it to a home board this device marked temporary. Still open: after a sign-out before the copy lands (sign-out
  flushes the stash, mark included) or on another device, nothing resumes and the library board stays the home board.)
- The trial bar's own background copy and the board picker still use the 60 s wait and can start a second copy
  under a backlog (same root cause, different flows; the picker blocks while it waits). Not changed (Rule 16 scope:
  the task was Start talking now); the shared helpers make the trial bar change small.
- Editing the library home board before the switch goes through the existing make-a-copy prompt, which makes a
  user-initiated second copy.
- Setting the library board as home queues `update_home_board_inflections` for it and its downstream boards (Q2):
  extra queue entries under P8. ASSUMED cheap; measure on staging.
- Unify `utils/quiet_moment.js` with stage E's `board_freshness.js` `is_quiet` / `in_place_allowed` after #1558.
- When the sign-up job already finished before the tap but the user record still lists it, the person briefly gets
  the library board and then the switch (first poll); harmless, could be avoided by one poll before deciding.

## Round 2 (2026-12-13): fixes for the adversarial review of 3d67b320d

Each finding was re-checked at source before any change.

- **M1, a job that never finishes.** CONFIRMED: the follow ended only on `finished_at` (`home_copy_follow.js` 119-140
  at 3d67b320d), progress_tracker polls every 2.5 s (`progress_tracker.js` `success_wait`), and a dead worker's
  Progress row keeps `finished_at` nil (`progress.rb` sets it only in `finished!`/`error!`, 64/81). Also CONFIRMED:
  the server itself reports a started job with no update for 2 hours as `status: 'errored'` WITHOUT `finished_at`
  (`lib/json_api/progress.rb` 13-15), which the follow treated as a client give-up and re-tracked for ever; and a job
  that never STARTED has no timestamp at all. The quiet status holds `copy_progress.status`, which hides every sync
  card (`sync-progress-drawer.js` 60). Fix: after `FAST_POLL_FOR_MS` (2 min) of a running job the follow stops the
  2.5 s poll and asks once every `SLOW_POLL_MS` (20 s); at `FOLLOW_CAP_MS` (60 min, client clock from the follow's
  start) it calls `onCapped` (start_talking releases the drawer) and falls back once to `copy_or_reuse_as_home`.
  Why 60 min: the sign-up jobs took 534-635 s each on staging under the P8 backlog, and the person waited 25+ minutes;
  60 is over twice the longest wait seen, well under the server's own 2-hour dead-job flag and the 6-hour
  `SignupCopies` TTL. Known consequence: at the cap, `copy_or_reuse_as_home` reuses whatever root the job saved (as the
  welcome card did after its 60 s wait before this branch), so a merely slow job can still have its root adopted
  before its relink (Q1); a dead job's root is all there will be. The server's dead-job answer (it carries the
  progress `id`, which progress_tracker's own give-ups never do) is treated as an errored end (L2).
- **M2, closing the app before the copy lands.** CONFIRMED: the only caller of the follow was
  `start_talking.js:97` (spot.start_follow). Load hook: the existing pattern for per-user startup work is an
  observer on `sessionUser` in `services/app-state.js` (`set_auto_synced`, `sync_fitzgerald_scope`,
  `sync_layout_scope`), which fires when `find_user` sets the session user. Added `resume_home_copy_on_load` there
  (once per user id, placed after the last baselined lint row), which calls `start_talking.js#resume_home_copy`:
  no-op unless the signed-in person's own home board is exactly `STARTER_BOARD_KEY`, online, not acting as another
  user, and nothing in this session already follows it. Pending sign-up copy -> follow it; none pending -> strict
  `findExistingUserCopy`; found -> the follow with no status_url (adopt at once: same marker, quiet status, switch,
  note); not found or lookup failed -> nothing (no copy is ever made at load). ASSUMED (not verified on a device):
  the first `sessionUser` can be the locally stored record, and the resume reads `pending_signup_copies` from it; a
  stored record made while the job ran still lists it, so the stale case is a follow whose first poll ends it.
- **M3, Preferences puts the library board back.** CONFIRMED: `controllers/user/preferences.js` `setup` snapshots
  the preferences (189-191) and `savePreferences` writes every object-valued key from the snapshot (the final
  `else`, 1252-1253 at 3d67b320d); the route autosaves on leave when pending differs from original
  (`routes/user/preferences.js` 29-33). Fix: that `else` skips `home_board` when pending and original name the same
  board (`same_board_ref`: id and key, not object identity). Clear Home Board (`{id: 'none'}`) and any other change
  are still written; every other key unchanged. Written on one line, helper at the file end, so no baselined lint row
  moves.
- **L1, one failed lookup makes a second copy.** CONFIRMED: `findExistingUserCopy` resolves null on any error
  (`board-copy.js` 78-81) and null copies (183). Fix: `findExistingUserCopy(board, user, {strict})` rejects on any
  failure that is not "not found" (`utils/not_found.js#is_not_found`, moved unchanged from
  `assign-vocal-flair-home.js` so both share it); `copy_or_reuse_as_home(..., {strict_lookup})` then rejects with
  `{lookup_failed}` instead of copying. Only the follow passes these; every other caller is unchanged. The follow asks
  again up to `LOOKUP_RETRIES` (5) times, `LOOKUP_RETRY_MS` (15 s) apart; after that it ends `failed`, and
  start_talking shows no "couldn't be made" for a `lookup_failed` end or when offline at that moment (the next app
  load resumes, M2).
- **L2, an errored job's half copy adopted as ready.** CONFIRMED: `Progress#error!` sets `finished_at` and
  `state: 'errored'` (`progress.rb` 81-82); the job's first step saves the root (Q1). Fix: an errored end (or the
  server's dead-job answer) calls `copy_or_reuse_as_home` with `fresh: true`, which copies without reusing (the path
  it takes when there is no copy), so the person gets a complete copy and the "ready" note is true. Chosen over "keep
  the library board and report" because the M2 resume would otherwise adopt the half copy on the next load.
  **Test expectation changed (Rule #0.14):** `tests/unit/utils/home-copy-follow-test.js` "a give-up by the progress
  poll is not the job ending" pinned an errored end -> reuse-or-copy -> 'swapped'. That test was written on THIS
  branch (66cfc972a), not on origin/develop, and its specification changed here: the outcome is still 'swapped', the
  message now says a fresh copy is made, and a new assertion requires `fresh: true`. Approved by the round-2 brief.
  Residual: errored, then the app closed before the fresh copy -> the next load's resume adopts the half copy.
- **L3, one look at the job first.** `peek_signup_job` (one progress answer, or null after `PEEK_MS` 3 s, every
  timer and poll stopped, stopped by the harness hook too): a job that already ended well -> today's
  `copy_or_reuse_as_home` path directly (no library save, so no extra inflection jobs); running, errored, or no answer
  -> the library board as before.
- Shared-device marker race: done (trivial). The follow records `signed_in_user_id()` at its start and counts as
  cancelled once someone else (or nobody) is signed in, as `copy_or_reuse_as_home` already did for its copy.

Left as follow-ups (not fixed, per the brief): the automatic switch logs action 'home' and ignores a home lock, and
the inflections overlay does not count as busy; per-sign-up inflection job load beyond L3; test gaps: `page_busy`, a
drawer render test of the released slot, the real `copy_or_reuse_as_home` inside the follow tests, and a test of the
app-state hook itself (resume_home_copy is tested directly; the one-per-user observer is not). (Superseded: round 3 added
`tests/unit/services/app-state-resume-home-copy-test.js`, which tests the observer per person.)

### Round 2 results

- Order: the fix code and the tests were written in the same session (tests not committed first this round); "red"
  is shown by the mutants below on the one built asset (feedback_ember_build_once_at_end), not by a pre-fix build.
- Lint: `npm run -s lint:js:ci` new=0 (two `qunit/require-expect` and one `no-assert-logical-expression` finding in
  the new tests were fixed by restructuring the tests before the final gate; the built tests match the committed
  files). No `.hbs` changed this round, so no template lint run.
- One test build, targeted timing-strict runs (`[timing-strict] on`):
  - `/home_copy_follow|communicator welcome|copy-progress|copy progress|sync-progress-drawer|sync progress|trial-bar|
    trial bar|trial drawer|trial return|trial through|preferences|board-copy|signup copy|home-board copy|home copy|
    guided-tour|guided tour|poller/i`: 232/232 pass. By name: home_copy_follow 20 (11 + 9 new), communicator welcome 29
    (22 + 7 new), board-copy strict 5 (new file), preferences home board 2 (new file), preferences modules 28,
    copy-progress-drawer quiet 2, sync-progress-drawer 14, trial-bar 25, guided-tour 38, pollers 4, signup copy 6.
  - Callers of the shared code touched (board-copy, the moved `is_not_found`, the app-state service):
    `/starter|assign|home-board|home board|copy cancel|cancel|symbol.library|set-home|set-as-home|org home|app-state|
    app_state|recommended|vocal flair/i`: 613 tests, 612 pass, 1 skip, 0 fail.
- Mutants on the built asset (literal replace, exactly one match each, restored and `cmp`-checked), filter
  `/home_copy_follow|communicator welcome|board-copy strict|preferences home board/i` (56 tests):
  - Set A (5 mutants, distinct tests): cap check on a poll answer off (M1) -> "never finishes" fails; resume's
    library-key check off (M2) -> the M2 "nothing" test fails; home_board compare off (M3) -> "not changed ... not
    written back" fails; lookup retry off (L1) -> both lookup-retry tests fail; `fresh` always false (L2) -> the errored
    end and the server-dead tests fail. 7 fail, all attributed.
  - Set B (6 mutants): onCapped not releasing the drawer (M1) -> the M1 welcome test fails; slow-poll back-off off (M1)
    -> "never finishes" fails; resume follows a pending job off (M2) -> the M2 "still running" test fails; strict
    lookup off in findExistingUserCopy (L1) -> 2 board-copy strict tests fail; failure silence off (L1) -> the L1
    welcome test fails; the peek's done check off (L3) -> the L3 "already finished" test fails. 7 fail, all
    attributed.
- Self-inflicted error (Rule #0.13 count: 1): the build was started before the third lint pass had finished; the
  finding was in a new test's assertion form, fixed during the build, and the built `tests.js` was checked to contain
  the fixed form.

## Round 3 (2026-12-13): fixes for the adversarial review of e04f31433

Each finding was re-checked at source before any change.

- **F1 [High], a deliberate library-starter home was swapped to the copy on the next load.** CONFIRMED:
  `resume_home_copy` (`start_talking.js` 173-195 at e04f31433) acted on any home board whose key is
  `STARTER_BOARD_KEY`; Set Home Board's "Use the Existing Board" (`components/set-as-home.hbs:59` ->
  `set-as-home.js` `set_as_home`, 192-216) stores the same `{id, key}` plus `level` and `locale` on purpose; every
  account owns a sign-up copy, so the adopt branch found it and saved the copy as home (level lost).
  Fix: a durable mark that a home board is temporary, `utils/home_copy_follow.js` `mark_temporary_home` /
  `is_temporary_home` / `clear_temporary_home` / `forget_temporary_home`. Written by the two temporary saves: "Start
  talking now" on the library board (`speak_on_library_board`) and the trial bar's "Use this board" for yourself
  (`components/trial-bar.js`, which shares `adopt_landed_copy`). The resume requires it (before both the follow and the
  adopt branches). Cleared: on adopt (`adopt_landed_copy`, only a mark for that board, so a newer temporary choice keeps
  its own); on a deliberate own home choice in Set Home Board (`_home_saved` for `target.own`, both "Use the Existing
  Board" and the copy button), which also clears `home_copy_pending` so a running follow is superseded; when the
  resume finds this person's home board is another board (lazy clear; a mark naming someone else is left); and at
  sign-out, where `services/session.js` 872 (`invalidate`) runs `stashes.flush()` (or `flush(null, 'auth_')`), which
  removes every stash key except `usage_log` and `auth_*` (`utils/_stashes.js` 179-205). Sign-out has no new code and
  no new test: it is the existing flush, CONFIRMED by reading.
  **Where the mark lives, and why:** the device stash (`stashes.persist('temporary_home', {user_id, id, key})`),
  keyed by the backend user id (`backend_user_id`, so the 'self' record and the real-id record match). It survives a
  reload: `stashes.setup` reads every `lingolinqStash-` key back from localStorage (`_stashes.js` 90-99). A server
  field was not used: it needs a backend change (a user setting, its serializer, the preferences whitelist) for a
  marker that only this device's follow ever acts on. Consequence (device-local, accepted): another device does not
  resume. Its home board stays the library board until the first device adopts the copy and saves it; after that the
  server home is the copy everywhere.
  Not covered (residual, listed below): "Use the Existing Board" for the library starter made on ANOTHER device while
  this device still holds its mark (the server home looks the same, so this device's next load still adopts); and
  `controllers/set-as-home.js` (the pre-conversion controller of the converted `set-as-home` modal,
  `components/modal-container.js` convertedModals) does not clear the mark. `controllers/application.js` `setAsHome`
  saves directly only when the board's owner is the user (`needs_confirmation`, 1012, and 1033), so it never writes the
  library starter for a normal account; it opens the same `set-as-home` dialog otherwise.
- **F2 [Medium], once per record, not per person.** CONFIRMED: the guard keyed on `user.get('id')` (`app-state.js`
  5523-5530 at e04f31433); `find_user` sets `sessionUser` to the 'self' record (`findRecord('user', 'self')`, 466-477)
  and on a session id mismatch to the real-id record (500-542); `refresh_session_user` (2288-2305) sets the 'self'
  record again. The serializer gives the 'self' record `_actual_id` (`serializers/application.js` 52-56), so
  `backend_user_id` names the person on both. Fix: the guard keys on `backend_user_id(user)` (skips an unknown or
  'self'-only id), and the follow reads and saves `person()`: `appState.currentUser` when it is a different record of
  the same person (`same_person`), else `opts.user` (`home_moved`, the `copyAsHome` save, `discardCopy`,
  `adopt_landed_copy`). `set_current_user` (2737-2770) re-points currentUser at each new sessionUser outside a
  speak-as session, so currentUser is the newest record. Claim limited to what is tested: the observer fires one resume
  for 'self', real id, 'self'; the follow saves on, and reads the moved home from, the live record.
- **F6 [Low], valet sessions.** CONFIRMED: `app/models/user.rb` 56-57 gives a valet session on its own user
  `view_existence, view_detailed, view_word_map, model` and no `edit`; `users#show` sends `permissions` for the API user
  (`users_controller.rb` 25). Fix: the resume returns 'none' when the record carries `permissions` without `edit`. A
  record with no `permissions` at all is not skipped (every server answer carries them; an unknown is not treated as a
  valet).
- **F7 [Low], speak-as.** CONFIRMED: `adopt_landed_copy` persisted `root_board_state` and `swap` jumped with no check of
  who Speak Mode speaks as (`home_copy_follow.js` 74-78, 125-128 at e04f31433). Fix: `speaking_as_other(appState,
  user)` (Speak Mode on with a `speakModeUser` whose backend id differs; unknown ids never count as other): then
  `adopt_landed_copy` leaves `root_board_state` alone (the marker and the mark are still cleared: the copy IS this
  person's home board) and `swap` ends 'landed' without a jump. The trial bar passes its `me`.
- **F3, F4, F5: not fixed (follow-ups).** F3 (the resume adopting an errored job's half copy when the fresh copy does not
  land) could ride on the mark (record 'errored'), but a fresh copy at load after a session that already started one
  can make a second copy, so it is not small: left. F4 (the cap fallback reusing a pre-relink root; jobs that never
  start; the cap clock restarting per load) and F5 (L2 duplicating a complete tree after a late errored end): left,
  in the reviewer's wording, below.

**Test specification changes (Rule #0.14), all in tests this branch created (not on origin/develop):**
`tests/unit/utils/tours/home-welcome-buttons-test.js` `resumeDeps` now gives the resume a device stash holding the
temporary mark for the person (`mark: false` leaves it out). So "M2 resume: the copy job is still running: followed"
and "M2 resume: the job is done and they own its copy: adopted" now pass only WITH the mark: their old form (resume on
any library-starter home) encoded F1's bug. Their assertions are unchanged. No other existing test changed.

New tests: home_copy_follow 4 (F1 adopt clears / keeps a newer mark; the mark's person and board rules and
`forget_temporary_home`; F2 live record saved and read; F7 speak-as and its control), communicator welcome 5 (F1 no
mark -> nothing in both branches, another person's mark; with the mark both branches resume; lazy clear, and a foreign
mark kept; Start talking now writes the mark, a ready copy writes none; F6 valet skipped, edit resumes), set-as-home
forgets a temporary home board 2 (new file: own choice clears mark and session marker; a supervisee's keeps them),
app-state resume_home_copy_on_load 1 (new file: 'self', real id, 'self' -> one resume).

Left as follow-ups (reviewer's wording where given):
- F3: "resume adopting an errored job's half copy when the fresh copy does not land".
- F4: "cap fallback reusing a pre-relink root; jobs that never start; cap clock restarts per load".
- F5: "L2 duplicating a complete tree after a late errored end".
- The mark is device-local: a deliberate "Use the Existing Board" for the library starter on another device is not
  seen by this device's mark; `controllers/set-as-home.js` (superseded by the component) does not clear it.
- The F2 guard runs once per person on the FIRST record seen; if that is a stale stored record, its home and
  `pending_signup_copies` decide (ASSUMED rare; not verified on a device), and a stale "home is another board" clears
  the mark (the home board then simply stays the library board, as before round 2).

### Round 3 results

- Order: the fix code and the tests were written in the same session; "red" is shown by the mutants on the one built
  asset (feedback_ember_build_once_at_end), not by a pre-fix build.
- Lint: `npm run -s lint:js:ci` new=0 under Node 22 (one `qunit/require-expect` and one
  `no-assert-logical-expression` in the new tests were fixed before the build). No `.hbs` changed.
- One test build (Node 22), targeted timing-strict runs (`[timing-strict] on`):
  - the round-2 set 1 filter (`/home_copy_follow|communicator welcome|copy-progress|...|poller/i`): 241/241 pass
    (round 2: 232; +9 new). By name: home_copy_follow 24 (20 + 4 new), communicator welcome 34 (29 + 5 new),
    board-copy strict 5, preferences home board 2, copy-progress-drawer quiet 2, trial-bar 25.
  - the round-2 callers filter (`/starter|assign|home-board|...|vocal flair/i`): 618 tests, 617 pass, 1 skip, 0 fail
    (round 2: 613; +3 new). New by name: set-as-home forgets a temporary home board 2, app-state
    resume_home_copy_on_load 1.
- Mutant set A on the built asset (literal replace, exactly one match each, restored and `cmp`-checked), filter
  `/home_copy_follow|communicator welcome|set-as-home forgets|resume_home_copy_on_load/i` (61 tests): 4 fail.
  - F1 resume mark gate off -> "F1 resume: ... left alone, in both branches" fails.
  - F1 adopt's `clear_temporary_home` off -> "F1: adopting the copy clears the temporary mark" fails.
  - F6 valet skip off -> "F6 resume: ... (a valet login) is skipped" fails.
  - F7 `adopt_landed_copy` speak-as guard off -> "F7: in a speak-as session ..." fails.
  - **F2 observer keyed on `user.get('id')` again -> NO test failed.** The app-state test sets `sessionUser` three
    times in a row with no wait between them; the observer most likely runs once for the last record (async
    observers), so the test passes either way. ASSUMED cause, not verified. The F2 guard change itself is in the code,
    but this test does not prove it.
- **Stopped here under Rule #0.13** (self-inflicted errors: round 2's build-before-lint, and this non-discriminating
  test). Not done:
  1. Fix `tests/unit/services/app-state-resume-home-copy-test.js`: wait (a `setTimeout(0)` / `settled()`) after EACH
     `appState.set('sessionUser', ...)`, then rebuild once and re-run the F2 observer mutant.
  2. Mutant set B was never run (script `mutate3.py` set B in the session scratchpad, not in the repo): F1 set-as-home
     `forget_temporary_home` off, F2 follow `person()` always `opts.user`, F7 `swap` speak-as guard off, F1 Start
     talking now's `mark_temporary_home` off. The tests aimed at each pass on the built asset (run 1 and run 2 above),
     but none of them is shown to fail without its fix.

### Round 3 follow-up: the two items left open

- Cause of the F2 mutant surviving, now verified: record ids are only `'self'` or the real id, and the observer's
  `person === 'self'` skip drops the `'self'` records under the mutant too, so a self / real-id / self sequence gives one
  resume either way (not the async-observer guess above; waiting after each set alone did not change the result).
  The observable difference is a session user held only by the `'self'` record: keyed by the person it resumes, keyed
  by record id it never does. New test "only the 'self' record loaded: it still resumes, by the person's real id";
  the first test now also waits (`settled()`) after each set.
- One more test build (Node 22):
  - set 1 filter 241/241 pass; callers filter 618 tests, 617 pass, 1 skip, 0 fail (first build of this follow-up);
  - mutant filter 62/62 pass on the final build.
- Mutants, built asset, literal replace, restored and `cmp`-checked:
  - F2 observer keyed on record id: the new test fails (1 of 62).
  - Set B, 4 failures, one per target: set-as-home `forget_temporary_home` off; follow `person()` always `opts.user`;
    `swap` speak-as guard off; Start talking now's `mark_temporary_home` off.
- Lint: eslint on the changed test file clean.

### Round 3 adversarial review

- Verdict: ship (no Critical or High). The reviewer reran the mutants on the final build and confirmed each claimed one.
- Low 1, fixed: neither trial-bar change had a test. Added "the tried board is marked as a temporary home until the
  copy lands" and "speaking as someone else, the landed copy leaves the Speak Mode home alone"
  (`tests/unit/components/trial-bar-test.js`). Build, `/trial/i` filter: 63 tests, 61 pass, 2 skip (both skips
  existed before), 0 fail. Mutants: trial bar's `mark_temporary_home` call off fails the first; `adopt_landed_copy`
  without `me` fails the second.
- Low 2, follow-up: another device, most likely a supervisor's, picks "Use the Existing Board" on the library starter
  itself (for example a different level) after this device marked it temporary and before this device reopens; the
  next load adopts the sign-up copy and the chosen level is lost. Same person's own board, no account mixing.
  Possible fix: keep `level` and `locale` in the mark and treat a differing home board as deliberate, or reload the
  user just before the adopt save.

### PR #1563 senior-dev review (`/review-pr`, a6ff4ac88): approve with comments

- Medium (Preferences drops a level/locale change to an unchanged home board): not reproducible; the page has no
  control that edits `home_board.level` or `.locale` (`templates/user/preferences.hbs` 99-119), and Clear sets
  `{id: 'none'}`. No change.
- Low, fixed: the app-state resume test now restores its `findRecord` stub after each test (plain QUnit modules only
  restore in jasmine's root `beforeEach`, `tests/helpers/ember_helper.js` 596-599, which runs only for describe/it tests;
  the leak check watches the `LingoLinq.store` reference but not functions on it).
- Low, fixed: the two out-of-date passages above are marked superseded.
- Low, not a defect: `copy-progress` `dismiss(token)` ignores a token it does not own (131-132).
- Low, accepted follow-up: sync cards stay hidden while the follow holds the quiet copy status.
- Adversarial check of these verdicts (2026-12-14): none refuted; ship. One Low: the first "superseded" note above
  overstated (a sign-out flushes the mark); reworded to keep the residual. Also listed in the PR's "Not covered".
