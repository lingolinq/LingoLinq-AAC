# ember-full-serial retarget gap: option A, withdrawn (2026-12-04)

## Outcome (read first)

The gap this log set out to close was already closed. Staging has required `rspec-full` since 2026-11-30 (#1406), and
every PR to develop runs RSpec in shards (`rspec-plan`: `mode=shards` whenever the event is `pull_request` and the
base is develop), so a develop PR's own run never produces an `rspec-full` check. A develop PR retargeted to staging is
therefore blocked by the missing `rspec-full` until a new run with base staging, and that run also runs
`ember-full-serial` for real (unless the scope classifier marks the PR docs-only: then it is skipped under the required
name, as intended). Source for the date: staging's required list read 2026-12-01 includes `rspec-full`
(2026-12-01_ci-full-serial-alert-retry.md, item 1); it was added 2026-11-30 after #1406 merged.
CONFIRMED: open develop PRs #1476 and #1462 carry `rspec-shard-1/2/3` and no `rspec-full`; on trial #1472 after the
retarget, `rspec-full` was missing alongside `ember-full-serial`.
One narrow exception, PLAUSIBLE and not verified: a push run to main, develop or staging (mode full) attaches
`rspec-full` and a skipped `ember-full-serial` to that commit. A develop PR whose head is such a commit, such as a
merge-back PR from main after a hotfix, would carry both; retargeting it to staging might then be blocked only by
`data-bearing-paths/staging` (not checked). Retargeting a main merge-back to staging is not a real workflow, so this
was recorded, not acted on.

The ci.yml change (name expression, docs-only stand-in job, pin test, classifier-test reader) was therefore reverted
before merge; PR #1474 ships this log and the lesson only. Nothing in CI changes. Found by red-teaming the round-3
findings (Traci asked "did you adversarially review the findings?"): finding 4 claimed older develop PRs could still be
retargeted and merged, which `rspec-full` already prevents, and the same reasoning applies to the whole gap.

Why it was missed: the gap was written up on 2026-12-01 (#1451), a day after `rspec-full` became required on staging,
and the handoff listed `rspec-full` among staging's required checks but reasoned about `ember-full-serial` alone. This
session acted on that without checking whether another required check already blocked the case (Rule #0 item 10), and
three review rounds did not catch it either.

If staging ever stops requiring `rspec-full`, or develop PRs start producing an `rspec-full` check, the gap reopens.
The design below was proven on trial #1472 and can be reused then, with the review findings applied.

What stays useful from this work (CONFIRMED on trials #1452 and #1472):
- A skipped job whose `name:` expression references a context shows the raw expression text as its check name; a
  plain literal expression (`${{ 'x' }}`) is evaluated even when skipped; a running job's name is evaluated.
  Observed, not documented.
- Retargeting a PR starts no run; "Re-run jobs" reuses the original event; a push or close and reopen runs again
  against the new base.
- Staging's `ember-full-serial` and `rspec-full` requirements are bound to app 15368 (GitHub Actions). Main and develop
  require neither; the three rulesets require no status checks.

The sections below are the history as it happened, superseded by the Outcome above; none of the ci.yml or scripts
changes they describe shipped.

Branch: traci/fix/ember-full-serial-retarget-gap (off origin/develop 298e87e53). Item 1 of
~/ci-speed-handoff/NEXT-SESSION-open-items-2026-12-01.md. Background and the two disproved designs:
2026-12-01_ci-full-serial-alert-retry.md ("Correction" and "Second correction").

## Problem

Staging requires the `ember-full-serial` check. The job runs only on PRs to staging; on a develop PR it is skipped,
and a skipped check named `ember-full-serial` passes the requirement. Retargeting starts no new run, so a develop PR
retargeted to staging can merge without the full serial suite.

## Decision (Traci, 2026-12-04)

Option A: a `name:` expression that references a context, so GitHub shows a skipped job's check under the raw
expression text (seen on #1452 for an expression referencing `github.*`) and a running job's check under the
evaluated name `ember-full-serial`. Prove on a trial PR before merging: (1) on a develop PR the skipped check is not
named `ember-full-serial`; (2) after retargeting to staging, no `ember-full-serial` check exists and the PR is
blocked; (3) after a push with base staging, the running job's check is named `ember-full-serial`.
Docs-only staging PRs (scope classifier run=false) skip the real job and would lose the required check, so a stand-in
job with the same name runs for them. Traci re-approved (Rule 14) adding it to
`test_only_known_jobs_read_the_scope_decision` in scripts/frontend-scope-classifier.test.py.

Learnings consulted: learnings-archive/2026-12.md (CI entries), the 2026-12-01 task log above.

## Log

### Change (9b1655aef)

- `.github/workflows/ci.yml`: `ember-full-serial` gets `name: ${{ github.event_name && 'ember-full-serial' }}`; new job
  `ember-full-serial-docs-only` with the same name, `if:` staging PR and `needs.ember-shard-scope.outputs.run ==
  'false'`, `permissions: {}`, one echo step, no tests. CI runs the new pin test in the script-tests job.
- `scripts/frontend-scope-classifier.test.py`: the new job added to the pinned scope readers (approved).
- `scripts/tests/ci-full-serial-name-test.sh` (new): both names, both conditions, the real job runs the suite, the
  docs-only job runs none, no other job's name contains `ember-full-serial`. Mutants caught (each fails the test):
  plain name `ember-full-serial`; literal expression `${{ 'ember-full-serial' }}`; docs-only job removed (key
  renamed); docs-only condition flipped to `!= 'false'`. All six CI script tests pass locally.

### Trial PR #1472 (draft, same commits on traci/test/ember-full-serial-name-trial)

1. CONFIRMED, develop base at 9b1655aef: both jobs' checks are `github.event_name && 'ember-full-serial'`, skipped.
   No check named `ember-full-serial`.
2. CONFIRMED, retargeted to staging (REST PATCH base=staging; no new run): staging's required checks include
   `ember-full-serial`; check-runs on 9b1655aef with check_name=ember-full-serial: total_count 0. mergeable_state
   blocked (other required checks were also still pending, so the zero count is the evidence, not the state alone).
3. CONFIRMED, pushed 3e69750b0 with base staging: check-runs show `ember-full-serial` in_progress (the real job, name
   evaluated) and one skipped `github.event_name && 'ember-full-serial'` (the docs-only job). The docs-only path itself
   cannot be exercised by a trial (it needs a docs-only diff against staging); it rests on the pins.

### Reviews

Senior-dev pass (/review-pr), REVIEWED=range origin/develop (298e87e53) ... HEAD (2c3281ed5) in this worktree:
approve with comments. Medium: the design rests on GitHub showing a skipped job's context-referencing name as raw text
(undocumented). Low: substring pins on `if:`; two skipped checks with the same raw name on other PRs (cosmetic).

Adversarial pass (adversary agent), same REVIEWED range: ship with conditions. Each finding checked here:
1. Medium, undocumented display behaviour; the job key equals the required name. Not changed: the key is read by
   ci-ember-run-blocks-test.sh, ci-retry-gate-test.sh and the classifier test (Rule 14, and the handoff's constraint),
   and both trials showed the raw expression, not the key. Follow-up: a tripwire (an always-running job that fails if
   a skipped `ember-full-serial` check exists on the head) or the rspec-full style (a name that exists only in a
   running job).
2. Medium, CONFIRMED (substring pins let `|| <anything>` widen the no-test job; a `format(...)` name on another job
   passed). Fixed: both `if:` strings pinned exactly; every job in every workflow file is checked: none keyed or
   named `ember-full-serial`, and an expression name is allowed only by exact text from an allowlist (ci.yml's two
   jobs and two shard matrices, deploy-cloudrun.yml `deploy`). Mutants caught: docs-only `if:` widened with
   `|| github.event_name == 'pull_request'`; real `if:` changed to `always() || ...`; `format('ember-full-{0}',
   'serial')` name on lint-and-build; literal `${{ 'ember-full-serial' }}` name; a job keyed `ember-full-serial` in
   another workflow file.
3. Low, PLAUSIBLE, existed before: "Re-run all jobs" after a retarget classifies the live PR's files against the stored
   event. Follow-up (classify with the compare API on the event's base...head SHAs); also affects build-and-test.
4. Low: a retargeted PR is cleared only by a push or close/reopen; a re-run reuses the original event (base develop).
   Added to the ci.yml comment.
5. Low: other producers of the name. Checked: staging's `ember-full-serial` requirement is bound to app 15368
   (GitHub Actions), so a commit status from another app does not satisfy it; no other workflow names it. The pin now
   scans every workflow file's job keys and names. Limit: a check run or status a workflow creates through the API
   with its token also belongs to GitHub Actions, and the name scan cannot see that; today no workflow grants
   `checks: write` or `statuses: write` (round-2 adversarial pass). Follow-up: pin that.

Round 2 (range 2c3281ed5 ... 9b3720c97). Senior-dev pass: approve. Adversarial pass: ship, four Lows, each checked:
- The scan crashed on valid YAML (an anchor/alias, an unquoted date) and blamed ci.yml. CONFIRMED by a repro. Fixed:
  each file loads with aliases and Date/Time permitted, and a file that still fails is named.
- The glob skipped dotfiles and upper-case extensions and read `[..]` in a path as glob syntax. Fixed: Dir.children with
  a case-insensitive .yml/.yaml match; the test fails if no other workflow file is found.
- API-created checks by a workflow token: limit written into item 5 above; follow-up.
- The learnings entry stated the skipped-name behaviour as documented fact: reworded as observed, with the tripwire.

Verification of the findings left as follow-ups (2026-12-04, after round 2):
- API-created checks: CONFIRMED no workflow grants `checks: write`, `statuses: write` or `write-all`; every workflow
  file has a top-level `permissions:` block; the repo's default workflow token is `read`
  (`GET actions/permissions/workflow`). The one `statuses: write` is the data-bearing App token
  (data-bearing-paths.yml:129, app 5280806), which posts only `data-bearing-paths/<base>`; staging binds
  `ember-full-serial` to app 15368. NOT verified: whether a check created with the Actions token would satisfy a
  15368-bound requirement (testing it needs a write grant). No exposure today; applies to every required check alike.
- Re-run reclassification (round 1, item 3): CONFIRMED the scope step reads the live PR file list
  (`github.rest.pulls.listFiles`, ci.yml ~426) with the event's `changed_files` as a count guard. NOT verified by a
  run: that a re-run keeps the original base_ref (GitHub's documentation). Existed before this PR; follow-up.
- Tripwire for a change in how GitHub names skipped checks: the one real long-term risk; follow-up in the PR body.

Round 3, adversarial pass (Traci asked), REVIEWED=PR #1474 at 0b01dbc9c: ship. Five Lows, each checked:
1. CONFIRMED by a repro: `permitted_classes: [Date, Time]` (2e0fe21e0) dropped Psych's default Symbol, so a scalar
   like `TAG: :latest` failed the test on unrelated PRs; a null job value still crashed outside the rescue. Fixed:
   Symbol permitted, and the whole per-file walk is inside the rescue. Passes on Ruby 3.4.4 and system Ruby 3.2.3
   (CI's codex-review-tests job uses system Ruby).
2. Case variants (`Ember-Full-Serial`, `EMBER-FULL-SERIAL`) passed the scan; whether GitHub matches required check
   names case-insensitively is not documented. Fixed: case-insensitive compare. Mutants caught: both variants.
3. YAML Psych reads differently from GitHub (duplicate keys, `<<` merge keys, multiple documents) passes the test, but
   GitHub rejects such files ("is already defined", "The workflow is not valid"), so they fail closed. Follow-up.
4. Older develop PRs keep a skipped check named exactly `ember-full-serial` (#1476 and #1462 at the time). WRONG as
   first recorded ("can still be retargeted and merged without the suite"): those PRs have no `rspec-full`, which
   staging requires, so a retarget blocks anyway. This correction led to the outcome at the top.
5. Checked: main and develop require no `ember-full-serial` (branch protection), and the three rulesets require no
   status checks at all, so only staging is affected.
