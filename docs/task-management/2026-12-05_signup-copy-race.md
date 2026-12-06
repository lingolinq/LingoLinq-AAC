# 2026-12-05 #1143: a home-board copy can race the signup copy of the same board

Why: issue #1143, part of the KAN-29 copy work. A brand-new person who makes a library board their home board while
the signup job is still copying that same board gets two copies (one with a numbered key). Traci chose (2026-12-05)
the fix that waits for the signup copy, rather than accepting the race or adding a client-only delay.

## Fact sheet (at develop 4e8300d6e)

(a) Where are the two copies made, and where is "already copied" read?
- CONFIRMED `lib/user_board_provisioner.rb:24-25`, `:56-76`: at signup, `schedule_slugs` queues one
  `copy_board_to_library` Progress job per slug, and returns the progresses. Both callers drop them
  (`app/controllers/api/users_controller.rb:294`, `app/controllers/session_controller.rb:1011`).
- CONFIRMED `lib/system_board_sources.rb:17-36`: the async slugs are vocal-flair-60 (the starter), yesno, inflections,
  quick-core-60, vocal-flair-84, crisis-vocabulary and senner-baud. The Spanish path uses its own list (`:37-43`).
- CONFIRMED `app/models/user.rb:4201-4225`: the job reuses the person's existing copy (`boards.where(parent_board:
  original)`) when there is one. So a copy the person made BEFORE the job starts is reused, not duplicated.
- CONFIRMED `app/frontend/app/utils/board-copy.js:93-155`: `copy_or_reuse_as_home` reuses the person's confirmed copy
  (`findExistingUserCopy`, a server lookup of `username/<slug>` with a lineage check). Otherwise it copies.
- So a duplicate needs both copies in flight at once. Each check finds nothing, and each copies.

(b) Every caller that can hit it (every shape)
- CONFIRMED callers of `copy_or_reuse_as_home`: `utils/tours/start_talking.js` (Start talking now),
  `components/trial-bar.js` (Use this board), `components/board-preview-overlay.js` (Pick this Board),
  `components/available-boards-section.js` (Boards page), `components/dashboard/classic-view.js` (Basic Assign).
  `utils/assign-vocal-flair-home.js` reuses through `findExistingUserCopy` directly.
- Signup job state: not scheduled (no feature flag, an existing user), queued, running, finished, or errored. Or the
  Progress was cleared (`Progress.clear_old_progresses`).

(c) Claims about other files
- CONFIRMED: the app cannot see the signup jobs today. Their ids aren't returned or stored anywhere.
- CONFIRMED `app/models/progress.rb:5`, `db/schema.rb:545-554`: Progress `settings` are encrypted (`secure_serialize`)
  and the table has no user column, so "this person's pending signup copies" can't be queried.
- CONFIRMED `app/frontend/app/utils/progress_tracker.js:12-43`: `track(progress, callback)` polls a progress's
  `status_url` and delivers terminal payloads (finished, errored).
- CONFIRMED `lib/json_api/progress.rb:11`: `status_url` is `/api/v1/progress/:id`. Viewing is limited to the user it
  was scheduled `for_user` (`progress.rb:13-18`), and the provisioner passes `for_user: user` (`:65-72`).

## Proposal

**Candidate A (proposed): the server says which signup copies are pending; the shared helper waits for them.**
- Server, `UserBoardProvisioner.schedule_slugs`: record each scheduled progress in Redis, in a hash keyed by the
  user's global id (source board key to progress global id), with a TTL of about 6 hours. That's longer than the
  4-hour window `Progress.schedule` dedupes over.
- Server, `JsonApi::User`, own record only (`own_record?`): `pending_signup_copies`, a map of source board key to
  `status_url`, for entries whose progress still exists and has not finished. When the hash key is absent (every
  account older than the TTL), there's no lookup at all.
- Client, `copy_or_reuse_as_home`: if `user.pending_signup_copies[board.key]` is set, wait for that progress
  (`progress_tracker.track`) up to a bound, then run the existing `findExistingUserCopy`, which now finds and reuses
  the signup copy. On a timeout, an error, or a progress that no longer exists, carry on as today. That's no worse
  than now, because a job that starts after our copy reuses it.
- (Superseded below: not every caller goes through this helper.)

**Candidate B (rejected): store the progress ids in `user.settings`.** The copy job loads and can save the user
while the signup request is still saving it (`user.rb:4233-4236` documents that hazard). Redis needs no user save.

**Candidate C (rejected by Traci): poll for the copy for a few seconds on the client.** A signup job queued behind
others can still overlap.

**Risks**
- `JsonApi::User` is a hotspot. The new field is own-record only, and costs one Redis read when the key is absent.
- A stale user record (offline-first) can carry a pending entry after the job finished. Waiting on a finished
  progress returns at once, and a missing one errors, so we carry on.
- The waiting person sees the existing loading state (Start talking now's overlay, trial-bar's `busy`, the picker's
  pending state) for as long as the job takes, up to the bound.

**Unresolved (to settle in review)**
- The wait bound. A starter copy takes seconds once running, but can sit behind other jobs in the queue. Proposed:
  60 s, then carry on.
- Whether the user record the welcome card reads already has the field: is `/users/self` fetched after signup,
  before the welcome?

**Tests (red first), each with the mutation that must turn it red**
1. RSpec, provisioner: scheduling records each slug's progress in the Redis hash, with a TTL. Mutation: don't record.
2. RSpec, `JsonApi::User`: own record lists pending entries only; another viewer gets none; a finished progress is
   left out. Mutations: drop the own-record check; drop the finished filter.
3. QUnit, `copy_or_reuse_as_home`: with a pending entry, nothing is copied until the progress finishes, then the
   signup copy is reused. Mutation: skip the wait.
4. QUnit: a timeout, an errored progress, or a missing progress means it copies as today. Mutation: reject instead of
   carrying on.
5. QUnit: a board with no pending entry doesn't wait. Mutation: always wait.

## Proposal review, round 1 (adversary, 2026-12-05), and the revised design

Checked and confirmed:
- **High: the starter-board path skips the helper.** `assignStarterBoardAsHome` calls `findExistingUserCopy` itself
  (`utils/assign-vocal-flair-home.js:116-131`). It's the tour picker's "pick for me", `controllers/board-picker.js` and
  `controllers/setup.js`. `components/sidebar-editor.js:424` does the same for the sidebar boards. Fact (b)'s "every
  caller" claim was wrong.
- **High: the progress poller never stops on its own** (`utils/progress_tracker.js:87-93`, and errors retry 6 times
  at 1.5 s, `:105-117`). The wait must `untrack` at its bound and honour `isCancelled`.

Also confirmed (the reviewer answered the open questions):
- The signup response is the person's own record and is rendered after provisioning (`users_controller.rb:294`,
  `:372`), and Google signup loads `self` afterwards (`controllers/register.js:639`).
- There's no server-side user JSON cache, and `progress_tracker` is set up at boot (`routes/application.js:87`).

**Traci's decision (2026-12-05): cover supervisor-created communicators too.** `users#create` provisions a
communicator a supervisor creates (`users_controller.rb:294`), and the supervisor then sets their home board.

