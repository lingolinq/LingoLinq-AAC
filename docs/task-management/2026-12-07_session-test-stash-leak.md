# 2026-12-07: session-test flake, "check_token accepts the answer ... after another tab signed in"

Branch: `traci/test/session-test-stash-leak` (from `origin/develop` 0c67c55ee). Status: fix implemented, uncommitted
(Traci chose option 1: the harness waits for the boot's logout; the proposal passed adversarial review with changes,
applied below). The first plan (clear leaked localStorage keys in the harness) was falsified by the probe below.
`file:line` citations into `app/services/session.js` are as on develop 0c67c55ee (the fix adds three lines after :575).

Scratchpad for every log and build named here:
`/private/tmp/claude-501/-Users-traciday-Documents-GitHub-lingolinq-LingoLinq-AAC/c338a6be-4936-4879-8fc0-20b750356ee0/scratchpad/`.

## Symptom

`tests/utils/session-test.js:841` "accepts the answer for the token this tab is sending after another tab
signed in" failed once in about 60 runs of CI's main Ember shard (`pool=exclude&timingStrict=1`):
`actual: null, expected: b_user` (assertion at `session-test.js:859`).

## Diagnosis

- CONFIRMED (`app/instance-initializers/session.js:21`): every owner boot calls `session.restore()`.
- CONFIRMED (`app/services/session.js:564-600`): with no stored token, no logout-landing flag (`_logout_landing`, set in
  `init()` at `session.js:34-40` from `localStorage.lingolinq_just_logged_out`) and no `_replacing_session`, restore takes
  the "session lost" path: with no proof of a login, `this.stashes.get_db_id(capabilities).then(...)` (:589) then
  `do_it()` (:576) then `invalidate()` (:583).
- CONFIRMED (`session.js:829-895`): `invalidate()` calls `stashes.flush()` (:870) and only after its promise settles runs
  the clear that sets `user_name` (:891), `access_token`, `isAuthenticated`, `user_id` to null. In testing the inner
  `later` is synchronous.
- CONFIRMED (`app/services/stashes.js:191-244`): `flush()` waits on an IndexedDB write (`storage_store` id `stash`)
  whenever the module-level `stash_capabilities.dbman` is set (`db_connect`, `stashes.js:165`), bounded by a 1.5 s
  run-loop backstop (:241-243, "failed to flush stash").
- CONFIRMED (`tests/helpers/jasmine.js:242`): jasmine-style modules boot with `setupTest(hooks, { bootTimersEarly: false })`,
  so the backstop is not run early; the clear lands whenever the real IndexedDB write settles. With the default
  `bootTimersEarly: true` (`tests/helpers/index.js:125-130`) the boot timers run before the body, and the backstop ends
  the flush during setup (seen as `failed to flush stash` in `leak-red-variant-skippending_1_timingStrict_1.log`).
- CONFIRMED against the CI logs: the harness stubs `session.reload` in its jasmine `beforeEach`
  (`tests/helpers/ember_helper.js:675`). The passing CI run logs `would have redirected off the page` (real `reload`,
  `session.js:637`) in the test: the chain ended during boot. The failing run does not: it ended in the body.

### The localStorage leak is not the cause

- CONFIRMED: the test at `session-test.js:817` leaves `lingolinqStash-auth_settings = '{}'` (`_tear_down_dead_session`,
  `session.js:723-746`; its `invalidate` is stubbed). That only makes the next boot's invalidate a full one
  (`session.js:837`), which adds `evaluation.purge_for_logout()` (:844). PLAUSIBLE, not measured: that extra IndexedDB
  work widens the window.
- FALSIFIED as the cause: under the hold probe the test fails with both keys cleared before its boot, and alone.
- CONFIRMED: a leaked `lingolinq_just_logged_out='1'` suppresses the next boot's logout (passes under the hold when
  seeded). Session-module survey (`probe-session-module-survey.log`): 49 boots; 42 with no leaked state still called
  invalidate; 7 booted with the flag, 5 of them called none.

### Deterministic repro (temporary probe, reverted)

Probe kept outside the repo: `zz-session-leak-probe-test.js.saved` in the scratchpad. Filter
`/still logs out when another tab cleared|accepts the answer for the token this tab is sending/i`, `timingStrict=1`:

