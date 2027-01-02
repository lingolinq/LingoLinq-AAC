# 2026-12-29: Visual Scenes launch test fails in full-order runs

Branch `traci/fix/visual-scenes-modal-leak` from `origin/develop` 652fbf29c.

## Symptom

Full `ember test` on develop: 1 failure, "Integration | Visual Scenes launch: sidebar Help speaks
literally and flags independently gate sidebar and board launches" (`Element #activity-viewer-title
should exist`). Passes alone. Reproduces with `--filter "Integration"` (442 tests, 1 fail).

## Evidence (CONFIRMED, one run, `--filter "Integration" --query leakfields=1`)

- A temporary log line in the failing test (removed afterwards, never committed) printed, just before
  the scene launch: `speak_mode: true, vs_flag: true, is_open: true, last_template: null,
  component_tpl: "modals/big-button", svc_open: false`. So of the four guards in
  `app-state.open_visual_scene` (app/services/app-state.js:5557: speak mode, flag, `modal.is_open()`,
  bundled scene) the one that refused is `modal.is_open()`, true only through the stale
  `_component_based_template` (app/utils/modal.js:243-246) while the modal service had nothing open.
- The field survey shows the whole life of that value in the run:
  `null -> "modals/big-button"` in "big-button nested open: utils/modal (the path share_via uses)
  reaches the service", and no change after that until the Visual Scenes test.
- tests/integration/big-button-nested-open-test.js (at 652fbf29c; #1686 later added a `beforeEach` that saves state and an `afterEach` that restores it) cleared utils/modal state in `beforeEach` only;
  its last three tests open dialogs through utils/modal (the first three call the service directly)
  and never close them, so the last one stays flagged for
  the next module. The Visual Scenes module has no reset of its own, so it is where it shows.
- The harness reset (`setupModalTestHarness`/`teardownModalTestHarness`,
  tests/helpers/ember_helper.js:969-998) runs from the jasmine shim's root hooks
  (ember_helper.js:596, tests/helpers/jasmine.js:442), so only for jasmine-style `describe`/`it`
  tests that `isModalTestModule` (:923) marks (module `modal`, or a test name starting `modal ` /
  `modal-`); `QUnit.module` / `setupRenderingTest` modules get none. (Corrected after review: this
  first said "only for modules named `modal`".)
- Not an app defect: in the app a dialog opened through utils/modal closes through the service,
  which clears the flag (services/modal.js `_clearOpenedThroughUtils`, 2026-12-15 fix).

## Fix

**Update after merging develop (a0080f478):** #1686 (`8535381ed`, merged 2026-12-29 from another
session, same diagnosis: `docs/task-management/2026-12-29_modal-state-leak-between-tests.md`) fixed the
big-button module on develop with an `afterEach` that closes the modal, restores the shared object and
asserts `modalUtil.is_open()` is false. That supersedes the module change below, so this branch dropped
it (kept as `scratchpad/my-bigbutton-fix.patch`, not in the PR) and contributes only the harness-wide
reset and its docs. The module-change record below is history.


`afterEach` in the big-button module puts back exactly what each test found in the utils/modal
fields it writes (descriptor restore, delete when absent; testing-frontend.md section 5), including
`route`, which `setup(fakeRoute)` would otherwise leave on a torn-down owner. No app code, no
assertion, no other test changed.

## Verification

All at 652fbf29c plus this change, Node 22.24.0, the worktree's own `npm ci` (not a link to
another checkout's node_modules):

- Before: `--filter "Integration"`: 442 tests, 1 fail (the Visual Scenes test).
- After, same run: 442 tests, 441 pass, 1 todo, 0 fail; `_component_based_template` never leaves the
  big-button module as 'modals/big-button'.
- Full order, both CI shard shapes, timing-strict: `pool=include`: 2350 tests, 2338 pass, 7 skip,
  5 todo, 0 fail; `pool=exclude`: 4195 tests, 4165 pass, 30 skip, 0 fail.
- `lint:js:ci`: new=0.

## Same class: harness-wide reset (added on Traci's instruction, 2026-12-29)

The full-order survey showed two more tests leaving a utils/modal dialog flag set with no victim yet
(`last_template = 'importing-boards'` after a boardGrabber test in pool=include;
`_component_based_template = 'modals/focus-words'` after a focus-words Article 50 gate test in
pool=exclude, cleared only by the batch-recording module's own reset). Fixing callers one by one
leaves the next one open, so the class is closed in the harness:

- (Superseded 2026-12-31: the reset alone hid leaks; see "Leaks fixed at the source" below.)
- `tests/helpers/modal-leftovers.js` registers a global `afterEach` and `beforeEach` that clear the
  fields utils/modal reads to decide a dialog is open or pending (`last_template`,
  `_component_based_template`, `last_promise`, `last_any_template`, `resume_scanning`), touching only
  fields that are set, dropping (not resolving) a stale promise, and logging a `[stale-dialog]` line
  naming the test that left it (or, before a test, that late work set it between tests).
- Imported in `tests/test-helper.js` BEFORE the leak check: QUnit runs global afterEach hooks after
  module hooks in reverse registration order (qunit.js `hooks()` and `runTest`), so the reset runs
  after the field survey has seen the leak, and its beforeEach runs before the survey's snapshot.
  ES imports are hoisted, so the helper registers itself on import; hook calls in test-helper.js's
  body would have registered after the leak check.
- `tests/unit/helpers/modal-leftovers-test.js` pins both registrations, their order against the leak
  check's survey and snapshot hooks, what each call clears, and the log lines.
- No module opens a dialog in a module-level `before` hook (grep), so the beforeEach clears nothing a
  module set up for itself.
- Not changed: `ember_helper.js` setup/teardownModalTestHarness (overlapping reset for `modal`
  modules; editing it would shift line-anchored `.eslint-todo` rows) and the defensive `beforeEach`
  resets in sibling modules (now redundant, harmless).

Falsification: with the big-button `afterEach` removed and only the harness reset in place,
`--filter "Integration"`: 442 tests, 441 pass, 1 todo, 0 fail; `[stale-dialog]` names the three big-button
tests (`_component_based_template=modals/big-button`) plus smaller leftovers from the Visual Scenes
and translate-dialog tests (`resume_scanning`, `last_promise`).

## Adversary review (local substitute, 2026-12-29)

`/adversary-review-local`, two read-only slices over the uncommitted working tree against HEAD
652fbf29c (harness reset; module fix plus written claims). This is the local substitute; the
canonical `/review-pr` and `/adversary-review` did not run. No Critical or High. Each finding below was
re-checked by hand.

- **Medium, CONFIRMED: `[stale-dialog]` lines never reach the CI job summary.**
  `scripts/ci-late-work-summary.sh:52` collects only `queued-fetch|owner-gone|late-read|late-speak-work`;
  the reset turns the only signal a dialog leak had (an order-dependent failure) into a warning in the
  raw log. Fix: add the tag (report-only script, `|| true` in ci.yml:550; does not change pass/fail).
- **Medium, evidence gap: the reset's full-order run was not recorded.** The full-shard numbers above
  predate the harness reset; the self-test passed 2/2 (`--filter "modal leftovers"`) but was not
  logged. Both shards with the reset are running.
- **Low, CONFIRMED: the self-test fails under `--query leakcheck=off`** (leak-check registers no hooks
  then, leak-check.js:377). Local diagnostic mode only.
- **Low, CONFIRMED: wrong mechanism in this log and the learnings entry.** `setupModalTestHarness` /
  `teardownModalTestHarness` run from the jasmine shim's root hooks (ember_helper.js:596, jasmine.js:442),
  so only for jasmine `describe`/`it` tests, never for `QUnit.module` tests whatever their name;
  `isModalTestModule` also matches test names starting `modal ` / `modal-`. The conclusion
  (setupRenderingTest modules got no reset) stands.
- **Low, CONFIRMED: big-button comment overstates.** Only tests 4 to 6 open through utils/modal; 1 to 3
  call the service directly. The 442 vs 441 gap is 1 `todo` (`# todo 1`), not unexplained.