**Revised design**
1. Server, provisioner: record each scheduled progress in a Redis hash for the user (source board key to progress
   global id, TTL 6 h), in a `multi` wrapped in rescue-and-log, so a Redis error can never fail a signup whose user
   row is already saved.
2. Server, `JsonApi::User`: `pending_signup_copies` (source board key to `status_url`) for the user's own record, or
   for a viewer with `supervise` on that user. It's always emitted to those viewers, as `{}` when there's nothing,
   because Ember Data keeps a stale value when a later payload omits the key (the `site_admin` precedent,
   `json_api/user.rb:43-45`). One query, `Progress.where(id: ids, finished_at: nil)`, and only when the hash exists.
3. Server, `Progress` 'view': also allowed for a viewer with `supervise` on the progress's `for_user`, ONLY for
   `copy_board_to_library` progresses. Their JSON carries only state, timing and a true/false result
   (`json_api/progress.rb`). Downloads, exports and billing stay owner-only. This is an access change, so the PR gets
   both reviews.
4. Client, `models/user.js`: `pending_signup_copies: attr()`.
5. Client, `utils/board-copy.js`: a shared `wait_for_signup_copy(board, user, opts)` that resolves once the pending
   copy of `board` is finished, errored, gone, cancelled, or past the bound (60 s). It always `untrack`s. It's called
   before `findExistingUserCopy` in `copy_or_reuse_as_home`, `assignStarterBoardAsHome` and `sidebar-editor`'s copy.
   After the wait, `copy_or_reuse_as_home` rejects with `{cancelled: true, session_user_id}` when `isCancelled()`.

**Tests (red first)**
- RSpec: the provisioner records the hash with a TTL above 0; nothing is written when the flag is off or nothing was
  scheduled; a Redis error doesn't raise.