| Variant | Result | Log |
|---|---|---|
| hold | target fails 5 of 5, `null` | `probe-hold-pair-run2.log` ... `run5.log`, `probe-pair-probehold_1_timingStrict_1.log` |
| hold, target alone | fails | `probe-target-alone-hold.log` |
| hold, leaked keys cleared before boot | still fails | `probe-hold-clear-pair-run1.log`, `probe-pair-probehold_1_probeclear_1_timingStrict_1.log` |
| hold, keys cleared, logout flag seeded | passes | `probe-pair-probehold_1_probeclear_1_probeseed_1_timingStrict_1.log` |
| no hold | passes | `probe-pair-timingStrict_1.log` |

The null write's stack maps to invalidate's clear (`set('user_name', null)`, built `frontend.js:185414` in the `later`
at :185403 inside `flushed.then`), the invalidate call to restore's `do_it` (:185105) from `get_db_id().then` (:185122).

## Fact sheet

### (a) Where is the value read, and who reads what `invalidate()` / `restore()` return

The flaky value is `session.user_name`, read by the test at `session-test.js:859`; it is written null by invalidate's
deferred clear (`session.js:891`). The fix changes return values, so every caller is listed. Grep:
`grep -rn "\.invalidate(\|\.restore(" app` plus `utils/session.js` (a Proxy that forwards calls to the live service).

`invalidate()` today returns `undefined` (no `return` in `session.js:829-982`). Every app caller discards it:

| Call site | Use of return value |
|---|---|
| `components/eval-status.js:147` | statement inside a `runLater` callback; discarded |
| `components/confirm-delete-user.js:89` | statement inside a `runLater` callback; discarded |
| `components/force-logout.js:41` | statement in an action; discarded |
| `controllers/force-logout.js:8` | statement in an action; discarded |
| `controllers/application.js:689`, `:691` | statements in `invalidateSession`; discarded (:688, :690 only `typeof`-check it) |
| `controllers/modals/confirm-delete-user.js:53` | statement inside a `runLater`; discarded |
| `controllers/modals/eval-status.js:99` | statement inside a `runLater`; discarded |
| `services/session.js:583` | `do_it`, statement; discarded (`do_it` returns nothing) |
| `services/session.js:792` | `force_logout` no-modal branch, statement; discarded (`force_logout` returns nothing) |
| `services/session.js:802` | `force_logout` else branch, statement; discarded |
| `services/session.js:989` | `sign_out`, statement, then `return RSVP.resolve()`; discarded |
| `services/session.js:1001` | `sign_out`'s `done`, statement, then `resolve()`; discarded |

CONFIRMED (each line read): no app caller uses the return value, and no template references `invalidate` (the only
template action is `invalidateSession`). Test callers (`session-test.js:539, 572, 1130`,
`tests/services/session-spa-transition-test.js:107-208`) are statements too. Tests that stub `invalidate` return
`undefined` from the stub; those stubs are installed after boot (in bodies and befores), so they cannot replace the
boot's call. Returning a promise therefore changes no caller's behaviour.

Unhandled-rejection visibility (CONFIRMED by reading the chain, `session.js:870-981`): today the chain
`flushed.then(null, ...).then(fn)` is built and dropped; if `fn` throws, RSVP reports that rejection globally. Returning
it, or keeping it on the service, adds no handler, so it is still reported, unless someone calls `.then`/`await` on it,
which only the harness will do (and the harness must let a rejection fail the test, not swallow it).

`restore()` returns `store_data` and its callers DO use it (`components/masquerade.js:60`, `controllers/organization.js:248`,
`controllers/application.js:1128`, `controllers/modals/masquerade.js:29`, `services/session.js:622`); others discard it
(`instance-initializers/session.js:21`, `routes/application.js:70, 77`, `initializers/defer_readiness.js:11`,
`utils/persistence.js:3922, 4040`, `services/persistence.js:3904`, `components/login-form.js:147, 867`). So restore's
return value must NOT change; the boot's logout promise is kept on the service instead.

### (b) Every shape of the boot state

Writers named for each. "Logout" means restore starts one.

1. Stashes disabled (localStorage write failed, `stashes.js:84-87`): restore returns `{}` at `session.js:514`; no logout.
2. Stored token present (writers: `session.persist`, `confirm_authentication`, tests that seed a login): no logout.
3. No token, `lingolinq_just_logged_out` present at `init` (writer: a full invalidate, `session.js:862`; consumed by
   `init`, `session.js:36-38`): `_logout_landing` true, no logout.
