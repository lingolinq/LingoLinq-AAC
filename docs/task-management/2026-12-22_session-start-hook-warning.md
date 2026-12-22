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
  This is the output shape `.claude/hooks/freshness-nudge.sh` already uses.
- Add `scripts/tests/session-start-hook-test.sh` (stubbed `service` and `pg_isready`, a temporary
  hosts file) and write it red first.

## Progress

- (updated as work lands)
