# Session start hook: make its warning reach the agent (2026-12-22)

## Goal

When `.claude/hooks/session-start.sh` cannot get PostgreSQL, Redis or the `localhost.` hosts line
ready in a cloud session, the agent in that session should be told, so it does not read the
RSpec connection errors that follow as a code failure.

## Finding (from the PR #1612 review)

The hook writes every warning to stderr and always exits 0. The hooks docs
(https://code.claude.com/docs/en/hooks, checked 2026-12-22) say Claude never sees stderr from a
hook that exits 0, and that plain stdout or JSON `hookSpecificOutput.additionalContext` from a
SessionStart hook is added to Claude's context.

## Verified locally (2026-12-22, Claude Code 2.1.353, `claude -p` with a probe SessionStart hook)

- A probe hook that wrote one marker to stderr and another to stdout, then exited 0, ran: it wrote a
  file to prove it. The model saw the stdout marker (as
  `SessionStart:startup hook success: <text>`) and not the stderr one.
- A probe hook that printed JSON with `systemMessage` and
  `hookSpecificOutput.additionalContext` (`hookEventName` SessionStart): the model saw the
  `additionalContext` text. `systemMessage` is shown to the person per the docs; a headless run
  cannot show that.

So the defect is real: the hook's warnings reach no one.

## Plan

- Keep the stderr notes (debug logs still show them) and, when anything failed, print one JSON object
  on stdout: `additionalContext` for the agent and `systemMessage` for the person. Exit 0 as before.
  `.claude/hooks/freshness-nudge.sh` already reports through `additionalContext`; `systemMessage` is new
  here.
- Add `scripts/tests/session-start-hook-test.sh` (stubbed `service` and `pg_isready`, a temporary
  hosts file through a new `SESSION_START_HOSTS_FILE` override) and write it red first.

## Progress

- Test written first: against the unchanged hook, the three failure cases printed nothing on stdout
  (4 of 8 passed; the hosts-file case could not use the temporary file yet).
- Fix: `note()` also collects its text; when anything failed, the hook prints one JSON object with
  `systemMessage` and `hookSpecificOutput.additionalContext`, then exits 0 as before. Test: 8 of 8.
- End to end: a real `claude -p` session (2.1.353) with the fixed hook and failing stubs quoted the
  report back from its context: "session-start: the test services are not all ready; RSpec will fail
  until they are (postgresql did not start; redis-server did not start; PostgreSQL is not accepting
  connections on localhost). Database or Redis connection errors in RSpec are this, not a code failure."

- Adversarial review of the fix (local, before push) found that a Redis failure was still silent: the
  Ubuntu `redis-server` init script ends in `exit 0` even when `start-stop-daemon` fails (checked in
  `/etc/init.d/redis-server` on this machine), and the hook had no Redis readiness check. Same root cause,
  so fixed here: one `wait_until` helper now polls `pg_isready` and `redis-cli ping`. The test's Redis
  stub now exits 0 on a failed start, like the real script.
- Same review: the test did not pin the cloud-only check, the hosts-write failure or a PostgreSQL that
  starts but never answers, and checked only the summary text. Added those cases and a per-case detail
  check: 11 of 11. Falsified against five broken copies of the hook (the develop version, and one each
  without the Redis wait, the cloud-only check, the hosts-write report and the PostgreSQL wait): 5, 10, 9,
  10 and 10 of 11.
- The agent text now says connection errors are "likely" this and names the two commands that show
  whether the services are up, so it does not tell the agent to dismiss a real failure later on.

## Not verified

- That the person sees `systemMessage` in a cloud session's UI (the docs say it is shown; a headless
  run cannot show it).
- A real cloud session start with a failing service.
- The test is run by hand, like `scripts/tests/freshness-nudge-test.sh`; CI does not run it.
