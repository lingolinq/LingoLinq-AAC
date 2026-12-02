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
- [ ] /pr-preflight, dual review (ci.yml).

Not covered: the real REST behaviour for an unassignable login is not observed (assignment is best effort either way);
the first real red and green pushes to develop after merge will show both jobs live.
