# P18 PR B: sync batch download, one chunk at a time (2026-12-18)

Part of P18 (web memory). Plan, plan review (R4, R5, R6, R8) and measurements are in
`2026-12-18_p18-web-memory-app-fixes.md` (PR #1597). Tracking issue for the non-code parts: #1599.

LEARNINGS consulted: grep for `batch`, `next_batch`, `track_eventual_write`, `timeout`, `attempt` in `LEARNINGS.md`
and `learnings-archive/`; the relevant entry is the #1450 review (M1) where the batch resolved on the first save
of its last chunk, fixed by `track_eventual_write` (test "does not report the result before a board saved by the
batch download is on the device").

## Fact sheet

(a) Where is it read

- CONFIRMED `services/persistence.js:2953-2991`: `next_batch` takes 25 ids, GETs `users/<id>/boards?ids=`, pushes
  each board to the store, sets `lookups[id]`, then starts a tracked save per board whose success AND failure
  handlers each call `next_batch()`. So one answered chunk of 25 calls `next_batch` 25 times: the 1st starts chunk
  2, the 2nd starts chunk 3, later calls find `ids_left` empty and call `batch_resolve`. Up to 3 more chunks run at
  once, and the batch step resolves while they are still in flight.
- CONFIRMED: the walk reads boards from `lookups` (`board_lookup`, `:2731` onward), which are set when the board is
  pushed, not when its save ends. The sync's result already waits for the saves (`track_eventual_write`,
  `utils/sync_write_drain.js`). So the next chunk can start when the answer is pushed (plan review R5).
- CONFIRMED `utils/extras.js:185-190`: with no `timeout`, a GET gets 8 s on attempt 1 and 20 s after;
  `:362` retries a timed-out GET while `attempt <= 2`. The options are copied into `original_options` at
  `:179-182`, before the default timeout is set, so an explicit `timeout` is copied into retries and
  `attempt: 3` turns retries off. The server keeps building an abandoned answer (Rack::Timeout ends it at 16 s),
  so an 8-16 s build is built twice or three times.

(b) Shapes

- `need_fresh_ids`: 1 to 99 ids (batching only below 100, `:2945`): 1 to 4 chunks.
- A chunk answer: a full list, a partial list (boards the person cannot view are left out), an empty list, or an
  error (any error ends batching and the walk takes over, `:2981-2985`).
- A save: succeeds, fails, or is slow; never blocks the walk (it reads `lookups`).
- Sync state between chunks: running, cancelled (`sync_progress.canceled`), or replaced by a newer sync
  (`sync_progress.sync_id` differs); the same check as `board_lookup` `:2733`.

(c) Cross-file claims

- CONFIRMED `utils/persistence.js:4569-4603`: the module's export forwards every property the service has to
  `window.persistence`. The older copy of this loop (`utils/persistence.js:2981-3010`) runs only when
  `window.persistence` has no `sync`, i.e. the early placeholder (`:32`) before the service's `init` sets
  `window.persistence = this` (`services/persistence.js:124`). Decision (R8): leave that copy unchanged; it is not
  reached by a sync after the app has started, and changing it adds risk without a path to test.

## Proposal

Candidate 1 (chosen): fix in place in `services/persistence.js`.
- Advance once per chunk, after the answer is pushed and the saves are started (not per save).
- At the top of each step, stop (resolve to the walk) if the sync was cancelled or replaced.
- Call with `{type: 'GET', timeout: 30000, attempt: 3}`: one try of up to 30 s, no client retry; a failure falls
  back to the walk, which already retries with back-off (plan review R4).

Candidate 2 (rejected): move the loop to a shared helper used by both copies. More moving parts for a copy that
does not run after start-up.

Not in this PR: a per-device gate across supervisee syncs (R6): deferred until measured after this and the
server-side fixes.

Risks (the second added after the adversarial review; its Cancel part fixed below): the walk and a Cancel now wait for each chunk in turn. The
walk starts after the last chunk: worst case 4 x 30 s for 76 to 99 stale boards, where the old code started it after
chunk 1 and ran it alongside the rest (while also fetching those boards one by one). A Cancel during chunks 2 to 4
waits for the chunk in flight (up to 30 s). Total sync time before and after is not measured; follow-up: time one sync
with 76 to 99 stale boards on dev, and if needed end the batch on cancel without waiting for the chunk in flight.

Risks: a slow network that needs more than 30 s for one chunk now falls back to the walk instead of retrying
(old: up to 48 s across three tries, each rebuilt by the server). Supervisor syncs: unchanged apart from the above.

Tests (red first, `tests/utils/persistence-sync-test.js`):
- two chunks are never requested at once; mutant: advance per save.
- the batch step waits for the last chunk (the home board in the last chunk is not fetched on its own); mutant:
  resolve when no ids are left.
- the request asks for one 30 s try; mutant: drop `timeout` or `attempt`.
- a slow save does not hold back the next chunk; mutant: advance after the saves.
- a cancel between chunks requests no further chunk; mutant: drop the check.

## Log

- 2026-12-18: fact sheet and proposal.
- 2026-12-18: red run on the old code: four of five failed for the right reason (two chunks at once `3 2`; home
  board fetched alone `1`; no timeout `undefined/undefined`; chunks after cancel `3`). The slow-save test was
  wrong: in this test helper (`tests/helpers/jasmine.js` `waitsFor` / `runs`) a `waitsFor` only sets the
  condition of the NEXT `runs`, and every `runs` polls from the start, so flat steps all run at once and my
  last step released the held saves immediately. Rewritten as nested `runs` (the cancel test too).
- 2026-12-18: fix applied (`services/persistence.js` `next_batch`); all five pass.
- 2026-12-18: falsified with four mutants, each caught only by its own test: the old code (all five red), batch
  step resolving when no ids are left (finishes-first test), no timeout/attempt (30 s test), no cancel check
  (cancel test). Sync module: 194 pass, 0 fail, 1 skip (old code: the same plus the five new failures).
- 2026-12-18: lint. The ESLint gate (`lint:js:ci`) is line-anchored: my comments first moved later baselined rows
  in `services/persistence.js` by +3; folded my own new comment lines to net zero (no existing line touched). The
  new tests sit after the test file's last baselined row (4890). Three `emberRun` wrappers in the new tests added
  `ember/no-runloop` findings; removed (the helper's `runs` already wraps each step in a run loop). A worktree whose
  `node_modules` links the main checkout's also runs the main checkout's `eslint-plugin-lingolinq`, which scans the
  main checkout's templates and reports false `no-orphaned-action` findings; linked this worktree's plugin instead.
  Gate: new=0.
- 2026-12-18: adversarial review of the fix (6bd699fde): ship, three Lows, each re-checked in the code:
  (1) a throw while pushing a chunk's boards left the batch step, and so the sync, waiting (the single `next_batch`
  after the loop was skipped; the old code went on from the saves of the boards before it). Fixed: a rejection
  handler chained on the same line ends the batch step like a failed request; red test first ("finishes the sync
  when pushing a board from a chunk throws", red as an unhandled `push failed`). (2) the slower walk and Cancel,
  added to Risks above. (3) the newer-sync part of the guard had no test; added one and falsified it by removing
  that clause. A test that cleared `sync_progress` while the sync was still running hung the sync: that state
  happens only after a sync has already failed, so the test was dropped. A second review said sign-out also clears it
  mid-sync; the third review showed that is false (`services/session.js:926` calls `clear_user_state` on the
  persistence service, which has no such method; the no-reload sign-out is behind `auth_spa_transition`, off by
  default). With that flag on, nothing in that sign-out stops the earlier sync (`services/session.js:917-935`;
  `services/app-state.js` `clear_user_state` drops only queued syncs), and when it ends it writes `sync_status` and
  puts the previous person's entry back into `sync_log` (`services/persistence.js:2431`, `:4971-4972`). Older than
  this PR; follow-up (fourth review, checked here): also correct the same false claim in
  `docs/AUTH_SPA_TRANSITION_PLAN.md:426` (risk R12), `docs/task-management/2026-11-15_persist-sync-log.md:45`
  (dated note) and the comment at `services/persistence.js:5036`.

## Cancel without waiting for the chunk in flight (Traci, 2026-12-18: fix in this PR)

Fact sheet:
- (a) CONFIRMED `services/persistence.js:1990-1994`: `cancel_sync` sets `sync_progress.canceled`, then calls
  `wake_parked(sync_progress)`, which calls every waker registered on that object (`utils/board_retry.js:121-129`).
  The walk's `board_lookup` (`:2733`) rejects a cancelled sync, so once the batch step ends the sync ends cancelled.
- (b) States at Cancel: before a chunk is requested (the existing check at the top of `next_batch`); a chunk in
  flight (new: a waker ends the batch step at once); after the batch step ended (the waker's resolve does nothing;
  an RSVP promise resolves once). A chunk that answers after the stop: its boards are not pushed or saved.
- (c) A newer sync taking over does not call `wake_parked`, so that case still waits for the chunk in flight; it is
  not a button the user presses. Not changed.

Proposal: register `{wake: () => batch_resolve(res)}` with `register_parking` on the batch's `sync_progress`, and
check the same stop condition when a chunk answers. Rejected: a timer polling the flag (a second mechanism for the
same signal). Test (red first): a Cancel with a chunk in flight ends the sync before the chunk answers, and the late
answer is not pushed. Mutant: drop the waker.
- 2026-12-18: built. Red first: the new test hung (the sync stayed open until the chunk in flight answered). With
  the fix, the eight chunk tests pass; dropping the waker fails only the new test, and dropping the late-answer check
  fails only the new test (the late chunk's boards were pushed). Sync module: 198 tests, 197 pass, 1 skip, 0 fail.
  Lint gate: new=0 (the change keeps the service file's line count).
- 2026-12-18: second adversarial review (acbd633dd): ship, one Low: the drawer's Try now also calls `wake_parked`
  (`components/sync-progress-drawer.js:55`), so it ended a running batch early. Fixed: the waker resolves only when
  the sync stopped (`batch_stopped`); Cancel sets `canceled` before it wakes (`:1992`). Red test first ("keeps the
  batch download going when Try now is pressed...", red `1 downloaded`). Third review (f15186d95): ship; its one
  finding was the sign-out sentence, corrected above.
- 2026-12-18: fourth review (the sign-out correction, 8204709ad): the corrected lesson is accurate; the same false
  claim survives in three older places (listed in the follow-up above, not changed here: not this PR's code), and the
  "may keep running" hedge was checkable: replaced with the checked facts.

## Total sync time, old vs new (2026-12-18, measured)

`e2e/sync-measure.spec.js`, project `measure-desktop-chrome`, fresh device, 100 ms latency each way. Database: a
migrated copy of the private local `lingolinq-e2e-traci-offline` (`lingolinq-e2e-p18b`; the original unchanged).
Production build of develop's `services/persistence.js` (old) and of this branch (new), server on 5077. The server
needs the made-up test keys the database was seeded with (sourced from the local handoff env file, never printed),
or it stops at boot with `bad decrypt`. Seconds, first sync / repeat sync:

| Shape | Link | Old | New |
|---|---|---|---|
| core (61 boards, 2,104 pictures; 3 chunks) | full | 78.2 / 9.5 | 77.8 / 9.5 |
| core | 800 kbps | 366.2 / 9.6 | 384.1, 365.9, 364.0 / 9.6, 9.5, 9.5 |
| big (57 boards, pictures inline; 3 chunks) | full | 12.1 / 9.5 | 12.1 / 9.6 |
| big | 800 kbps | 337.5 / 331.3 | 334.8 / 330.3 |

- No change in total sync time. The first new core-at-800 run was 18 s slower, and in that run the page itself also
  loaded the home board's 64 pictures (about 2 MB, `other_requests` 64), which at 800 kbps is about 20 s. Two reruns
  of the new build showed none of those loads and matched the old time, so that run was a one-off.
- Not measured: 76 to 99 stale boards (4 chunks); the seed has no such shape. Phone CPU and the installed apps not
  measured.

## 2026-12-19: senior-dev review and the missing R5 tests

- Senior-dev pass (`/review-pr`, REVIEWED=PR lingolinq/LingoLinq-AAC#1604 at 2a1cf015c): Approve with comments, no
  Critical/High. Medium 1 (the Cancel waker in the parking registry: phantom parked item, removed by Try now, throw
  on null progress) rejected; an adversarial check confirmed all three false (`utils/board_retry.js:121-129`: only
  `wake_parked` reads `retry_wakers`, and removes none; null progress returns early; the drawer counts parked boards
  per walk). Medium 2 (the check at the start of each batch step untested on its own) taken.
- Tests added (the R5 gaps plus the reviews' asks): a partial chunk answer goes on and keeps the boards it got; an
  empty answer goes on; a board left out is fetched by the walk; Cancel before the first chunk (from the
  board_revisions stub) requests no chunk; Try now then Cancel still ends the sync at once; the slow-save test waits
  for the second request instead of a fixed 300 ms and checks the walk looks up the home board with saves held.
- Falsified, each caught only by its own test: an empty answer stalls (empty test); the check at the start of a
  step removed (Cancel-before-first-chunk test); `wake_parked` clears the wakers (Try-now-then-Cancel test); the
  batch waits for every save (slow-save test; fails as a hang, which is how any never-true wait ends in this module).
  The adversarial review of these tests added two more, caught after strengthening: the walk's lookup waiting on a
  save, and a partial chunk thrown away.

## 2026-12-21: full adversarial review of the PR

- Full adversarial review of the pushed PR (67c51f283): ship, no Critical, High or Medium. Checked by reading and by
  probes against the real batch code: Cancel during a supervisor sync stops every user's batch at once and Try now
  stops none; going offline ends a chunk at once (offline) or within 30 s (connection lost); a 500 or 503 falls back
  to the board walk as before; installed apps take the same path; counters and the sync log neither double-count nor
  miss a board; no closure keeps a chunk's boards alive after the sync.
- Low 1 (checked, true): the drawer shows "initializing..." until the walk starts (`utils/sync_progress.js:12-13`;
  the batch's `pre_visited` and `pre_total` have no reader), so on a slow link with many stale boards the first
  count now appears after the last chunk instead of after the first. Total sync time is unchanged (table above).
  Follow-up, not changed here: whether the drawer should read the batch's progress is a design call.
- Low 2 (checked, true): the PR description was out of date; refreshed from this log.
- `security-scan` was red on 67c51f283. I first took it for the jwt advisory #1617 fixed on develop and merged
  develop in again (ee60e2ef7); that was wrong. The job log on the new head shows bundler-audit failing on three
  rubyzip 3.6.0 advisories (fixed in 3.9.0), not changed by this PR; #1625 bumps rubyzip and is open. Brakeman's
  warnings are reported with `continue-on-error` (`.github/workflows/ci.yml:961`) and do not fail the job. This PR
  waits for #1625, then one more develop merge. The ee60e2ef7 merge changed four lines of
  `services/persistence.js` in the picture paths (#1609), none in the batch code, with a net line count of zero; `npm run lint:js:ci` new=0. The Ember tests were not re-run locally on
  the merge; CI runs them.
