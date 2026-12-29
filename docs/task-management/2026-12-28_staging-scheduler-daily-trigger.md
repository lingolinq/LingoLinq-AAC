# Staging scheduler: daily trigger

**Problem.** `lingolinq-scheduler-staging` had no Cloud Scheduler trigger, so the daily tasks
(deletions, retention purges, expiries) were never exercised on staging before a release.

**Cause, checked 2026-12-28 with read-only gcloud.** Cloud Scheduler in `lingolinq-nonprod` listed 0
jobs. Production has its own hourly trigger in `lingolinq-prod`. The deploy workflow creates the
Job but not the trigger.

**Change (live, not in this repo).** Scot added `lingolinq-scheduler-staging-daily`, `5 6 * * *` UTC,
which starts the Job as `scheduler-invoker@lingolinq-nonprod`. That account has `run.invoker` on this
one Job.

**Results.**

| Run | When (UTC) | Result |
|---|---|---|
| Test, `lingolinq-scheduler-staging-khctc` | 2026-12-28 20:29 to 20:37 | hour 20, so hourly tasks only; all 6 finished |
| First full run, `lingolinq-scheduler-staging-xlgpj` | 2026-12-29 06:05 to 06:21 | hour 6; all 22 tasks finished, 0 failed; 89,210 API request records deleted, 0 accounts deleted, COPPA sweep `mode=disabled` |

**Missed in the pre-check.** The count covered what the daily tasks would delete, not stored
`RemoteAction` rows. About 61,000 had built up, and the test's `push_remote_logs` task released them
into the queue dev and staging share. They cleared in about five hours with no failed jobs.

**This PR.** Corrects `docs/INFRASTRUCTURE.md` and the comment at the top of
`lib/tasks/scheduler.rake`, which both said staging has no trigger.