- **Low, PLAUSIBLE, not occurring: reset fields omit `highlight_controller`, `component`, `route`.** The
  full-order survey shows no test leaving `highlight_controller` set; recorded, not fixed. (The `route` part of this finding was wrong; see the round-2 row on route below.)
- **Low, CONFIRMED harmless: the module afterEach puts back whatever the module found**, including an
  earlier module's leak; never worse than the module not running.
- **Outside this branch, PLAUSIBLE, product: SPA sign-out may leave a dialog flagged.**
  `app-state.js:2282-2286` calls `modal.reset()` "to close any open modal", but `utils/modal.js:75-77`
  `reset()` only nulls `route`, so `_component_based_template` set by a dialog open at sign-out would
  survive into the next session (`is_open()` true: scanning, typing, Visual Scenes refused). Unproven:
  needs a reproduction (sign out with a utils-opened dialog showing, no reload, then check
  `modal.is_open()`).

## Verification with the harness reset (closes the evidence gap above)

Same tree as reviewed, timing-strict, full order: `pool=include` 2350 tests, 2338 pass, 7 skip, 5 todo,
0 fail; `pool=exclude` 4197 tests (the 2 new self-tests included), 4167 pass, 30 skip, 0 fail.
`--filter "modal leftovers"`: 2/2. 18 `[stale-dialog]` lines, each naming the test that left the state
(11 in the jasmine `modal` util module, which its own teardown does not fully clear; 3 translate dialog;
2 Visual Scenes; boardGrabber; focus-words); none from "set between tests".

