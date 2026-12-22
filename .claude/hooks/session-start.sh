#!/bin/bash
# SessionStart hook for Claude Code cloud sessions.
#
# The cloud environment's setup script installs Ruby, gems, node_modules and the test
# database, and its result is cached. A session started from that cache skips the script,
# so what the script did to the RUNNING container is gone: PostgreSQL and Redis are
# stopped, and /etc/hosts has lost its "localhost." line. This hook puts those three back.
# It installs nothing and touches no repository file.
#
# Runs only in a cloud session (CLAUDE_CODE_REMOTE=true); a local checkout is left alone.
# Each step is skipped when already done, so start, resume, clear and compact are all safe.
#
# Claude never sees stderr from a hook that exits 0, so when something is not ready the hook
# also prints one JSON object on stdout: additionalContext for the agent, systemMessage for
# the person. Test: scripts/tests/session-start-hook-test.sh.
set -uo pipefail

if [ "${CLAUDE_CODE_REMOTE:-}" != 'true' ]; then
  exit 0
fi

problems=0
details=''
note() {
  echo "session-start: $1" >&2
  details="${details:+$details; }$1"
}

# The tests point this at a temporary file; a session always uses /etc/hosts.
hosts_file="${SESSION_START_HOSTS_FILE:-/etc/hosts}"

# spec/config/outside_services_spec.rb resolves "localhost." with the real resolver, and
# this container's DNS does not answer it.
if ! grep -q 'localhost\.' "$hosts_file" 2>/dev/null; then
  echo '127.0.0.1 localhost.' >> "$hosts_file" 2>/dev/null || { note "could not add localhost. to $hosts_file"; problems=1; }
fi

start_service() {
  local name=$1
  if ! command -v service >/dev/null 2>&1; then
    note "no service command; $name not started"; problems=1; return
  fi
  if service "$name" status >/dev/null 2>&1; then
    return
  fi
  service "$name" start >/dev/null 2>&1 || { note "$name did not start"; problems=1; }
}

start_service postgresql
start_service redis-server

# Wait until each service answers, so the first command of the session can use it. A start
# that exits 0 is not proof: the redis-server init script exits 0 even when the daemon fails.
# wait_until <what is not ready> <probe command...>
wait_until() {
  local what=$1; shift
  command -v "$1" >/dev/null 2>&1 || return
  for _ in $(seq 1 20); do
    "$@" >/dev/null 2>&1 && return
    sleep 0.5
  done
  note "$what"; problems=1
}

wait_until 'PostgreSQL is not accepting connections on localhost' pg_isready -q -h localhost
wait_until 'Redis is not answering on localhost' redis-cli -h 127.0.0.1 ping

json_string() {
  local s=${1//\\/\\\\}
  printf '"%s"' "${s//\"/\\\"}"
}

if [ "$problems" -ne 0 ]; then
  summary='session-start: the test services are not all ready; RSpec will fail until they are'
  echo "$summary" >&2
  printf '{"systemMessage":%s,"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":%s}}\n' \
    "$(json_string "$summary")" \
    "$(json_string "$summary ($details). Database or Redis connection errors in RSpec are likely this; pg_isready -h localhost and redis-cli ping show whether the services are up now.")"
fi
# Never block the session: a missing service is reported, not fatal.
exit 0
