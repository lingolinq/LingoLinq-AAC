# Red-develop issue: no duplicate on a failed assignment, and close it when develop is green (2026-12-01)

Traci, 2026-12-01: items 3 and 4 of ~/ci-speed-handoff/NEXT-SESSION-open-items-2026-12-01.md, in one PR (same script
and test file). Follow-up to #1451 (task log 2026-12-01_ci-full-serial-alert-retry.md, section 2).

Learnings grepped first (LEARNINGS.md, learnings-archive/): red-develop, develop-red, gh issue, assignee, concurrency.
No entry covers gh's create-then-assign order.

## Item 4: a failed assignment leaves a duplicate issue (CONFIRMED, not just possible)

The handoff believed gh sends the assignee inside the create call. gh's source at the installed version (v2.102.0,
read 2026-12-01) says otherwise for github.com:

- pkg/cmd/pr/shared/params.go `AddMetadataToIssueParams`: when `ApiActorsSupported` (github.com), the logins go into
  `params["assigneeLogins"]`, not resolved to ids before the create.
- api/queries_issue.go `IssueCreate`: `assigneeLogins` is "handled after issue creation"; the `createIssue` mutation
  runs, then `ReplaceActorsForAssignableByLogin`, and on its error the function returns `issue, err`.
- pkg/cmd/issue/create/create.go `createRun`: `if err != nil { return }`, so gh exits non-zero with the issue created.

scripts/ci-red-develop-alert.sh treats a failed `gh issue create --assignee` as "nothing created" and creates the issue
again unassigned: two open "CI is red on develop" issues. The CI runner's gh version was not checked (ASSUMED recent;
the actor path is the github.com default in current releases). Whether an unassignable login makes the assignment
mutation fail (rather than drop it) is ASSUMED; the fix does not depend on it.

Fix: create through one REST call (`gh api -X POST repos/$REPO/issues`, title, body, label), which either creates the
issue or does not, then add the pusher with the same best-effort `gh issue edit --add-assignee` the comment path already
uses. A failed assignment can no longer cause a second create. The test's "cannot be assigned" case encoded the
duplicate (two creates); its expected calls change because the behaviour it specified was the bug.

## Item 3: close the issue when develop is green again

Design (handoff item 3, plus one guard):
- New job `develop-green-close`: push to develop, not cancelled, `needs.rspec.result == 'success' &&
  needs.build-and-test.result == 'success'` (both gates run with `if: always()`, so on every push). `issues: write` and
  `contents: read` only; the same concurrency group as `develop-red-alert` (`develop-red-alert`, not cancelling), so an
  alert and a close never interleave.
- Same script, `close` argument (the alert job's step and `if:` stay exactly as pinned). Close mode: both gates must be
  `success`; the run's SHA must still be develop's head (pushes to develop each get their own run, so an older green
  run can finish after a newer red one opened the issue; closing then would hide a red develop); list the open labelled
  issue through the REST issues endpoint (pull requests filtered out); `gh issue close --comment` with fixed text and
  GitHub contexts only. No open issue: nothing to do.

## Progress

- [x] script + tests, red first: 12 new cases failed on the old script, including "the create fails: exits non-zero"
  (the old fallback created a second issue). One old case's grep changed from `--body` to the REST `body=` argument
  form (same assertion).
- [x] ci.yml job `develop-green-close` + wiring pins (exact `if:`, shared concurrency group, permissions, step env,
  and only these two jobs may write issues).
- [x] mutants: 15 of 15 caught (8 script, 7 workflow; list in the PR body).
- [x] other ci.yml tests still pass: ci-retry-gate-test.sh, ci-ember-run-blocks-test.sh,
  frontend-scope-classifier.test.py (the new job does not read the scope decision).
- [x] lesson in learnings-archive/2026-12.md.
- [x] /pr-preflight (P1, P3 `git diff --check`, P5 in the PR body; P2, P4, P6 do not apply). Review preflight:
  `REVIEWED=range origin/develop (368e7fe913b03f42018728ab33a1e99e8cf1602d) ... HEAD
  (bca82b269df711eb88ccf4dd169b5f5656fc26c3) in /home/tracid/LingoLinq-AAC-redclose`.

## Review round 1 (senior-dev pass and adversarial pass, both fresh agents given only the preflight diff)

Verdicts: approve with comments; ship with conditions. No Critical or High. Each finding re-checked here:

- Shared concurrency group, out-of-order runs (both passes, Medium). CONFIRMED: ci.yml's header quotes GitHub's rule
  that a queued job replaces the group's pending one, so a stale run's close could cancel the head's pending alert,
  and a late alert (no head check) could open an issue on a green develop. Traci chose (2026-12-01) a head-check job:
  `develop-head-check` (read-only, OUTSIDE the group) writes is_head; alert and close run only when it is true, and the
  script checks the head again right before acting. This changed the alert job's pinned `if:` and needs, and the
  alert's exact calls (head check first): a specification change Traci approved, not a loosened test.
- Untested error branches (adversarial Low, senior Low L2). CONFIRMED: the fake gh exited 0 for every GET, so dropping
  `|| return 1` after the list survived. Fake gh now has a failure switch per call; tests for list, head-read, close
  failures.
- Close handles only one issue (both, Low). CONFIRMED by reading; close mode now closes every open labelled issue (a
  failed close still tries the rest, exits non-zero).
- Writers pin bypassable (adversarial Low). CONFIRMED (top-level permissions, write-all, a PAT in GH_TOKEN,
  environment were unpinned). Now pinned for all three jobs.
- Label may be dropped on create (both, Low, PLAUSIBLE). Not a regression (the old GraphQL create had the same
  dependency); not fixed. Watch on the first live red push.
- Cancelled close jobs show a green develop run as cancelled (senior Medium M2). Reduced, not removed: stale runs no
  longer enter the group, but two head-adjacent pushes can still replace a pending job. Nothing reads CI's run
  conclusion (both passes checked: no workflow_run consumer). Accepted.
- `gh issue close --comment` comments then closes (senior Low L4). Cosmetic; the next green push retries. Accepted.

Mutants after the fixes: 21 of 21 caught (12 script, 9 workflow, including every survivor the adversarial pass
listed).

## Not covered

- The real REST behaviour for an unassignable login, and whether the job token's create keeps the label, are not
  observed; the first real red and green pushes to develop after merge will show both jobs live.
- A failed develop-head-check job skips both the alert and the close for that run (its own failure is visible in the
  run).