## Findings, checked again before any fix (Traci, 2026-12-29: fix only if necessary)

Each finding and its proposed fix re-checked; changed only for real, reachable errors.

| Finding | Verdict | Occurrence | Recurrence | Action |
|---|---|---|---|---|
| `[stale-dialog]` not in the CI summary | Real gap, not an error: the reset clears the flag at every test boundary, so state a test leaves at its end, or that late work sets between tests, can no longer change another test's result (an earlier test's late work landing during a later test is not covered; `modal-leftovers.js` header says so); what goes unreported is harmless by construction, and a dialog bug inside one test is still caught by that test's own assertions | occasional (18 tests leave state today) | n/a (class closed) | considered, not changed |
| Self-test fails under `leakcheck=off` | Real, reachable false failure in a documented local mode, in this change's own new test | rare (local diagnostics only) | none after fix | fixed: order checks apply only when the leak check registered its hooks |
| Wrong mechanism / overstated comment / unexplained count | Real (Rule 0.10: false claims in durable artifacts) | n/a | n/a | fixed in this log, `modal-leftovers.js` and the big-button comment |
| Lessons appended to `learnings-archive/2026-12.md` | Real: breaks the one-file-per-lesson rule in `learnings-archive/README.md` (already at this base) and conflicts on merge | certain | n/a | moved to three files under `learnings-archive/2026-12/` |
| Reset omits `highlight_controller`, `component`, `route` | `highlight_controller`/`component`: not occurring (full-order survey). `route`: corrected in round 2, it DOES change in hundreds of tests (the jasmine root hook calls `modal.setup` for each jasmine-style test outside the modal modules, ember_helper.js:711; the survey logged route changes in 614 of 2350 and roughly 1,900 of 4195 tests in the two shards, a quarter and under half), but clearing it would change `_getService()` and the legacy-path behaviour for later tests, so it stays out of a dialog-state reset | n/a | n/a | considered, not changed |
| SPA sign-out leaves a dialog flagged | REFUTED by reproduction (below) | none | n/a | none needed |

## Sign-out with a dialog open: reproduced, refuted (2026-12-29)

Hypothesis (from the review): the no-reload sign-out relies on `modal.reset()` to close an open
dialog (`app/frontend/app/services/app-state.js:2282-2286`), but `reset()` only nulls `route`
(`app/frontend/app/utils/modal.js:75-77`), so a dialog open at sign-out would leave
`_component_based_template` set for the next person on the device.

