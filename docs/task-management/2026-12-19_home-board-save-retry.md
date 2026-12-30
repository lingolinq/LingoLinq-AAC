# 2026-12-19 A home board save that fails while online is never retried

Branch `traci/fix/home-board-save-retry` (worktree `../LingoLinq-AAC-home-retry`, from develop `3417d79c4`).
Under `/fix-proposal`: the change is to how a user record is saved (data handling).

## Symptom

From the rebuild log (`2026-12-04_rebuild-app-from-develop.md`, "12-13 (night): second adversarial review"): the
sign-up lock that made every early home-board pick fail is fixed (#1544, #1542). What remains: an online save of the
home board that fails (a 5xx, or no answer) is not tried again, and the app keeps showing the new board as home
beside the error until the user is next reloaded from the server.

## Fact sheet

**(a) Where is the failure read?**
- CONFIRMED `app/frontend/app/utils/home_board.js:44-59`: `saveHomeBoard` sets `preferences.home_board` (`:44`),
  calls `user.save()` once (`:45`) and handles only success; a rejection goes straight to the caller.
- CONFIRMED `app/frontend/app/models/base.js:59-85`: `save` for a user with a real id is `this._super(...arguments)`.
- CONFIRMED `app/frontend/app/services/persistence.js:4660-4693` (`updateRecord`): online, a failed save rejects
  (`:4679-4681`); offline, the record is marked `changed` and stored for the next sync (`:4684-4691`).
- CONFIRMED callers show "Home board update failed unexpectedly" on rejection: `controllers/board-picker.js:252`,
  `components/trial-bar.js:188`, `components/tour-board-picker.js:111`, `utils/board-copy.js:197`,
  `utils/assign-vocal-flair-home.js:49-50`; `utils/edit_manager.js:2755` and `utils/tours/start_talking.js:105` also call it.

**(b) Every shape the failure can take** (writers: the server, the network, `utils/extras.js`, Ember Data)
- CONFIRMED by a probe test through the real store, adapter and `$.ajax` wrapper (only `$.realAjax` replaced; probe
  deleted): the rejection is an `Error` with keys `fakeXHR, result, request, response, error`, and
  `err.fakeXHR.status` is the HTTP status: 503 → 503, 400 → 400, no answer → 0. The record is then
  `isError: true`, `hasDirtyAttributes: false`.
- CONFIRMED `utils/extras.js:361-376`: no answer (`status 0`, `readyState 0`, `timeout` or `''`) is resent once after
  500 ms for a PUT (twice for a GET); `:186-191` a PUT times out at 20 s.
- CONFIRMED `utils/extras.js:423-427`: any other failure (4xx, 5xx) rejects at once; nothing retries a 5xx.
- CONFIRMED `utils/home_board.js:53-58`: a 200 whose payload did not keep the board rejects with
  `{error: 'home_board_not_saved'}` (the server refused the reference; retrying cannot change that).
- Offline: `updateRecord` resolves with the stored local copy (`persistence.js:4684-4691`); `saveHomeBoard` then
  reads the board back off the record and resolves. Unchanged by this fix.

**(c) Claims about other files**
- CONFIRMED `learnings-archive/2026-12.md:829-831`: a retry above `persistence.ajax` that also retries no answer
  multiplies requests; retry only what the layer below does not (a 5xx).
- CONFIRMED `.eslintrc.js:18-20` extends `plugin:ember/recommended`, which includes `ember/no-runloop`: new code
  must not use `runLater`.
- CONFIRMED `utils/live_service.js:18-22` `owner_gone(owner)`, and `components/beta-feedback-form.js:805-806` uses
  `buildWaiter` from `@ember/test-waiters`: both available for a deferred retry.
- CONFIRMED `.claude/rules/testing-frontend.md:140-160, 186-200`: deferred work checks its owner with `owner_gone` at
  fire time; a test awaits every timer it starts.

## Red tests (written before the fix)

`app/frontend/tests/unit/utils/home-board-save-retry-test.js`, real store, adapter and `$.ajax` wrapper:

| Test | Before the fix |
|---|---|
| a 5xx then a 200: tried again, board kept | FAIL: rejects at the first 503 |
| a 5xx every time: three tries, earlier board put back | FAIL: 1 try, not 3 |
| a 4xx: one try, earlier board put back | FAIL: one try (right), board not put back |
| no answer: two tries (the ajax layer's own), earlier board put back | FAIL: two tries (right), board not put back |
| a 200 that did not store the board: one try | PASS (guard against over-retrying) |

## Proposal

Candidate A (chosen): retry inside `saveHomeBoard`.
- Retry only when `err.fakeXHR.status` is 500 to 599. Not 4xx (a refusal), not status 0 (the ajax layer already
  resent it), not `home_board_not_saved`.
- At most two retries (three tries), pausing 1 s then 3 s. The pause is a plain `setTimeout` in an `RSVP.Promise`,
  wrapped in a `buildWaiter` token so `settled()` waits for it in tests. `options.retry_waits` lets tests shorten it.
- Before each retry, stop if the user record is gone (`owner_gone(user)`, or `isDestroyed`/`isDestroying`) and reject
  with the last error.
- After the final failure (any kind), put the earlier `preferences.home_board` back, but only if the value is still
  the one this call set (a newer pick made meanwhile is left alone). Then reject with the last error, so callers
  behave as now.

Candidate B (rejected): queue a failed online save like an offline one (`updateRecord` marks it `changed`, sync
sends it later). Fixes every user save at once, but changes how all saves behave, and a queued full-record save sent
later can write an old copy of other settings over newer ones from another device (#1134's concern). Far larger
blast radius for a rare failure.

Candidate C (rejected, simplest): only put the earlier board back, no retry. Honest screen, but a passing blip still
loses the pick and the person must find the board again.

### Risks seen
- Longest wait before the error grows from one request to three plus 4 s of pauses. Against a 15 s Rack::Timeout 500,
  that is about 49 s of spinner. A 500 that is a real bug (not transient) is retried for nothing.
- The retry resends the whole user record (a plain `save()`), as the first try did; no new overwrite risk, but no
  less either.
- Putting the board back when the server did store it (a 5xx or a timeout after the commit): the screen shows the old
  board until the next reload, beside an error. Before this change it showed the new one, which happened to be right.
- `saveHomeBoard` is also used by `edit_manager.js:2755` (copy flows): those gain the retry and the put-back.

### Questions not resolved
- Does Ember Data accept a second `save()` on a record left `isError: true`? The red test "5xx then 200" will show it.
- Should 500 be retried at all, or only 502/503/504 (the gateway and unavailable answers a deploy or cold start gives)?
- The Dec 11 hang (a `saveHomeBoard` that never settled after a 500) is unexplained; a retry cannot help if the
  first promise never settles.

### Mutations that must make the tests fail
- Retry on any status (drop the 5xx check): "a 4xx" and "no answer" fail on their try counts.
- Never retry: both 5xx tests fail.
- Skip the put-back: three tests fail on the home board.

## Proposal review (adversarial, read-only) and what changed

One reviewer, told to break the proposal. Each finding checked before acting on it.

- **F1 (High), ACCEPTED, path CONFIRMED.** A retry can send a value something else replaced. The copy flow calls
  `user.reload()` 100 ms after its job finishes (`utils/edit_manager.js:2812-2815`), around when it calls `saveHomeBoard`
  (`:2755`); a reload during the pause puts the server's (old) board in memory, so the retry's full-record `save()`
  sends the OLD board and then fails `home_board_not_saved`. And a newer pick made during the pause (trial-bar's
  background copy, `components/trial-bar.js:173`) could be overwritten by the retry. Change: before each retry,
  continue only if the in-memory value is still this call's, or still the pre-call board (a reload of unchanged data);
  re-apply this call's board before saving; otherwise stop and put nothing back.
- **F2 (Medium), ACCEPTED, CONFIRMED.** Rack::Timeout is 16 s (`config/initializers/rack_timeout.rb:1`), not 15. One try
  can be a 20 s client timeout, the ajax layer's resend, then a 16 s 500, so three tries could hold a spinner for
  about two minutes. Change: no new retry once 20 s have passed since the first try.
- **F3 (Medium), ACCEPTED.** A Rack::Timeout 500 is the commonest transient failure and can arrive after the user
  was already saved (only the response timed out). A blind put-back would then show the old board while the server has
  the new one, and a later full save could send the old one back. Change: reconcile against the server. Before each
  retry, and once after the final failure, reload the user: the server already has this board, resolve; it still has
  the pre-call board, re-apply and save; it has something else, stop. The local put-back is only the fallback when the
  server cannot be read.
- **F4 (Medium), ACCEPTED.** If the app goes offline during the pause, the retry's `save()` takes the offline branch
  (`services/persistence.js:4684-4691`) and resolves: an online pick silently becomes a queued full-record save,
  the behaviour rejected as Candidate B. Change: offline at retry time, stop: put the earlier board back locally and
  reject.
- **F5 (Low), ACCEPTED.** Skip the put-back when the record is gone (`owner_gone(user)`); end the waiter on every path.
- **F6 (Low), ACCEPTED.** `board-picker.js:252` and `tour-board-picker.js:111` are `!user.save` guards; they reach
  `saveHomeBoard` through `assign-vocal-flair-home.js`, which shows the message.
- **F7 (Low), ACCEPTED.** Cloud Run answers 429 when no instance is free: retried like a 5xx.
- **F8 (Medium, separate), RECORDED, not fixed here.** The organization home-board branch
  (`utils/edit_manager.js:2683-2716`) saves with plain `user.save()`: no retry, no put-back, and a failed save leaves its
  `{copy: true, copy_from_org, ...}` request in memory for the next full user save to resend
  (`app/models/user.rb:4486-4513`). Out of this change; to go in this issue's write-up.
- Claims the reviewer tried and could not break: a second `save()` on an `isError` record is allowed (Ember Data 5.3);
  the server side is idempotent for a repeated user PUT; status 0 is resent by the ajax layer exactly once for a PUT.

## Revised design (applied)

`saveHomeBoard` keeps its signature and its rejection shapes. After the first `save()`:
1. Resolves as before when the server kept the board.
2. A 5xx or 429 (`err.fakeXHR.status`), online, record alive, fewer than three tries, and under 20 s since the first
   try: pause (1 s, then 3 s), then check the in-memory value is still this call's or the pre-call board, reload the
   user, and decide on the server's value: this board, resolve; the pre-call board, re-apply this board and save
   again; anything else, stop.
3. Any other failure, or no more tries: reconcile once (reload; the server has this board, resolve). Otherwise reject
   with the last error. The reload has already put the server's value in memory; if it could not run, put the pre-call
   board back locally, only if the in-memory value is still this call's and the record is alive.

### Change while applying: the server read is a direct GET, not `user.reload()`
- First form used `user.reload()`. The related run then failed 7 tests (5 `old_copy_gate` quiet-moment tests, 1 org
  home board copy, 1 spillover), all 15 s timeouts; develop's baseline on the same filter had 0 failures (1085 tests).
- Cause, CONFIRMED: every `findRecord` through the persistence adapter arms a 15 s run-loop timer that is never
  cancelled, only made a no-op (`app/frontend/app/services/persistence.js:4464-4477`). A probe test after one of the
  new tests showed `getSettledState()` `hasPendingTimers: true`; the next test's `settled()` waited it out past the 15 s
  test timeout. Each new test that reached the reload broke the quiet-moment tests; the two that never reload did not.
- Fix: `server_state` reads `GET /api/v1/users/:id` through `persistence.ajax` (the request `reload()` makes; the base
  model's `reload()` forces the server read, `models/base.js:31-41`) and pushes the answer into the store. No timer.
- My errors in this unit: a run started on a port my own backgrounded run still held (rerun, no result lost), and a
  newer-pick test too weak to catch the guard's removal (it put the newer pick on the server, so the server check
  alone stopped the retry); strengthened to an in-flight newer pick, which the guard alone catches.

## Verification

- `--filter "home board save retry"`: 11/11.
- Related filter `"/home|trial|vocal flair|board copy|board-copy|start talking|set as home|tour|preference|picker|copy/i"`:
  1096 tests, 1093 pass, 3 skip, 0 fail (develop baseline 1085 + the 11 new). A complete run.
- `npm run -s lint:js:ci`: `new=0`.
- Falsification on the final form (file restored from my own copy, `cmp` identical after each):
  never retry → tests 1, 2, 3, 9, 10 fail; retry every status → 5, 6 fail; no server check at the end → 3, 5, 6 fail;
  no newer-pick guard → 10 fails.

## Trace to the read
- The retry decision reads `err.fakeXHR.status`, set by `utils/extras.js:423-427` and passed through Ember Data
  unchanged (probe: `Error` with `fakeXHR.status` 503 / 400 / 0). `after_failure` reads it before any pause.
- The newer-pick guard reads `preferences.home_board` after the pause and before the server read and the save, on
  every retry path; `give_up` reads it before its server read.
- The offline check reads `persistence.get('online')` after the pause, before the save that would take the offline
  branch of `services/persistence.js#updateRecord`.

## Not done
- Full Ember suite not run locally (CI runs it).
- F8 (organization home board save, `utils/edit_manager.js:2683-2716`) not fixed: separate change.
- A second review of the final code: not yet run.
- Not committed (Traci batches commits).

## 2026-12-19: second review (/adversary-review-local, two slices) on the uncommitted working tree

The local substitute, NOT the canonical /review-pr plus /adversary-review pair. The branch had no commits, so the
reviewers read `git diff origin/develop` of the working tree (base 3417d79c4) plus the untracked test file. Each
finding checked before recording.

1. **Critical, CONFIRMED and reproduced: for the signed-in user's own record a failed save resolves as success.**
   Both slices found it independently.
   - The session user is `findRecord('user', 'self')` (`services/app-state.js:466`); `normalizeResponse` pins its id
     to `'self'` and keeps the real id in `_actual_id` (`serializers/application.js:40-61`), but only for `findRecord`
     and `updateRecord`. My direct GET answers with the real id (`lib/json_api/user.rb:26`) and `store.normalize` does
     not pin it, so `store.push` writes a separate record; the `'self'` record keeps this call's board and
     `server_state` reads 'ours'.
   - Probe (deleted): a `'self'` record with `_actual_id` 1_90, PUT 503 → RESOLVED after 1 PUT; PUT 400 → RESOLVED;
     a stray `1_90` record appears. On develop both reject. Every test used id `1_81`, so none could see it.
   - My claim in "Change while applying" that the direct GET is "the request reload() makes" was wrong where it mattered:
     reload goes through normalizeResponse, the GET does not. Corrected here.
   - Fix direction: read the server's value from the GET answer itself (`data.user.preferences.home_board`), never
     push; if memory must change, set it on `user`. Tests with a `'self'` record.
2. **Medium, CONFIRMED: the server read can add about 48 s to a no-answer failure.** `give_up` reads the server
   for status 0 too; a GET with no answer is resent twice at 8 s, 20 s, 20 s (`utils/extras.js:186-191, 361-366`),
   and the 20 s budget is not checked around the GET. Fix direction: skip the read for status 0 (the ajax layer has
   given up), and bound the read (short timeout, counted in the budget).
3. **Medium, PLAUSIBLE: a retry can write back an older copy of another preference.** The push replaces
   `preferences` wholesale and the retry is a full-record save; a preference_keys save in flight during the pause
   could be overwritten. Fix direction: retry as `save({adapterOptions: {preference_keys: ['home_board']}})`
   (`serializers/user.js:91-97`, `utils/preference_save.js`), which also removes the stale-resend risk; reading
   without pushing (finding 1) removes the wholesale replace.
4. **Low, CONFIRMED: a failed server read falls through to a save without `owner_gone`.** `after_failure` maps a
   failed `server_state` to 'retry' and calls `attempt()`, which sets on a destroyed record if the user was torn down.
5. **Medium, CONFIRMED (coverage): branches no test exercises.** The fake GET always answers 200, so a failed read
   (both paths) is untested; no test puts OTHER on the server during the pause; `give_up`'s own 'ours', offline and
   `still_ours`; the three `owner_gone` stops; the waiter; the 20 s default (only budget 0 is tested).
6. **Low, CONFIRMED: the `after_first_put` setTimeout in the tests is not awaited or cleared**
   (`tests/unit/utils/home-board-save-retry-test.js:58`); if the code rejects within 5 ms it runs during the next test.
- Reviewer B's "lint unverified": REFUTED, `npm run -s lint:js:ci` gave `new=0` on this tree (see Verification).
- Tried and not broken: rejection shapes and caller messages unchanged; 4xx, 429, 5xx, status 0 classified correctly;
  `home_board_not_saved` not retried; overlapping saveHomeBoard calls stop the older one; the offline online-flip in
  tests leaves no reconnect work; caller tests unaffected (their fakes reject without fakeXHR); no leftover timer from
  the GET path.

**Verdict: blocks the PR** (a Critical confirmed regression). Not fixed inside the review.

## 2026-12-21: fix proposal for the second review's findings (before any code change)

Findings are being re-checked by a reviewer told to disprove them; anything REFUTED there is dropped from this list.

### Facts
- (a) Where the server's home board is READ: `server_state` reads `user.get('preferences.home_board')` AFTER
  `store.push` (`utils/home_board.js:78-79`). For a `'self'` record the push lands on another record, so the read sees
  this call's own value. CONFIRMED (probe, second review).
- (b) Shapes of `user`: the session record, id `'self'`, real id in `_actual_id` (`serializers/application.js:46-60`),
  passed by trial-bar (`components/trial-bar.js:168`, `me`) and the start-talking tour; a supervisee record with its
  real id (board-copy, vocal-flair, edit_manager copy flows can get either). Shapes of `preferences.home_board` on the
  server: ours, the one we started from, another board, none. CONFIRMED (callers listed by grep).
- (c) Cross-file claims:
  - `backend_user_id(user)` gives the real id for a `'self'` record (`utils/backend_user_id.js:7-19`). CONFIRMED.
  - A save with `adapterOptions.preference_keys` sends only those preferences (`serializers/user.js:91-97`,
    `utils/preference_save.js:14-33`), and the server cuts to them before `process_home_board` runs
    (`app/models/user.rb:3122-3124, 3492`). CONFIRMED.
  - `timeout` plus `attempt: 3` makes one ajax try with no resend (`utils/extras.js:186, 361`); precedents
    `adapters/user.js:17`, `utils/board_download.js:25`. CONFIRMED.
  - New: the reconcile GET today goes through `utils/persistence.js#ajax`, which sets a 45 s timeout when none is given
    (`utils/persistence.js:3863-3866`), and extras resends a GET twice on no answer, so the worst case is about 136 s,
    not the 48 s the second review estimated. CONFIRMED by reading; not run.

### Candidates for finding 1 (Critical)
- **A (proposed): read the server's value from the GET answer and never push.** `server_state` returns
  `data.user.preferences.home_board`; memory is changed only by this function, explicitly: on 'before' or a failed
  read, `put_back` (as now); on 'other' at give-up, set memory to the server's board if memory still holds this call's
  pick. The GET URL uses `backend_user_id(user)`.
- B: `user.reload()`. Rejected: it arms the 15 s findRecord timer that broke 7 tests (see "Change while applying"),
  and replaces every attribute, including unsaved changes elsewhere on the record.
- C: push with the id forced to `user.get('id')`. Rejected: duplicates the serializer's `'self'` pinning in a second
  place (the class this bug belongs to) and still replaces `preferences` wholesale (finding 3).
- Trade-off of A: after a 'commit500' success the record stays dirty with this board in memory; its next save sends
  the same board the server already holds, so no harm. Unresolved: none found.

### Finding 2 (wait on no answer)
- Proposed: the reconcile GET is one try, `timeout` = min(remaining budget, 8 s), `attempt: 3`. On status 0 the PUT
  is not retried (unchanged), but the read still runs, bounded, because a timed-out PUT can have been stored.
- Alternative: skip the read on status 0 and `put_back`. Rejected: a stored-but-timed-out save would then show the old
  board while the server has the new one.

### Finding 3 (stale full-record retry)
- Proposed: the retry (not the first try) saves with `preference_keys: ['home_board']`. The first try stays a full
  save, unchanged for every caller. `level` and `locale` live inside `home_board`, so they are kept.
- Risk: other attributes the caller changed with the first try are not resent by the retry. CONFIRMED by grep: no
  caller changes another attribute before calling saveHomeBoard (`utils/edit_manager.js:2755`, `utils/board-copy.js:196`,
  `utils/assign-vocal-flair-home.js:62,110`, `utils/tours/start_talking.js:105`, `components/trial-bar.js:168`).

### Finding 4 (save after teardown)
- Proposed: `owner_gone(user)` checked again right before `attempt()` on the retry path.

### Tests (written first; each must fail on the current code)
- `'self'` record (id `'self'`, `_actual_id` 1_81), PUT 503 every time: rejects, 3 PUTs, memory OLD, no record `1_81`
  created. Mutation: restore `store.push` → fails.
- `'self'` record, PUT 400: rejects. Mutation: same.
- `'self'` record, commit500: resolves with 1 PUT.
- GET target: the GET goes to `/users/1_81` for a `'self'` record. Mutation: use `user.get('id')` → fails.
- Retry body: the second PUT carries `preference_keys: ['home_board']` and only `home_board` in preferences; the first
  PUT carries no `preference_keys`. Mutation: drop the adapterOptions → fails.
- Bounded read: PUT 'none', GET 'none': rejects within the bound; GET tried once. Mutation: drop `attempt: 3` → 3 GETs.
- Failed read (GET 500) during the pause: still retried, ends per the next PUT; at give-up a failed read puts OLD back.
- OTHER on the server during the pause: no retry; at give-up memory shows OTHER.
- owner_gone during the pause and before the retry: no further PUT.
- Finding 6: `after_first_put` timer is cleared in afterEach.

### Refutation pass on findings 1-6 (independent reviewer told to disprove them), each checked by me
| # | Verdict | Occurrence | Recurrence |
|---|---|---|---|
| 1 | SURVIVES, Critical. Wider than recorded: a no-answer PUT also reaches it (`give_up` reads the server while online, and for `'self'` the read says 'ours'). Callers passing the session record: start-talking tour, tour board picker via vocal-flair, board preview overlay via board-copy, the copy flow. | High | Medium-high (no shared helper pins `'self'` when pushing users) |
| 2 | SURVIVES, Medium. Worse than recorded: `utils/persistence.js:3863` gives the GET a 45 s timeout, so up to about 136 s. | Medium | Low |
| 3 | SURVIVES only as PLAUSIBLE, Low: the stale overwrite needs the push; reading the answer without pushing removes it. | Very low | Medium if a push comes back |
| 4 | SURVIVES, Low; escalation PLAUSIBLE: after a sign-out (`services/session.js:923-924`, `store.unloadAll`) and another sign-in, a retry PUT to `/users/self` would carry the old user's preferences under the new token, if an unloaded record still saves. | Low | Medium |
| 5 | SURVIVES (coverage). | n/a | n/a |
| 6 | REFUTED as a defect: the three tests using the timer answer 503 first, so the 40 ms pause always outlasts the 5 ms timer. Kept as hygiene: each test asserts its callback ran. | n/a | n/a |
- New, REFUTED by me: "a 429 retry feeds the classroom throttle". The general throttle is 150 requests per 3 s per
  client (`config/initializers/throttling.rb:85`); the 1 s and 3 s waits mostly fall in a new window.

### Review of the proposal (independent reviewer), each checked by me
1. High, CONFIRMED: "min(remaining budget, 8 s)" is 0 or negative exactly at give-up; 0 becomes 45 s
   (`utils/persistence.js:3863`), a negative timeout sets no timer. Accepted: fixed 8 s, `attempt: 3`.
2. Medium, CONFIRMED: 'other' on the pause path rejects (`home_board.js:116`) without reaching give-up, so A would
   leave this call's board in memory. Accepted: one helper adopts the server's board when memory is still ours, both paths.
3. Medium, PLAUSIBLE: going offline during the read still leads to a save queued offline and reported as done.
   Accepted: one guard before every retry save: not torn down, still ours, online.
4. Medium, PLAUSIBLE: putting the old board back when the outcome is unknown can undo a stored save on the next full
   save. Partly accepted: put back after an error ANSWER (the server most likely did not store it; the case put-back
   exists for); after NO answer with a failed read, leave memory as develop does. The offline test keeps its expectation.
5. Low-Medium, PLAUSIBLE: a listed retry drops other unsaved preference edits from memory when its answer lands.
   Accepted by dropping the listed retry: with no push, the full-save retry sends exactly what memory holds, as a
   manual retry on develop would, so finding 3 is closed without it.
6. Low: after a commit500 success the record stays dirty and its offline copy is not refreshed. Accepted as a
   trade-off: the next save sends the board the server already has; `sync_after_home_change` refreshes the device copy.
7. Low, CONFIRMED: the fake must answer `/users/self`; assert the GET URL and options.
8. Low: assert each timer callback ran.

### Revised design (what is applied)
- `server_state()`: GET `/api/v1/users/<backend_user_id(user)>` with `{timeout: 8000, attempt: 3}`; returns the
  server's board from the answer; never pushes.
- `settle(board)`: when not torn down and memory is still ours, memory becomes the server's board.
- Before every retry save: torn down → reject; newer pick → reject; offline → put back, reject.
- Read failed: after an error answer, put back; after no answer, leave memory.
- My error in this unit: a stray `cat >>` with no input blocked a shell command for 2 minutes and left an empty file;
  stopped, file removed, the log section rewritten with the editor.

### Applied and verified (2026-12-21)
- Red first: 13 new tests; 7 failed on the previous code for the stated reasons (own record resolved as success on
  5xx, 4xx and no answer; read resent 3 times; offline retry reported as done; a newer pick made during the read
  overwritten; old board put back when the outcome was unknown). The other 6 pin behaviour that already held.
- Not red, said plainly: "signed out while the read is out" passes on the old code too. In the test build Ember Data
  refuses the save of an unloaded record, so the cross-account escalation (finding 4) did not reproduce; whether a
  production build behaves the same is unverified. The guard stays (it costs one check).
- `--filter "home board save retry"`: 24/24.
- Falsification (restored from my own copy, `cmp` identical each time): push the answer into the store again → 4
  fail; drop `attempt: 3` → 1; GET to `user.get('id')` → 1; drop the pre-retry guard → 2; put back on every failed
  read → 1; no `settle` → 8.
- Related filter (same as before): 1109 tests, 1106 pass, 3 skip, 0 fail (develop baseline 1085 + 24). A complete run.
- `npm run -s lint:js:ci`: `new=0` (one `&&` inside an assertion split into two assertions).
- Trace to the read: `settle` and `unknown` read `preferences.home_board` after the read resolves or fails and
  before any write to memory; `retry` reads `owner_gone`, `still_ours` and `online` immediately before `attempt()`,
  on both the 'before' and the failed-read paths.
- Untested still: the 20 s default budget (only budget 0 is tested); the waiter itself.

## 2026-12-21: third review (/adversary-review-local, one slice, the applied fixes), each finding checked
- No Critical or High. Clean: the 'self' and supervisee read paths (preferences are serialized only for callers with
  `model`, `lib/json_api/user.rb:58,91-99`, and every caller that can save a home board has it), the read's timeout
  and `attempt`, every memory write guarded, no retry offline, after teardown or over a newer pick.
1. Low-Medium, CONFIRMED by reading, then reproduced by a red test: re-picking the board that is already home in
   another language or level reported a failed save as success (id or key alone said 'ours'). Fixed: `holds_ours`
   also requires the locale and level this call sent, which `process_home_board` stores as sent. Red first (2 new
   tests failed), 26/26 after; mutation back to id/key only → both fail; restored, `cmp` identical.
2. Low, PLAUSIBLE, accepted: after a commit500 with a failed read, the retry sends the same board again (a full
   save, as a manual retry on develop would).
3. Low: the sign-out test cannot fail on the old code (recorded above); production behaviour of an unloaded record's
   save is unverified.
- Related filter: 1111 tests, 1108 pass, 3 skip, 0 fail (develop baseline 1085 + 26). `lint:js:ci`: `new=0`.
- Not done: the canonical `/review-pr` and `/adversary-review` (not runnable here); full Ember suite (CI runs it);
  not committed (Traci batches commits).


## 2026-12-21: F8, the organization home board save (folded into this PR at Traci's request)

### Facts
- (a) Where the left-over request is READ: the next save of the user sends `preferences` whole (nothing strips
  `copy`/`copy_from_org`: grep of `app/frontend/app` finds them only in `utils/edit_manager.js`), and
  `process_home_board` copies whenever `home_board['copy']` arrives from an updater attached to the org
  (`app/models/user.rb`, the `elsif board && non_user_params['updater'] ...` branch). CONFIRMED.
- (b) Shapes after a failed PUT: memory holds this call's request object (unchanged since the set; the level is set
  on the same object), or a newer pick made while the save was out, or the record is torn down. The earlier home
  board: an object or none. CONFIRMED (`utils/edit_manager.js:2683-2716`).
- (c) A copy request is not idempotent: a 500 after the inline shallow clone was stored would make a second clone on
  resend; the full-copy job is deduped (`Progress.schedule` with normalized args) but the inline clone is not.
  CONFIRMED by reading `process_home_board`.

### Proposal
- A (proposed): capture the earlier home board before the set; on a rejected save, if the record is not torn down
  and memory still holds this request object, put the earlier board back. Every failure status alike: after no
  answer the copy may have been stored, but the person was told it failed, and leaving the request would make the
  next save copy again; putting the old board back means the next save restores the old home board, which matches
  the message.
- B (rejected): strip `copy`/`copy_from_org` in serializers/user.js unless the save asks for them. A shared
  serializer change with offline-replay implications (`keep_queued_keys`, `replay_save_options`); larger than the
  defect.
- C (rejected): retry like saveHomeBoard. Not idempotent (c).
- Risk: after no answer with the copy stored, the next full save restores the old home board; the copy stays among
  the person's boards. Unresolved: none.
- Red tests (`tests/unit/utils/org-home-board-library-test.js`, "a failed save"): 503, status 0, and no earlier
  board fail on the old code (memory keeps the request); a newer pick made during the save stays (passes before and
  after; it guards the identity check). Mutation: drop the identity check → the newer-pick test fails.

### Review of the F8 proposal (/adversary-review-local, one slice), each point checked
- No Critical, High or Medium. Confirmed: a plain save resends the left-over request (a listed save only when
  `home_board` is listed); the offline branch resolves (`services/persistence.js:4683-4690`), so the queued copy
  request, the one place it is needed, is untouched; no caller reads `preferences.home_board` on the reject path;
  restoring after a stored-but-unanswered copy matches the error the person saw, and the copy stays in My Boards.
- Low, applied: the request is held in a variable so the identity check compares the same object.
- Low, applied: no net added lines in `utils/edit_manager.js`, so the `.eslint-todo` rows anchored below the edit
  (2813, 2884) still match; no baseline edit.
- Low, applied: a test with a copy level (the level is set on the request object, which is still recognised).

### Applied and verified
- Red first: 4 of the 5 new tests fail on the old code (memory keeps the request); the newer-pick test passes before
  and after. With the fix: "org home board copy" 22/22. Mutation: no identity check → the newer-pick test fails;
  restored, `cmp` identical.
- Related filter: 1116 tests, 1113 pass, 3 skip, 0 fail. `/edit.?manager/i`: 218 tests, 217 pass, 1 skip, 0 fail.
  `lint:js:ci`: `new=0`.
- Trace to the read: the reject handler reads `preferences.home_board` and compares it with the request before
  writing; nothing else on the reject path reads it.
- Setup note: this worktree's `node_modules` was a link to a worktree that has since been removed; replaced with an
  APFS clone of another worktree's install with the same lockfile (`package-lock.json` hash matched).

## 2026-12-22: whole-PR local adversary review (PR #1629, head 35da51ba9)

`/adversary-review-local` on `origin/develop...HEAD`, two slices (the retry in `utils/home_board.js`; F8 in
`utils/edit_manager.js` plus the merge). Local substitute only: the canonical `/review-pr` and `/adversary-review`
did not run. Each finding re-checked against the code by the orchestrating session.

| # | Severity (mine) | Finding | Label | Action |
|---|---|---|---|---|
| R1 | Medium | On a read that finds 'ours' (pause path and `give_up`), the call resolves without setting memory; `settle` returns early on 'ours'. If memory was replaced by unchanged server data meanwhile (the copy flow's `user.reload()` 100 ms after the job ends, `utils/edit_manager.js` progress handler, while the PUT is still in flight), the caller reports success with memory on the OLD board, and the next save of the user sends OLD back. | Code path CONFIRMED (`home_board.js` settle / after_failure / give_up); that a reload during an in-flight save replaces `preferences` is PLAUSIBLE | Fix: on 'ours', set memory to the server's board when `still_ours()` |
| R2 | Low-Medium | A newer pick on the same device that is the earlier board (a mis-tap undone during the 1 s or 3 s pause) passes `still_ours()` (`same_board(current, before)`), so the retry overwrites it with the failed pick. | CONFIRMED in code; occurrence PLAUSIBLE | Fix for the same device: each call records itself as the user's latest home board save, and a call that is no longer the latest stops. Another device setting OLD back is indistinguishable from a save that never landed: record as a limit |
| R3 | Low | The 20 s budget is checked before the pause only, so a retry can start after 20 s (worst case about 73 s against about 36 s on develop). The module comment overstates the limit. | CONFIRMED (`after_failure`) | Fix: check the budget again in `retry()` before the save |
| R4 | Low | After a no-answer failure memory keeps the failed pick by design; the next call then takes it as `before`. | CONFIRMED in code | Record; narrow |
| R5 | Low | `board-copy.js` checks cancel only before calling `saveHomeBoard`; the retry window widens that. | PRE-EXISTING, widened | Record |
| O1 | Low | Org no-answer: if the server did copy, the restored old board is sent on the next save; a running job can still switch to the copy later. No board deleted; not worse than develop. | CONFIRMED (`user.rb:4343`, `:4500`) | Accept as the recorded trade-off |
| O2 | Low | The org "copy level" test stubs the nested set it relies on, so it cannot catch a change in object identity. Ember's nested set mutates in place, so the code is right. | CONFIRMED | Record |

No Critical or High finding. Merge checked: `git diff 648f2acb5 35da51ba9 -- edit_manager.js home_board.js` is empty;
`develop`'s `utils/persistence.js` changes do not touch `ajax`; `edit_manager.js` is 3130 lines on branch and develop.

### 2026-12-29: proposal for R1 to R3 (Codex connector review on 12-22 raised R1 and R3 independently, both P2)

Facts (re-read at 2c983062b; the 12-22 develop merge did not touch persistence, extras, home_board or edit_manager):
- (a) Where memory is read after the call: callers read `user.get('preferences.home_board')` only through the next
  `user.save()` (the whole `preferences` raw attr is serialized), CONFIRMED by the 12-22 caller sweep (assign-vocal-flair-home,
  board-copy, edit_manager ~2755, tours/start_talking, trial-bar). `settle` returns early on 'ours'
  (`home_board.js` settle), and the pause path's 'ours' branch returns `user` without settling: CONFIRMED.
- (b) Shapes memory can hold at an 'ours' read: `prefs` (untouched), unchanged server data (`same_board(before)`,
  a reload; the test "a reload during the pause" models it), nothing (no earlier board), or a newer pick (fails
  `still_ours`). Only the first is right as it stands.
- (c) The copy flow's reload: `edit_manager.js` progress handler runs `user.reload()` 100 ms after the job finishes,
  and `done_callback` (which calls saveHomeBoard) runs in the same tick: CONFIRMED (read 12-22). That the reload's
  answer replaces `preferences` while the PUT is in flight: ASSUMED (Ember Data in-flight handling of an attr that the
  nested set did not dirty). The R1 fix does not depend on it: it only acts when memory is not `prefs`.

R1 (resolve leaves memory on the old board). Candidates:
- A: on 'ours', set memory to the server's board when `still_ours()` and memory is not `prefs` (settle, minus its
  'ours' early return, guarded by `!== prefs`); used in both places that resolve on 'ours'.
- B: on 'ours', always set memory to the server's board. Rejected: replaces an untouched `prefs` for no gain.
Mutation: restore the 'ours' early return in settle; the two new tests must fail.

R2 (a newer pick of the earlier board, on the same device, is overwritten). Candidates:
- A: each call records itself as the user's latest home board save (module WeakMap keyed by the record); `still_ours`
  also requires this call to be the latest. A reload is not a call, so "a reload during the pause" keeps passing.
- B: tell reload from re-pick by object identity (memory `=== before`). Rejected: a reload replaces the object, so it
  would stop the retry the reload test protects.
- Not covered by either: a pick of the earlier board on ANOTHER device, or a language-only change there. The server
  then holds the earlier board, which a read cannot tell apart from a save that never landed. Recorded limit.
Mutation: drop the latest-call check; the new test must fail.

R3 (a retry can start after the budget). Candidates:
- A: check the budget again in `retry()` before the save. When it is spent, use the read just made rather than read
  again: settle to the server's board and reject; if that read failed, `unknown(err)`. No second write, no third read.
- B: check it and call `give_up` (one more read, up to 8 s). Rejected: lengthens the very wait the finding is about.
Mutation: remove the new check; the new test must fail.

Risks: R2's latest-call rule makes an earlier call reject as soon as a newer one starts, even for the same board; its
caller shows its failure message while the newer call carries on (develop rejected that call too). Open question:
none of the six callers compares `preferences.home_board` by identity after the call (to be re-checked by the review).

### 2026-12-29: proposal review, applied and verified

Independent review of the findings and the proposal (refute-first). Each point re-checked here.
- R1: real, likelihood Low. CONFIRMED: Ember Data 5.3 `Model.reload` has no in-flight check, and the cache upsert
  replaces `remoteAttrs` (`node_modules/@ember-data/json-api/dist/index.js` ~3011); a nested set never dirties
  `preferences`. Fix applied as option B, since no caller compares memory by identity after the call: `settle` now
  writes on 'ours' as well, and the pause path settles before resolving. The review's narrowing point is moot with B
  (the `!== prefs` guard was not added). Review addition applied: `still_ours` also accepts `holds_ours(current)`, a
  reload that answered after the commit and already shows this pick (it rejected before).
- R2: real, likelihood Very Low. NOT FIXED, recorded as a limit. Eight places write the home board into memory
  directly (`grep set('preferences.home_board'`: set-as-home component and controller, application.js, edit_manager,
  board-selection-tool, external-device component and modal); only the saveHomeBoard callers would be seen by the
  proposed latest-call rule, and those run behind busy states where the re-pick cannot happen. Covering the class
  means touching seven files for a Very Low case. Its red test (written this session, never committed) was withdrawn
  with the fix.
- R3: real, likelihood Low. Fix A applied: `retry()` checks the budget before the save and, when spent, settles to the
  pause read and rejects, or `unknown(err)` if that read failed. No third read. Module comment corrected.
- Recorded, not fixed (review Q5): on the plain success path, a copy-flow reload that reads before the PUT commits but
  answers after its 200 puts the old board back in memory. Same code on develop; the fix belongs in the copy flow
  (reload after its home board save settles). PLAUSIBLE, Low.

Verified: red on the unchanged code, 5 of 31 fail for the predicted reasons (two leave memory on OLD; the
reload-shows-it case rejects; two retry past the budget). Green 31/31. Mutations, each restored and `cmp`-checked:
settle skips 'ours' -> 2 fail; no `holds_ours` in still_ours -> 1; no budget check in retry -> 2. Related filter
(`/home|board|edit manager|trial|start talking|vocal flair|persistence|user/i`): 3469 tests, 3448 pass, 17 skip,
4 todo, 0 fail. `lint:js:ci`: new=0.