- RSpec: `JsonApi::User` gives the map to the person and to a supervisor, `{}` when empty, and nothing to an unrelated
  viewer. Finished, errored and deleted progresses are left out.
- RSpec: `Progress` view lets a supervisor see a `copy_board_to_library` progress, but not an export progress for the
  same communicator, and not an unrelated user.
- QUnit: the wait holds the copy until the job finishes, then the signup copy is reused, in `copy_or_reuse_as_home`
  and in `assignStarterBoardAsHome`. A timeout, an error or a missing progress copies as today, and the poller is
  untracked. Cancel during the wait rejects as cancelled, and copies nothing. A board with nothing pending doesn't
  wait.

## Result

Changed:
- Server: `lib/signup_copies.rb` (new), `lib/user_board_provisioner.rb` (records the copies), `lib/json_api/user.rb`
  (`pending_signup_copies` for viewers with `supervise`), `app/models/progress.rb` (a supervisor may view a
  `copy_board_to_library` progress).
- Client: `utils/board-copy.js` (`wait_for_signup_copy`, used in `copy_or_reuse_as_home`),
  `utils/assign-vocal-flair-home.js`, `components/sidebar-editor.js`, `models/user.js` (the attr is on the `site_admin`
  line, so `.eslint-todo` rows don't move).

A change found by the existing tests: the first version rejected a cancelled copy after the wait even when nothing
was pending. That changed the "cancelled before the home save" path that `home-copy-cancel-test.js` pins. The test
was not touched. The code now checks cancel after the wait only when it actually waited
(`wait_for_signup_copy` resolves `true` or `false`).

Tests, red first, then green:
- RSpec: `spec/lib/signup_copies_spec.rb` (7, new), and new examples in `user_board_provisioner_spec.rb`,
  `json_api/user_spec.rb` and `models/progress_spec.rb`. 131 examples across the four files, 0 failures.
- The wider run (users and session controllers, `json_api`, the user and progress models, requests): 1531 examples
  with 12 failures. The same 12 fail on unchanged develop (`dbe7c17bf`). Eleven come from 15 leftover `AuditEvent`
  rows in the local test database, and one from that worktree's missing `vendor.css`. They're local, not this change.
- QUnit: `tests/unit/utils/signup-copy-wait-test.js` (6, new). Neighbouring modules pass, timing-strict: cancel 17,
  starter assignment 5, home board assignment 5, trial-bar 25, classic-view 40, tour-board-picker 5, sidebar 56 and
  set-home sync 10. `npm run lint:js:ci` passes with no new findings.
- Not covered by a test: `sidebar-editor.js`'s wait (there's no test module for that component). It's the same
  one-call wrapper as `assignStarterBoardAsHome`, which is tested.

Mutations, each restored from a copy and each red:

| Mutation | Red |
|---|---|
| Provisioner records nothing | records each scheduled copy |
| No TTL | keeps ... and expires |
| Finished copies listed | leaves out finished, errored and deleted |
| `record` lets a Redis error through | never raises |
| JSON for the own record only | sent to a supervisor |
| JSON for everyone | not sent to anyone else |
| Progress: supervisors see any job | only that kind of job |
| Progress: anyone sees copy jobs | only that kind of job |
| Never waits | 5 of 6 client tests |
| Poll never stopped | 4 tests (untrack asserted) |
| Cancel ignored | cancelled while waiting |
| No timeout | past the bound |

## Reviews of the diff (2026-12-05): both passes, since this widens Progress 'view'

`REVIEWED=range origin/develop (4e8300d6e5fe3759b68482fa66091e2b3ad8dda9) ... traci/fix/start-talking-signup-copy-race (41513f6b713b1a479ba2cec93defa00ad31d06e9)`

- **Senior-dev (`/review-pr`): Approve with follow-ups.** Nothing blocking.
- **Adversary: ship with follow-ups.** Nothing blocking. It confirmed:
  - the only caller of Progress 'view' is `ProgressController#progress`
  - only `UserBoardProvisioner` schedules `copy_board_to_library`
  - 'supervise' excludes valet sessions and modeling-only supervisors (`user.rb:56`, `:71`, `:87`)
  - the redis-namespace and redis gem APIs match the calls
  - with nothing pending, the client behaves exactly as before

Every follow-up was checked. Traci's rule (2026-12-05) is to change only real, reachable errors, so nothing changed:
- "Cancel only when the job ends": refuted. The tracker calls back on every poll (`progress_tracker.js:95`), so
  cancel takes effect within about 2.5 s. That's slower than ideal, and not an error.