4. No token, `_replacing_session` true (writer: `session.js:621`, the override path; false at boot): no logout.
5. No token, stored settings with keys but no token (proof): `do_it()` runs synchronously (:586) into `force_logout`
   (:775). With `modal.route` null (:778) it tears down and calls `invalidate(true, ...)` (async flush and clear, same race);
   with a route it opens the force-logout modal and tears down synchronously (no flush). At boot `modal.route` is whatever
   the previous test left (`ember_helper.js:711` sets it per jasmine test, after boot). PLAUSIBLE, not observed at boot
   in the survey (no boot had a stored login with keys).
6. No token, nothing stored or `'{}'` (no proof): async `get_db_id(...).then` (:589). It returns early if a token
   arrived meanwhile (:595-596); otherwise `do_it` with `db_id` as proof: `authDBID` cookie, `fs_user_name`, or the
   installed-app file lookup (`stashes.js:352-396`). With no proof, `invalidate()`: full when there is a `currentUser`,
   any stored `auth_settings` (`'{}'` counts) or the fallback (:837), otherwise not full. Both flush and clear. This is
   the observed shape (42 of 49 boots in the survey).

### (c) Cross-file claims checked

- CONFIRMED: QUnit runs a module's `beforeEach` hooks in registration order, so a hook registered by the `setupTest`
  wrapper after `upstreamSetupTest` runs after boot (existing reliance: `tests/helpers/index.js:116-130` comment and
  `tests/unit/helpers/boot-timers-test.js` "Register BEFORE the setup call").
- CONFIRMED: jasmine-style modules call the `setupTest` wrapper (`jasmine.js:242`); their own `beforeEach` callbacks
  (including `ember_helper.js`'s global one, imported from `./jasmine`, `ember_helper.js:7-19`) run inside `test_wrap`'s
  synchronous `emberRun` (`jasmine.js:101-104`, `async_test_wrap` :41-45), after all QUnit hooks.
- CONFIRMED: the session service is created during boot and owns the logout: probe logs `[probe] boot test=...` from the
  service's `init` and the `invalidate` call before the body.
- ASSUMED, not load-bearing: `initializers/defer_readiness.js:11` runs once per Application, not per test.

## Proposal

### Candidate 1 (recommended): invalidate returns its chain; restore keeps the boot's logout on the service

- `services/session.js`:
  - `invalidate`: `return` the existing chain (`flushed.then(null, ...).then(...)`, :871). No other change.
  - `force_logout`: `return` the `invalidate(...)` result in the two branches that call it (:792, :802); the modal
    branch returns nothing.
  - `restore`: in the lost-session branch, keep the promise on the service, for example `this.restore_logout =` the
    `get_db_id(...).then(...)` chain with its callback returning `do_it()`, and `do_it` returning the
    `force_logout`/`invalidate` result; the synchronous-proof branch keeps `do_it()`'s result the same way. Restore's
    own return value is unchanged.
- `tests/helpers/index.js`: one shared helper, say `waitForBootLogout(owner)`, that reads
  `owner.lookup('service:session').restore_logout` and awaits it when it is a thenable, letting a rejection fail the
  hook. Where it runs:
  - `setupTest` wrapper: a `hooks.beforeEach` right after the `primeAllServices` hook (:116-120) and BEFORE the
    `runBootTimersNow` hook (:125-130), so it runs after boot and before the test body, for jasmine-style and plain
    QUnit modules alike.
  - `setupRenderingTest`: a `hooks.beforeEach` BETWEEN `upstreamSetupTest(hooks, options)` (:39) and the
    `runBootTimersNow` hook (:40-42), so before `setupRenderingContext`.

  Not in
  `ember_helper.js`'s `beforeEach` or `jasmine.js`'s `test_wrap`: those run in a synchronous `emberRun` that the file
  deliberately keeps non-async (`jasmine.js:81-82`), and they do not cover plain QUnit modules.
- Bound: the wait cannot exceed the flush's own 1.5 s backstop (`stashes.js:241-243`) plus the clear; a promise that
  never settles would hit QUnit's test timeout and fail, not pass.
- Trade-off: a small app change (two `return`s and one stored promise) for an exact handle. Production behaviour is
  unchanged (fact (a)).

### Candidate 2: a settled marker

- `services/session.js`: restore sets `restore_logout_pending = true` before starting the logout; the end of the chain
  (both fulfilment and rejection) sets it false. Harness: `waitUntil(() => !session.restore_logout_pending)` with a bound,
  failing the test on timeout.
- Risks: invalidate must learn it was started by restore, or the marker is cleared in two places (tangles the clear with
  bookkeeping); a missed path leaves it true forever (a hang to a bound); a poll (`waitUntil`) is closer to the "no new
  pauses" pattern the rules forbid (`.claude/rules/testing-frontend.md` section 5) than awaiting the work's own promise;
  `waitUntil`'s timeout is nominal poll time (learnings 2026-12-01). Rejected in favour of 1.

### Simplest alternative considered and rejected

- Harness only, no app change: capture the `stashes.flush()` promise created during boot and wait one tick past it.
  Rejected: it guesses where the chain ends (the clear is two `.then`s later) and breaks silently if invalidate's chain
  changes. Clearing leaked localStorage keys: falsified above, and clearing the flag would make more boots race.

### Risks

- Tests that today pass only because the boot's clear lands in their body (for example one expecting `user_name` null
  without setting it) still pass: the clear now lands before the body. Tests whose stubs used to shape the late chain
  (the `reload` stub at `ember_helper.js:675`, `get_object` stubs in bodies) no longer touch it: the boot's full logout
  calls the real `reload`, which in testing only logs `would have redirected off the page` (`session.js:636-637`).
  Not verified across the suite: a full-order run of both shards against a develop baseline is required.
