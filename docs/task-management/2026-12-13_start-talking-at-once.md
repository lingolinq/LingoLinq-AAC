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

- `utils/quiet_moment.js`: `can_switch_in_place(appState)` (no dwell, no scanning) and `quiet_now(appState, opts)`.
- `utils/home_copy_follow.js`: `follow_signup_copy` (track until `finished_at`, track again after a give-up, stoppable,
  every timer handle kept), `home_copy_superseded` / `adopt_landed_copy` (the trial bar's marker logic, now shared:
  `components/trial-bar.js` calls them), and `stop_all_follows` for the test harness.
- `start_talking_now`: online + pending sign-up copy + no home board -> save the library board as home, mark
  `home_copy_pending`, home-board sync, Speak Mode on it at once, quiet status in the copy-progress drawer (no
  percentage; hidden while in Speak Mode), follow the job, adopt, swap at a quiet moment with the note "Your own copy
  of this board is ready." Every other case: today's path unchanged.
- No feature flag: Traci treats this as a fix restoring intended behaviour (the welcome promises "Start talking now").

## Progress

- [x] Q1-Q3 answered (above).
- [ ] Red tests
- [ ] Code
- [ ] Build + targeted runs + mutants + lint
- [ ] Learning added
