# Cloud session start hook (2026-12-19)

## Goal

Make a Claude Code cloud session on this repo ready to run RSpec without hand steps, whether the
container was built fresh or started from the cached environment setup.

## What was observed

- The cloud environment's setup script installs Ruby, gems, `node_modules` and the test database, and
  starts PostgreSQL and Redis. On a fresh build it ran in full (about five minutes) and the session came
  up with both services running.
- A second session on the same environment started from the cached result in under three seconds. Its
  environment log said the setup script was skipped. Files were restored (Ruby, gems, `node_modules`),
  but PostgreSQL and Redis were stopped and `/etc/hosts` no longer had the `localhost.` line the script
  had added.
- So anything the setup script does to the running container, as opposed to its files, is lost on a
  cached start.

## Decision

A `SessionStart` hook, `.claude/hooks/session-start.sh`, registered in `.claude/settings.json`. It acts
only when `CLAUDE_CODE_REMOTE=true`, starts PostgreSQL and Redis when they are down, waits for
PostgreSQL to accept connections, and adds the `localhost.` line when it is missing. It installs
nothing, edits no repository file and always exits 0: a service that will not start is reported on
stderr, never fatal to the session.

Installs stay in the environment's setup script, where their result is cached. The hook is synchronous;
it took about 4 s with both services down and about 0.1 s when nothing needed doing.

## Verification

- Reproduced a cached start by hand (both services stopped, hosts line removed), ran the hook: both
  services online, `pg_isready` accepting, one `localhost.` line.
- Second run changed nothing.
- With `CLAUDE_CODE_REMOTE` unset: exit 0, nothing started, nothing written.
- After the hook, `spec/config/outside_services_spec.rb` and `spec/models/user_link_spec.rb`:
  29 examples, 0 failures.

## Not verified

- The hook firing by itself at a real session start. That needs a session started from a branch that
  contains it.
- `shellcheck` was not installed in the session; only `bash -n` was run.
- How long the cached setup result lives.