- The boot's chain now finishes before `ember_helper.js`'s `beforeEach` runs `resetStashesForTest` (:670) instead of
  after; order of stash resets changes. Needs the same full-order run.
- Time: each jasmine-module test waits for its boot's real IndexedDB write (normally milliseconds). Measure the shard
  time against the develop baseline.

### Not covered by the fix

- The files that call ember-qunit's own `setupTest`/`setupRenderingTest` instead of the wrapper (10 on develop:
  `tests/unit/utils/button-list-select-test.js`, the six `tests/unit/utils/tours/*-test.js`,
  `tests/unit/helpers/boot-timers-test.js` (on purpose), `tests/unit/services/app-state-record-location-test.js`,
  `tests/components/confirm-board-dialogs-test.js`). Their boots still log out unawaited.
- Application tests (`setupApplicationTest`, 8 files): `restore()` runs up to three times per visit there (instance
  initializer, `routes/application.js:70`, and again 150 ms later at :77), so one stored promise is not "the" boot logout.

### Known unfixed defect of the same class (production, not only tests)

The mechanism is app behaviour, not a test artefact: any `restore()` with no token starts a logout whose clear runs late
and does not check whether someone signed in meanwhile.

- The sign-in form calls `this.session.restore(true)` on setup when there is no token (`components/login-form.js:147`).
  That reaches the lost-session `invalidate()` (`session.js:583`), whose deferred clear (`session.js:887-895`) runs after
  `stashes.flush()` and, outside tests, a further `runLater` delay. If a sign-in completes inside that window,
  `login_success` has already set `isAuthenticated`, `access_token`, `user_name` and `user_id`
  (`login-form.js:759-765`; :747-750 on the "trust this device" path, `reload` false), and the clear sets them back to null/false.
- Occurrence: rare. The sign-in must complete inside the flush window, which is plausible only with slow IndexedDB on
  old devices plus fast autofill. What happens after that once `login_success`'s own wait chain runs
  (`login-form.js:852` onward: `stashes.flush(null, 'auth_')`, then `setup`, then it re-reads `auth_settings`) is
  unverified.
- Recurrence: likely to persist. The clear has no "signed in since" check (compare `get_db_id().then`'s
  `stored_now.access_token` check at `session.js:595-596`, which guards only the start of the logout, not its clear).
- Not fixed here; this branch only makes tests wait for the boot's logout.

Also pre-existing, unrelated to the flake: `session.js:575` reads `window.kvstash.user_name`, while the stashes service
reads `window.kvstash.values.user_name` (`stashes.js:381`). One of the two is the wrong path; not investigated.

### Unresolved questions