Live probe (Playwright against the running dev app on :8191, whose session.js, utils/modal.js,
services/modal.js and app-state.js match this branch's base except a sign-in rate-limit check),
synthetic `example` account, dialog opened through the UI (Current AAC link ->
`modals/external-device`), then `session.invalidate(true)` called while it showed (the path a
session expiry or a sign-out elsewhere takes; no sign-out control is reachable behind a dialog):

- Flag off (this account's real setting, `auth_spa_transition` not enabled): full reload; after it,
  `is_open: false`, no dialog.
- No-reload path, with ONLY the eligibility gate `_invalidate_spa_eligible` forced true in the
  page: before sign-out `is_open: true, _component_based_template: modals/external-device`; at the
  moment `reset()` ran the flag was already null; after sign-out `is_open: false`, no dialog, and
  the forced gate was still installed (so the page never reloaded).

Why: `services/session.js` `invalidate` calls `modal.close()` just before `transitionTo('index')`,
and `utils/modal.close()` clears `last_template` and `_component_based_template`
(`app/frontend/app/utils/modal.js:442-451`). The `reset()` comment overstates what `reset()` does,
but the close happens earlier on the same path. A dialog opened after that `close()` and before the
cleanup has no known trigger (none found); not listed. No change.

## Canonical senior-dev pass (`/review-pr`, 2026-12-29)

Preflight `review-preflight.sh working HEAD`: exit 0, guard PASS.
`REVIEWED=working tree vs HEAD (652fbf29c491bcd3729de0b9111257a546213cfc), HEAD 652fbf29c491bcd3729de0b9111257a546213cfc, in /Users/traciday/Documents/GitHub/lingolinq/LingoLinq-AAC-vs-modal-leak`
Run by a fresh agent following `~/ai-company-brain/commands/review-pr.md` (a14896d) on the
DIFF_FILE only. Note: that file's tiers say a tests-and-docs-only PR needs only the Codex pass; both
canonical passes were run on Traci's instruction. Verdict: **Approve with follow-ups**; no Critical,
High or Medium. Lows, checked:

- Lint not recorded for the final files: true of the log only. `npm run lint:js:ci` on the final tree:
  `new=0`; the two `qunit` imports pass lint (the sibling speak-mode-leftovers test does the same).
- `[stale-dialog]` not in the CI summary: same as the first finding above; considered, not changed.
- Self-test finds the leak check's hooks by function text: a rename fails the test loudly, never
  silently; considered, not changed.

## Canonical adversary pass (`/adversary-review`, 2026-12-29)

Same preflight and `REVIEWED=` line as the senior-dev pass; run by a fresh agent acting as
`~/ai-company-brain/agents/adversary.md` (xhigh) on the DIFF_FILE plus repo reads for callers.
Verdict: **ship with follow-ups**; no Critical, High, Medium or "your call". Two Lows, checked:

- `[stale-dialog]` not in the CI summary. The reviewer's sharper trigger: a future app close path
  that forgets the flag (the 2026-12-15 class) would no longer surface as a later test's failure.
  Still not a reachable error today: the known close path is pinned by
  `tests/unit/services/modal-close-flag-test.js`, and the earlier signal was accidental and
  order-dependent. Considered, not changed; follow-up if wanted.
- **No mutation on record for the new self-test: necessary** (testing-frontend.md section 1.1 and
  section 9 require a build with the behaviour broken, not an argument). Done, each restored after
  (byte-compared with backups), then green again 2/2:
  - M1, `import './helpers/modal-leftovers'` moved below `./helpers/leak-check` in
    `tests/test-helper.js`: 1 fail, "both hooks are registered globally, ahead of the leak check"
    (assertion "afterEach registered before the survey hook, so it runs after it").
  - M2, the field write in `clear()` removed: 1 fail, "each call clears only the dialog fields that
    are set" (the second call returned the first call's fields too).

The reviewer also confirmed the QUnit ordering, the field readers, the big-button restore, the
lesson-file format, and that none of the 7 newer `develop` commits touches these files. The required
timing-strict shards on the PR will re-run the full suite on the merged head.

## Verification on the merged head (a0080f478 plus this change, module fix from #1686)

Timing-strict, full order: `pool=include` 2354 tests, 2342 pass, 7 skip, 5 todo, 0 fail;
`pool=exclude` 4248 tests, 4218 pass, 30 skip, 0 fail. `--filter "modal leftovers"` 2/2;
`lint:js:ci` new=0. Every `file:line` cited above re-checked at a0080f478.

## Adversary round 2 on PR #1698 (2026-12-30)

Canonical adversary on `REVIEWED=PR lingolinq/LingoLinq-AAC#1698 at ccb90bf12b72fe39201ccc47033cf1167fd613a3`
(second round on Traci's instruction; round 1 was the pre-merge tree). Verdict: **ship**; 0 fix
before merge, 0 your call, 0 follow-ups. Verified: hook order with #1686's `afterEach` (its
`is_open()` assertion runs before the reset, so it is not blinded), no newer develop commit touches
these files, harness lines byte-identical to round 1, CI green at ccb90bf, Codex connector review
completed with no findings. Five claim corrections, all checked and applied:

1. `route` reason was false (see the table above, corrected).
2. The `leakcheck=off` run was done but not recorded: `--filter "modal leftovers" --query leakcheck=off`
   on the final self-test: 2/2 (the `survey === -1` assertion matched `leakCheckOff`).
3. The falsification run was at 652fbf29c with this branch's own module change removed, not at
   a0080f478 with #1686's `afterEach` removed; the PR body now says so.
4. "Harmless every time" narrowed to state left at a test's end or between tests; "would fail the next
   module" narrowed to a later test that checks `is_open()` or opens through utils/modal.
5. Present-tense big-button description (above) and the lesson's "its tests open dialogs" corrected.

## Adversary round 3 on the corrections (2026-12-30)

Canonical adversary pass, `REVIEWED=PR lingolinq/LingoLinq-AAC#1698 at d8c4a28bc2ef44377bf11af2025d35effe0e4590`:
ship, 0 Critical/High/Medium/Low. All five round-2 corrections verified true at HEAD. Claim nits fixed here: route
changes in hundreds of tests, not most; the round-1 `route` line now points to its correction; the #1686 note names
both hooks. Not changed: the `leakcheck=off` self-test logs (vs-self2.log, vs-self3.log, 2/2) do not record their
query string, so the log records the result but cannot prove the mode from the file alone.

## Leaks fixed at the source (2026-12-31)

Traci's call: a reset that quietly cleans up after a broken test hides the leak instead of removing it.
My earlier "two other tests" was also wrong: the merged-head logs named 22 tests (4 in pool=include, 18
in pool=exclude; CI's job logs the same). Classified by what `close()` is meant to leave:

| Tests | Fields left | Verdict |
|---|---|---|
| boardGrabber "transition to the first board on successful import" (1) | `last_template` | Real leak: the test sets it itself, and its stand-in transitioner never closes it (the app closes it on transition, app-state.js `global_transition`) |
| focus-words Article 50 gate speak-mode supporter test (1) | `_component_based_template` | Real leak: a setter trap showed the real `utils/modal.open` re-opening focus-words (components/focus-words.js:326) after the test's `modal.open` stub was restored; the test stopped waiting at the disclosure |
| Visual Scenes launch (2) | `last_promise`, `last_any_template`, `resume_scanning` | Not a leak: closed through the service, which clears both open fields and settles the promise; the app leaves the same after every service close |
| modal unit tests (11), Board import status (4), translate dialog (3) | `last_any_template` and/or `resume_scanning` | Not a leak: `close()` never clears `last_any_template` by design (the `opening` action reads it); `resume_scanning` clears in a deferred step after close |

Change:
- `tests/helpers/leak-check.js` check 4: fails a test that leaves `last_template` or
  `_component_based_template` set (what `is_open()` reads), and in `beforeEach` fails the next test
  when late work opened one between tests. Not timing-dependent, so it fails in every run.
- `tests/helpers/modal-leftovers.js`: afterEach reset only, silent, running after the check. Its
  beforeEach is gone: it would have cleared a late-work dialog before the check could see it.
- The two leaking tests fixed: boardGrabber stubs `last_template` (put back by `restoreStubs`);
  focus-words waits for the re-open and asserts it.

Verification (merged with develop at 023378e29):
- Red first: the new leak-check self-test failed before the check existed (11/12). With the check, the
  two leaking tests failed naming their field (focus-words 28/29, boardGrabber 19/20).
- After the fixes: focus-words 29/29, boardGrabber 20/20, leak check 12/12, modal leftovers 2/2.
- Full shards with `timingStrict=1`: include 2357 / 2345 pass / 7 skip / 5 todo / 0 fail; exclude
  4561 / 4531 / 30 skip / 0 fail; 2357 + 4561 = 6918 registered. No other test leaves a dialog open.
- `lint:js:ci`: new=0.
- Mutation: reset import moved below the leak check fails the reset self-test ("registered before the
  leak check, so it runs after it"); restored and byte-compared.

Considered, not changed: a settled `last_promise` left after a service close is app behaviour, not
test residue (services/modal.js `_clearOpenedThroughUtils` clears only `_component_based_template`).