- "Errored is assumed": refuted. `error!` sets `finished_at` (`progress.rb:81`).
- "The Redis spec leaves keys": refuted. The test namespaces are cleared before every example (`spec_helper.rb:105`).
- "`track` could throw": there's no reachable path, because persistence is set up at boot
  (`routes/application.js:87`). Not changed.
- "A Redis read per user JSON": an optimisation, not an error. Not changed.
- "A lost signup job waits 60 s per attempt for up to 6 h": it needs a dropped job or a dead worker (not reproduced),
  and it ends in today's behaviour (a copy). Not changed.
- "No test pins the modeling-only and valet denial": a test gap, and the behaviour is correct. Not changed.
- The 60 s wait when the queue is backed up is the trade-off Traci chose.

## Preflight and full senior-dev review of PR #1482 (2026-12-06)

- `/pr-preflight` at `e3cb0b1`:
  - P1: every claim and line reference holds, and the branch merges cleanly with develop `835da73f0`.
  - P2: `GET /api/v1/progress/:id` with raw params, run as a temporary controller spec that was not committed. Owner
    200 for a copy job and an export; edit supervisor 200 for a copy job, refused for an export; modeling-only
    refused; stranger refused; no token refused. The progress status is never stored offline.
  - P3 and P4: not applicable. P5 and P6: in the PR body.
- Full `/review-pr` (`REVIEWED=PR lingolinq/LingoLinq-AAC#1482 at e3cb0b1940f37cf4f3e6db36f362a0dc87ebb3d9`):
  Approve with follow-ups, nothing blocking.
- Per Traci, each finding went through an adversarial check before any fix:
  - A Redis read per user JSON: refuted for lists, because no list endpoint passes `:permissions`
    (`users_controller.rb:194`, `:616`, `:646`; `organizations_controller.rb`). On single records it's one HGETALL.
    No change.
  - A user lookup per supervisor poll: correct as written, at most about 24 per wait. No change.
  - "May wait the full 60 s": refuted. A give-up delivers `errored` (`progress_tracker.js:111-115`), which
    `is_terminal` accepts, and a refused progress returns 400, which goes to the error branch. No change.
  - Missing tests for the sidebar wait and the modeling-only and valet denial: a test gap. The rules are verified at
    `user.rb:55`, `:56`, `:71` and `:87`. No change.
  - Other copy paths: the explicit copies are expected. **One real error, which existed before this PR:**
    `user.copy_home_board` (`models/user.js:1041-1085`) always copies fresh, from setup's board choice
    (`board-selection-tool.js:374`) and the simple header's "Make This my Home Board" (`application.js:1042`). So
    picking Vocal Flair 60 there duplicates the signup copy whatever the timing. Traci (2026-12-06): fix it in #1102
    unit B, which reworks these callers. It's posted on #1143.

## Correction (2026-12-06): the `copy_home_board` duplicate path is unreachable

The "setup's board choice and Make This my Home Board duplicate the signup copy" finding, recorded above as
CONFIRMED-ERROR from the review verification, was wrong. That path can't be reached:
- `/setup` redirects in `beforeModel`: the wizard was retired on 2026-08-15 (`routes/setup.js:10-21`, `:42`).
- `/search/home` redirects to the board picker in `beforeModel` (`routes/home-boards.js:14-16`).
- "Make This my Home Board" renders only under `simple_board_header`. That's set to true only in those two routes'
  `setupController` (`routes/setup.js:57`, `routes/home-boards.js:19`), which never runs. Every other write sets it
  false (`services/app-state.js:797`, `controllers/application.js:1015`).
- So both callers of `user.copy_home_board` (`board-selection-tool.js:374`, `application.js:1042`) are dead code.

The verifier that called it reachable missed the route guards. It was caught by a later verification of the C1
review's findings.

Outcome (Traci, 2026-12-06):
- #1482 stays as it was already pushed and reviewed: the signup-race fix, which closes #1143, since the setup path
  isn't live.
- Parts 2 and 3 and C1 are kept off the PR, on these local backup branches:
  - `backup/1482-reuse-swap-146268505`: reuse plus swap, blocked by review
  - `backup/1482-home-copy-question-0272cf624`: the question
  - `backup/1482-copy-home-board-reuse-56c1f889d`: C1, `copy_home_board` reuses as is, reviewed and approved
  - If the setup wizard is ever revived, C1 is the piece to bring back.
- The two #1143 comments that called the path found, then fixed, are corrected on the issue.