- Should `setupApplicationTest` get the wait too? Application tests call `restore()` again from
  `routes/application.js:70, 77` (one 150 ms later); the stored promise would be overwritten. Proposed: out of scope.
- Shape 5 (force-logout modal opened at boot against the previous test's `modal.route`) is not proven unreachable;
  the harness wait does not change it (no promise in that branch).

### The test and the mutation that must make it fail

- New test (no existing test touched): `app/frontend/tests/unit/helpers/boot-logout-settled-test.js`.
  - Pins the boot state: removes the two localStorage keys before boot and puts back exactly what was there after.
  - Holds the boot's `stash` IndexedDB write for 1000 ms (below the flush's 1.5 s backstop, so a short fixed pause
    cannot pass it). The hold wraps whatever the stashes module's `stash_capabilities` slot already holds, read without
    side effects by running the service's `db_persist` on the prototype with the write intercepted, and the afterEach
    puts the slot back to exactly that value (null included), so the test cannot switch later tests onto IndexedDB writes.
  - Boots like the jasmine modules (`bootTimersEarly: false`).
  - At the START of the body asserts the boot's logout already finished (`user_name === null`,
    `isAuthenticated === false`; before the clear `user_name` is `undefined`), then sets `user_name = 'b_user'`, waits
    for the held write, and asserts it is still `b_user`. A first assertion checks the hold engaged (no vacuous pass).
- Red on current code, 3 of 3, for the intended reason (message "the boot's logout had cleared user_name before the
  body", actual `undefined`): `leak-red-v3-run1.log` ... `run3.log`. The earlier version (300 ms hold, end-of-body
  assertion only) was red 5 of 5 with `actual: null, expected: b_user`: `leak-red-v2-run1.log` ... `run5.log`.
- Green when a harness wait is simulated (a temporary `beforeEach` after setup waiting for the held write; reverted, file
  verified identical to the red version with `cmp`): 3 of 3, `leak-red-simwait-run1.log` ... `run3.log`.
- An earlier draft asserted the IndexedDB write itself had finished before the body; that failed for the wrong reason
  (with `bootTimersEarly: true` the backstop ends the flush while the write is still pending, and the logout is already
  done), so it was replaced: `leak-red-run1.log` ... `run3.log`, `leak-red-variant-*.log`.
- Mutation after the fix lands: remove the harness wait (or the `return` in `invalidate`) and the new test must go red.
  The original flake's guard is the hold probe above against `session-test.js:841`.
- `npx eslint` on the new file: clean.

### Files and functions the fix will change

- `app/frontend/app/services/session.js`: `invalidate` (return the chain), `force_logout` (return the invalidate result),
  `restore` (keep the lost-session promise on the service; `do_it` returns its result).
- `app/frontend/tests/helpers/index.js`: new shared `waitForBootLogout(owner)`; a `hooks.beforeEach` using it in
  `setupTest` (after the `primeAllServices` hook) and in `setupRenderingTest`.
- Possibly `app/frontend/.eslint-todo` row shifts in `session.js` (check with `npm run lint:js:ci`; never re-baseline).

### Verification (after the fix)

- New test green on the fix, 3 of 3: `leak-fix-newtest-run1.log` ... `run3.log` (build `leak-fix-dist`).
- Mutation: `services/session.js` reverted to develop, harness change kept: red, "the boot's logout had cleared user_name
  before the body": `leak-mut-newtest.log` (build `leak-mut-dist`; file restored and `cmp`-checked).
- Original flake: the hold probe against `session-test.js:841` (probe copied in for the build only, then removed) is
  green 3 of 3 on the fix: `leak-fix-probe-hold-run1.log` ... `run3.log`. That test now takes about 1.6 s: the probe holds
  the write until the body's answer, so the harness wait ends on the flush's 1.5 s backstop instead.
- Session and stashes modules, `/^(session|stashes)[: ]/i`, `timingStrict=1`: 85 of 85 on develop and on the fix
  (`modules-leak-dist.log`, `modules-leak-fix-dist.log`).
- Full shards: see "Baseline" below.

## Baseline

Same machine, one run at a time, nothing else running; `npx ember test --path <build> --query "pool=<p>&timingStrict=1"`.
Builds: `leak-dist` (develop 0c67c55ee, unchanged) and `leak-fix-dist` (the fix plus the new test). All four runs
completed (`[SHARD] selected` equals `# tests`; selected over both pools equals registered: 3730 + 1836 = 5566 on develop,
3731 + 1836 = 5567 on the fix, the extra one being the new test).

