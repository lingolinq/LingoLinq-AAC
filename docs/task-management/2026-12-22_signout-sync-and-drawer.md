# Sign-out stops the running sync; the sync drawer counts the batch download (2026-12-22)

Branch `traci/fix/signout-sync-and-drawer` from develop 0c16ed9b1. One PR for both (Traci, 2026-12-22: "combine
them into one pr, we need to have fewer pr's"). Both came out of PR #1604 (P18 sync batching): the sign-out one was
found while reviewing it (older than #1604), the drawer one by its final adversarial review.

An adversarial review of both findings (2026-12-22, read-only, origin/develop 12c4d4e81) confirmed them. I re-checked
its main claims at the lines below.

## Fix 1: no-reload sign-out leaves the previous person's sync running

### Fact sheet

(a) Where is it read?
- The no-reload sign-out (`auth_spa_transition` on) runs `appState.clear_user_state()`, then `store.unloadAll()`, then
  `persistence.clear_user_state()` (`services/session.js:919-928`). CONFIRMED.
- The persistence SERVICE has no `clear_user_state`; the `typeof` guard skips the call. Only the older utils copy
  defines one (`utils/persistence.js:1971-2009`: sets `canceled`, nulls `sync_progress` and `sync_status`, and also the
  sync clock and stamps, the action, URL and eventual-store queues, `known_missing` and the operation logs; corrected
  2026-12-22, the first version cited only :1971-1978). This PR restores only the stop. CONFIRMED
  (grep of `services/persistence.js` finds only a comment at :5093). Same lesson already in
  `learnings-archive/2026-11.md` ("The persistence service has no clear_user_state").
- `appState.clear_user_state` drops queued follow-up syncs, dismisses the drawer, clears `sync_log`, `url_cache`,
  `copy_image_urls`, `board_verdicts` (`services/app-state.js`, the `device_copy_server_silent_at` line). It does not
  touch the running sync. CONFIRMED.

(b) What shapes can the running sync be in at sign-out, and what does each do now?
- Walk running: every step checks `!sync_progress || sync_progress.canceled || sync_id mismatch` and then resolves
  (`check_first` :2063, `queue_sync_action` :2804, `board_lookup` :2733 rejects 'canceled', walk :3050 and
  `nextBoard` :3078, batch `batch_stopped` :2957). With nothing set, it walks on. CONFIRMED.
- Parked board retries wait on a timer unless woken (`wake_parked`, `utils/board_retry.js`); `cancel_sync` at :1990
  wakes them. CONFIRMED.
- Queued picture/sound downloads are dropped when `!sync_progress || sync_progress.canceled`
  (`utils/url_store_queue.js:11`). CONFIRMED.
- The sync's end: both the success branch (:2376) and the failure branch (:2433) write the log, `sync_status`, stamps
  and `last_sync_*` only when `sync_progress.root_user == user_id`. So a sync whose `sync_progress` is null at its end
  writes nothing and settles. CONFIRMED.
- Today, with nothing stopped: the old sync keeps requesting boards (no token, then the next person's token, chosen
  per request), writes them into the open database, and at its end pushes "Finished syncing <previous person>" into
  `sync_log` (:2431), which Sync Details lists without a per-person filter (`components/sync-details.js:210`). Its
  `sync_status` writes are gated on the signed-in person (`sync_status_is_for_signed_in_user`), so once someone else
  signs in `sync_status` stays 'syncing', and automatic syncs refuse to start while it is (`:3961`, `:4053`, `:4842`):
  the next person's device would not auto-sync for the rest of that page session. CONFIRMED (code read; not run).
- Who gets the flag: off in code (`lib/feature_flags.rb`, not in ENABLED); canary users get every available feature
  by default (`lib/system_feature_settings.rb:29`), and the default/beta/org settings can turn it on. CONFIRMED.

(c) Cross-file claims to correct with the fix (each says sign-out already clears `sync_progress`):
`docs/AUTH_SPA_TRANSITION_PLAN.md` R12, `docs/task-management/2026-11-15_persist-sync-log.md:45`, the comment at
`services/persistence.js:5036`. CONFIRMED (read).

### Proposal

- **A (chosen):** a service method `stop_sync_for_sign_out` in the last `persistence.reopen` (after every ESLint
  baseline row), called from `appState.clear_user_state` next to the existing persistence clears, before the drawer is
  dismissed. It sets `sync_progress.canceled`, wakes parked retries (`wake_parked`), then nulls `sync_progress` and
  `sync_status` and clears `follow_up_sync_pending`. It runs before `store.unloadAll()`, so the walk stops before its
  records are unloaded.
- **B (rejected):** define `clear_user_state` on the service so the dead call at `session.js:926` comes alive. It runs
  after `store.unloadAll()` (the walk could touch unloaded records first), and the 2026-11 lesson says per-user
  persistence clears live in app-state, tested through `appState.clear_user_state`.
- **Not the public `cancel_sync`:** it pauses automatic sync (`pause_automatic_sync`, :5139), which the next person
  would inherit, and `end_canceled_sync` (:5113-5129) would push a "Sync canceled" entry with the previous person's
  name into the log.
- **Left out (own cause, recorded as a follow-up in the PR):** the device database is chosen once per page load
  (R11), so after a no-reload sign-in the next person still uses the previous person's database. Bigger change; flag
  off.
- Risks (see the review below, which found the rebuild step): a step that does not check `sync_progress` before writing (look for one); the eventual-write drain
  (`track_eventual_write`) finishing a write already started (lands in the previous person's own database, which is
  still the open one); a supervisor's supervisee syncs (same `sync_progress`).
- Unresolved: whether anything reads `sync_progress` being null as "start a new sync now" in a way that races the
  next person's sign-in (to check in review).

### Tests (red first)

- Real service, through `appState.clear_user_state` (not stubbed): a running sync held on a request; sign-out
  cleanup; release; the sync promise settles; `sync_log` stays empty, `sync_status` null, automatic sync not paused,
  no further board request. Mutants: the call left out; cancel without nulling `sync_progress`; public `cancel_sync`
  used instead; no `wake_parked` (a parked retry keeps the sync open).

## Fix 2: the drawer says "initializing..." during the batch download

### Fact sheet

- `sync_progress_line` returns "initializing..." while `progress.visited` is not a number
  (`utils/sync_progress.js:12-13`); `visited` is first set when the walk starts (`services/persistence.js:1983`).
  Read by the drawer (`components/sync-progress-drawer.js:68-70`) and Sync Details (`components/sync-details.js:39-41`),
  both computed on `sync_progress.{visited,errored,total}`. CONFIRMED.
- The batch writes `pre_total` and `pre_visited` (:2948-2949, :2966); nothing reads them. `pre_visited` is the count
  of boards ASKED in answered chunks (`need_fresh_ids.length - ids_left.length`), not the count received. CONFIRMED.
- Size of the gap since #1604 (review, from the code): the chunks before the last, about 2.4 s each on dev; up to
  +90 s on a link where every chunk nearly times out. Before #1604 "initializing..." also covered chunk 1.

### Proposal

- When `visited` is not a number and `pre_visited` is, show "Downloading boards: %{n} so far." (one form for 1).
  No total (Traci, 2026-11-16: no percentages; the total also changes). Not "Saved": the batch's saves are not
  awaited.
- Count boards RECEIVED, on the same line of `services/persistence.js` (:2966): add `list.length` instead of the asked
  count, so a short answer does not overcount. `pre_visited` has no other reader.
- Add `pre_visited` to both computeds' keys.
- New i18n keys go to Omer's translation issue (#1525).
- Tests: `{pre_total: 60, pre_visited: 25}` gives the downloading line; `{visited: 3, pre_visited: 25}` gives the saved
  line; `{}` still "initializing...". Mutants: reader keyed on `pre_total`; `pre_visited` winning over `visited`.

## Proposal review (2026-12-22, adversarial, branch 0f459c6ba)

Verdict: proceed with changes. Each finding checked at the cited lines:

- High, taken: clearing `sync_progress` does not stop a sync whose user reload is still out. The step after it
  rebuilds `sync_progress` whenever `root_user` is empty (`services/persistence.js:2196-2201`, copying an undefined
  `sync_id`), `sync_boards` then uses `sync_id || true` (:2865), which turns the id checks off, and the end branch
  checks only `root_user` (:2376). So the walk runs and the end logs "Finished syncing <previous person>". CONFIRMED.
  Change: remember the stopped sync's id (`sync_signed_out`) and check it at the rebuild (:2196), the step runner
  (:2238, which runs a step when `sync_progress` is null), and both ends (:2376, :2438).
- Medium, taken: the same person signing back in starts a new sync beside the old one (`running_root_sync` is null
  once `sync_progress` is), and the old sync's end matched the new progress by `root_user`. The id check covers it.
  Also stop the write drain, as `cancel_sync` does (:5142).
- Medium, taken (claim corrected): "the walk stops before its records are unloaded" was false; work already running
  finishes after `unloadAll` (requests in flight, queued sync actions, tag pictures queued with no sync id). The stop
  bounds that tail; it does not cut it off.
- Medium, taken: the test plan missed mutants (no `wake_parked`: retry waits are 1 ms under `sync_testing`, so the
  test asserts the sync ends BEFORE the held chunk answers; `_canceled_sync_id` set: the stored last status is
  asserted empty). The rebuild and same-person cases get their own test.
- Medium, taken: the progress line has four readers (drawer, Sync Details, Basic's home card
  `components/dashboard/authenticated-view.js:1963`, classic rail `components/dashboard/classic-rail.js:37`); all four
  computeds get `pre_visited`, each tested.
- Low, taken: supervisee batches reset the shared count (now initialized only when not a number and added to);
  "0 so far" during chunk 1 (stays "initializing..." at 0); a non-array answer (`Array.isArray`).
- Low, taken: fact-sheet corrections. The next person's automatic sync is not blocked by the leftover 'syncing'
  status (a different person is refused by `local_db_is_current_user` :4845 anyway; the same person's old sync set
  the status at its end). Clearing `follow_up_sync_pending` is already done by `drop_follow_up_syncs`.
- Answers: no observer starts a sync when `sync_status` is nulled; the order against the drawer dismiss and the log
  clear does not matter; `_canceled_sync_id` and `root_sync_canceled` must not be set (the wrapper would store the
  previous person's last status).

## What changed

- `services/persistence.js`: `stop_sync_for_sign_out` and `sync_signed_out` in the last reopen; the stopped sync ends
  at the step after its user reload, and the step runner and both ends check it (see the correction below); the batch count (`pre_visited`) counts boards received and is shared across a sync's batches.
- `services/app-state.js` `clear_user_state` calls it, next to the other persistence clears.
- `utils/sync_progress.js`: "Downloading boards: %{n} so far." while the batch has received boards and the walk has
  not counted; four computeds watch `pre_visited`. Two new keys in `public/locales/en.json` (translations: #1525).
- Docs corrected: `docs/AUTH_SPA_TRANSITION_PLAN.md` R12, `docs/task-management/2026-11-15_persist-sync-log.md:45`,
  the comment at `services/persistence.js:5036`.

## Correction found while testing

The reworked reload test (the old sync's reload answers while the next sync downloads) hung on the first fix. The
rebuild guard skipped only the rebuild; the same step (`services/persistence.js` the `prime_image_cache.then` step
after the user reload) then called `sync_boards`, which reads the CURRENT `sync_progress.sync_id` (:2865), so the old
sync downloaded under the next sync's id and never ended. Found by logging the waits: the next sync asked a second
chunk before its first was answered. The step now ends a stopped sync at its start (reject 'canceled'; the failure end
is guarded, so nothing is recorded), and the rebuild line is back as it was. Lesson: guard the step, not the one write
inside it you were told about.

## Tests and falsification (2026-12-22)

- New: `tests/utils/persistence-sync-test.js` (#1212 describe) "stops the sync at sign-out while a chunk is
  downloading, and records nothing" (ends before the chunk answers; no log entry, status, automatic-sync pause or
  stored last status; no further chunk) and "stops a sync at sign-out while its user reloads, and leaves the next sync
  alone" (the old reload answers mid-download of the next sync: its progress kept, one log entry, its own).
  `tests/unit/services/app-state-clear-handoffs-test.js` "the running sync is stopped and its id remembered".
  `tests/unit/utils/sync-progress-line-test.js`: the downloading line, 0 still "initializing...", the walk's count
  wins, and each of the four screens updates as the count moves. `syncInChunks` gained an opt-in `hold_user`; no
  existing test changed.
- Results: sync module 214 tests, 213 pass, 1 skip, 0 fail; progress line 13/13; app-state cleanup 10/10;
  `npm run lint:js:ci` new=0.
- Breaks, each caught by its own test: the code before this branch (all new tests red); no call from app-state; no
  remembered id; no `wake_parked`; public `cancel_sync` instead; `sync_progress` not cleared; no stop at the step
  after the reload; no check at the two ends; no write-drain stop; the line reading `pre_total`; the batch count
  winning over the walk's; one screen not watching the count.
- Not caught: the step-runner check (the `spread_out` line). It covers a sign-out after the later steps were scheduled
  and before they run (1.5 s apart outside tests; 0 under `sync_testing`, so no test reaches the window). Kept,
  untested.
- A first drain test waited for the drain to start with saves held; another step waits on the held saves first, so it
  never got there in 15 s. Replaced by the direct unit test above.

## Code review (2026-12-22, adversarial, 031e5f11e): ship with conditions, all taken

- Medium: the old sync's wait for device writes (`await_sync_writes`, keyed on the CURRENT `sync_progress.root_user`)
  and its importantIds save ran unguarded; after the same person signs back in they act on the new sync. Both check
  `sync_signed_out` now. New test: the old sync's later step (its changed-records step) answers while the same
  person's next sync runs: the new sync's progress is kept and only its own result is logged. CONFIRMED by reading
  and by the test.
- Low: test 1 reset the automatic-sync pause after the sign-out, so a pause set by it could not show. Moved before.
- Low: R12 in `docs/AUTH_SPA_TRANSITION_PLAN.md` claimed more than the code does; it now names the two note sites still
  open (a board reload answer, `note_answered`; a queued device write, `note_board_written`).
- Low, not changed (wording, Traci's call): when the walk starts, the line goes from "Downloading boards: 60 so far."
  to "Saved so far: 0 boards.", because the walk counts from 0.
- Its answers: a normal sync or a Cancel is never marked signed out (each root sync has a new id; only app-state
  records one); the reject at the step after the reload records nothing; supervisees stop; the next sync starts and
  finishes.
- Breaks after this round: no check at the ends (now caught by two tests); the stop pausing automatic sync (caught).
  Not caught: the write-wait guard and the importantIds guard (each needs writes pending or the next sync at its very
  end while the old one is still out). Kept, untested.
- Sync module 215 tests, 214 pass, 1 skip, 0 fail; lint new=0.

## PR #1646 review round 1 (2026-12-22, senior-dev + adversarial, 14c8d389a): both ship, no Critical or High

- Senior dev, Medium: the reload test did not assert the automatic-sync pause or the stored status. The mechanism is
  ruled out (every write of either is in the guarded failure end, `services/persistence.js:2438`; the backoff starts
  only from 'failed'), but tests 2 and 3 now reset both before sign-out and assert neither is set while the next sync
  runs. Medium: `_signed_out_syncs` never cleared: not real, ids carry time and `Math.random()` (:2038).
- Senior dev, Low taken: the stop now runs after the queued syncs are dropped in `clear_user_state` (its comment
  promised that order). Not real: the drain (a new one per wait, :5158), a sync with no id (every root sync has one).
- Adversarial, Low taken: R12 named a false reason and missed `note_board_root`; corrected. The fact sheet understated
  the dead utils cleanup (it also clears clocks, queues, `known_missing`, logs); corrected, and turning the rest on is
  left for a decision (it changes behaviour). New test "counts the boards each chunk of the batch download brought
  back" (a chunk with 10 of 25 counts 10); red with the old count (asked minus left), green now. Accumulation across a
  supervisee's batch: untested. Follow-ups: the supervisee-failure warning after sign-out (pre-existing), the previous
  person's user record after `unloadAll` (pre-existing), the two strings to #1525.
- develop merged again (#1639): this branch's lesson moved to
  `learnings-archive/2026-12/2026-12-22_stopping-a-running-sync-from-outside.md`.
- Sync module 216 tests, 215 pass, 1 skip, 0 fail; "at sign-out" 4/4; the count test 1/1; app-state cleanup 14/14;
  lint new=0.

## Fix 3: the next person signs in on the previous person's device database (R11 and the leftovers)

Traci, 2026-12-23: "since it appears to be real work, fold them into this pr, carefully and adversarially review your
work before implementing".

### Fact sheet

(a) Where is it read?
- The device database is opened once, at page load: `utils/capabilities.js` `setup_database` names it
  `lingolinqStorage::<db_id>===db` (:2523-2524), `db_id` from the saved login's `user_name`, else the `authDBID`
  cookie, else `__` (`utils/_stashes.js` `get_db_id` :309-320). Nothing else opens it: the only caller is
  `utils/capabilities.js:236`. CONFIRMED (grep for `setup_database`, `db_name`).
- The no-reload sign-in is chosen in `components/login-form.js` `_login_spa_eligible` (:544-546): the flag, and a cached
  `self` record that is the person signing in or none at all (`utils/session_account.js` `cached_self_is` :11-16). After a
  no-reload sign-out `store.unloadAll()` empties the store (`services/session.js:923-925`), so anyone signing in next
  takes the no-reload path. It is the only no-reload sign-in: `auth_spa_transition` is read only there and in the
  sign-out (`services/session.js:814`). CONFIRMED.
- At that decision the session already carries the new person (`session.user_name`/`user_id` set in `login_success`,
  `components/login-form.js` ~:757-763) and `auth_settings` is saved (`session.confirm_authentication` runs first,
  `services/session.js:52`). CONFIRMED.
- Who owns the open database is read by `persistence.local_db_is_current_user` (`services/persistence.js:4874-4879`;
  permissive when the name or login is unknown), `utils/offline_board_list.js` `current_device_db_user` and
  `utils/board_verdicts.js` `owner_of`. CONFIRMED.

(b) Shapes at a no-reload sign-in:
1. Page loaded signed out: database `__`, owned by nobody. Anyone signing in uses it; their boards, stash and verdicts go
   into `__`, which the next page load does not open (it opens `<user_name>`). CONFIRMED from :2523 and `get_db_id`.
2. Page loaded as A, A signed out without a reload, A signs back in: A's database, A's in-memory leftovers. Correct.
3. As 2, but B signs in: A's database, plus A's in-memory leftovers (sync clock and stamps, `last_sync_stamp`, the
   not-found cache `known_missing`, which describes A's database, the queued sync steps, the operation logs). B's offline
   list and verdicts do nothing (R11); a manual Sync by B writes B's boards into A's database. CONFIRMED by reading;
   not reproduced in a browser.
- Reopening the database in place is not a small change: `dbman.setup_database` on a failed open retries, then deletes
  that database, then every `lingolinqStorage` database on the device (`utils/dbman.js:657-720`), and `stashes.db_connect`
  copies the opened database's stash over the memory stash (`utils/_stashes.js:65-86`). CONFIRMED by reading.

(c) Claims checked: the dead `utils/persistence.js` `clear_user_state` (:1971-2009) is never called (session.js calls it
on the service, which has none). CONFIRMED. Turning it on would not fix (b)3: it clears memory, not the open database.

### Candidates

- **A (recommended). Keep the reload when the device database is not the person signing in.** `_login_spa_eligible`
  also requires that the open database is named for the person signing in (`session.user_name`, the same source
  `get_db_id` uses at page load). Otherwise the full reload, which opens their database and starts from clean memory.
  Covers (b)1 and (b)3, and so R11, every leftover above and the cross-person R12 sites; (b)2 keeps the no-reload
  sign-in, and its leftovers are the same person's. Cost: the no-reload sign-in then happens only when the same person
  signs back in on a page that was loaded as them (sign-out stays no-reload). R11's own mitigation names this option.
  Unknown names (no `db_name`, no `session.user_name`): take the reload (fail closed).
- **B. Reopen the database at sign-in** (`setup_database` for the new name, then clear every per-person in-memory cache,
  then an owner check before each device write that started under the previous person). Keeps the no-reload sign-in
  for everyone. Rejected for now: the open's failure path deletes databases, in-flight writes from the old session would
  land in the new database without the owner checks, and the stash reload overwrites memory mid-session. A day or more,
  with its own review.
- **C. Turn on the dead cleanup only.** Rejected: it does not change which database is open, and clearing the
  eventual-store and URL queues mid-flight can drop the same person's pending saves.

### Risks and open questions

- Name case: `get_db_id` uses `auth_settings.user_name` as saved; compare exactly as `local_db_is_current_user` does.
  A sign-in typed in another case: is the saved `user_name` the server's canonical one? To check.
- A username renamed between page load and sign-in takes the reload (safe direction).
- Existing test `tests/unit/components/login-form-2fa-code-test.js` "with the flag on, the transition is used when the
  cached account is the one signed in, or none is cached" builds a session with no `user_name`; under A it would go
  red. Its fixture needs the database owner: a spec change, so it needs Traci's explicit OK before it is edited
  (Rule 0.14).

### Test and mutation

- Unit (`login-form sign-in transition` module): database named for the person: eligible; database `__`: reload;
  database of someone else: reload; no session name: reload. Mutation: drop the new condition, so the `__` and
  other-person cases go red.

### Proposal review (2026-12-23, adversarial, d50c707e2): proceed with A, with changes

- Medium, CONFIRMED (`services/session.js:116-119`): `confirm_authentication` stores the new person's `selfUserId` in
  the open (previous person's) database before the reload decision. The next boot as the owner can read the other
  person's `self` with no id check (`services/app-state.js:477-480`, check at :498). Pre-existing, and reachable with
  the flag off through the force-logout sign-in box. Counter: the locally found `self` must match
  `auth_settings.user_id`.
- Medium: under A the existing negative tests pass for the new reason; add negatives with A's clause satisfied.
- Medium, CONFIRMED: other no-reload person switches: Google sign-up (`controllers/register.js:639-640`) and the
  cross-tab token poll (`utils/capabilities.js:243-273`).
- Low: wrap the predicate so a throw takes the reload; use `current_device_db_user()` (fails closed,
  `utils/offline_board_list.js:17-27`); reset `modeling_session` in `login_success`.
- Missed candidate D: always reload on sign-in.
- Fact-sheet corrections: verdicts are never stored in `__` (`utils/board_verdicts.js:175`); the `selfUserId` cite is
  :116-119.

### Decision (2026-12-28): dropped from this PR, kept as a follow-up

Traci asked how likely the problem is. The no-reload sign-in (`auth_spa_transition`) is in
`AVAILABLE_FRONTEND_FEATURES` but not `ENABLED_FRONTEND_FEATURES` (`lib/feature_flags.rb:25`, :137-162), so it is off
by default. The main case needs that flag on, a shared device and two people in one tab without a reload; the
`selfUserId` case needs a shared device, an expired session and a different person in the sign-in-again box. The
server still decides access. Traci: "drop fix 3 and list it as a follow-up". No Fix 3 code was written. The follow-up
is in `docs/AUTH_SPA_TRANSITION_PLAN.md` ("Future follow-ups") and the PR description, and must land before the flag
is enabled for everyone.

## Log

- 2026-12-22: fact sheets and proposal written; proposal reviewed (above); fix and tests written; correction above;
  falsified; code review taken (above).
- 2026-12-22: develop merged in (e072da93b; only the lessons file overlapped, both entries kept); lint new=0;
  pushed and the PR opened (Traci: "yes, push it and open the PR"). Next: senior-dev and adversarial reviews.
- 2026-12-28: Fix 3 proposal review recorded; Fix 3 dropped from this PR as a follow-up (Traci).