| Shard | Build | tests | pass | skip | todo | fail | wall time | Log |
|---|---|---|---|---|---|---|---|---|
| `pool=exclude` (main) | develop | 3730 | 3700 | 30 | 0 | 0 | 512 s | `shard-exclude-leak-dist.log` |
| `pool=exclude` (main) | fix | 3731 | 3701 | 30 | 0 | 0 | 529 s | `shard-exclude-leak-fix-dist.log` |
| `pool=include` | develop | 1836 | 1824 | 7 | 5 | 0 | 235 s | `shard-include-leak-dist.log` |
| `pool=include` | fix | 1836 | 1824 | 7 | 5 | 0 | 242 s | `shard-include-leak-fix-dist.log` |

- No failing tests in any run, so the failing-name sets are equal (both empty).
- Late-work markers are identical between develop and the fix (main: `[queued-fetch]` 3, `[owner-gone]` 11,
  `would have redirected` 3, `[late-read]` 0, `[RETRY]` 0; include: `[owner-gone]` 1, others 0).
- Wall time: +17 s (+3.3 %) on main, of which about 1 s is the new test's hold; +7 s (+3.0 %) on include. One run each,
  so this is within what one run can show; not separated from run-to-run noise.
- `npm run lint:js:ci`: OK, `new=0` (`leak-lint-js-ci.log`). The two baselined `session.js` rows (:218, :334) are above
  every edit, so no row shifted.

## Not verified

- The flake itself in CI (1 in about 60): only the deterministic hold probe and the new test show it is gone.
- The 10 files on ember-qunit's own setup and the application tests (see "Not covered by the fix").
- The production sign-in race (see "Known unfixed defect"), and its after-effect.
- Run-to-run variance of the shard wall time.

## Dual review (round 1)

The change touches session code, so it got a senior-dev pass (`commands/review-pr.md`) and an adversary pass
(`agents/adversary.md`) in parallel, after the PII preflight (exit 0). Both reviewed
`REVIEWED=working tree vs origin/develop (08317f4bf3efe815769700383f575902e04efea4), HEAD 0c67c55eed5c0546c2969a8652eb8f962a698dfd, in /Users/traciday/Documents/GitHub/lingolinq/LingoLinq-AAC-session-leak`.
Verdicts: senior-dev "approve with follow-ups", adversary "ship with follow-ups". Nothing Critical or High; nothing
blocks. Each finding was checked against the code before acting, and rated for occurrence (how likely users or CI hit
it) and recurrence (how likely it comes back).

- **Fixed: two new comments overstated what the returned promise covers.** Outside tests `later` is `runLater`
  (`session.js:878`), so `invalidate`'s returned chain, and `restore_logout`, settle before the clear runs. Both
  comments now say the clear is included only in tests. Occurrence rare (no caller awaits it); recurrence occasional
  (the old wording invited `await session.invalidate()`). `lint:js:ci` still `new=0`.
- **Recorded: the production sign-in race** (both passes; see "Known unfixed defect"). Occurrence rare, recurrence
  likely. Queued as the next item after these fixes; needs its own fix proposal and dual review.
- **Recorded: application tests and the 10 files on ember-qunit's own setup get no wait** (senior-dev). Occurrence
  occasional, recurrence likely (nothing steers new tests to the wrapper). Already under "Not covered by the fix".
- **Recorded: the wait sits before `runBootTimersNow`, so a slow IndexedDB write costs real time** (both passes, up to
  ~1.5 s per test). Occurrence occasional on slow runners, recurrence likely every run. Slower but correct, so not
  changed: measure across several CI runs first; moving the wait after `runBootTimersNow` for the default path is the
  option if the cost is real.
- **Recorded: the `force_logout` return path has no test** (adversary). Occurrence rare (no such boot seen in the
  survey), recurrence rare.
- **Recorded: when the stash slot was empty, the new test's hold falls back to `capabilities`, and its flush writes an
  empty `stash` record to the real IndexedDB** (adversary, PLAUSIBLE). The slot itself is restored; the full-shard
  baseline shows no fallout. Occurrence rare, recurrence rare.
