#!/usr/bin/env bash
#
# session-start-hook-test.sh - proves .claude/hooks/session-start.sh stays silent when there is
# nothing to report, tells the agent when a test service is not ready, and never blocks.
#
# Claude never sees stderr from a hook that exits 0, so a failure must be reported on stdout:
# one JSON object with hookSpecificOutput.additionalContext (for the agent) and systemMessage
# (for the person). Every case runs the real hook with stubbed `service` and `pg_isready` and a
# temporary hosts file (SESSION_START_HOSTS_FILE), so nothing here touches /etc/hosts or starts
# a service.
#
# Usage: bash scripts/tests/session-start-hook-test.sh   (needs python3 to parse the JSON)
# Exit codes: 0 = every case behaved; 1 = a case mismatched.

set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
HOOK="$REPO_ROOT/.claude/hooks/session-start.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# Stubs. STUB_PG / STUB_REDIS:
#   up       already running
#   starts   down, start succeeds, then answers
#   fails    down, start fails. PostgreSQL's start exits 1; Redis's exits 0, as the real
#            redis-server init script does, so only the ping shows the failure
#   noanswer down, start exits 0, never answers
mkdir -p "$WORK/with-service" "$WORK/no-service"
cat > "$WORK/with-service/service" <<'EOF'
#!/bin/bash
case "$1" in postgresql) state="${STUB_PG:-up}" ;; redis-server) state="${STUB_REDIS:-up}" ;; *) exit 1 ;; esac
case "$2:$state" in
  status:up) exit 0 ;;
  status:*) exit 3 ;;
  start:fails) [ "$1" = 'redis-server' ] && exit 0; exit 1 ;;
  start:*) exit 0 ;;
esac
EOF
cat > "$WORK/with-service/pg_isready" <<'EOF'
#!/bin/bash
case "${STUB_PG:-up}" in up|starts) exit 0 ;; *) exit 2 ;; esac
EOF
cat > "$WORK/with-service/redis-cli" <<'EOF'
#!/bin/bash
case "${STUB_REDIS:-up}" in up|starts) echo PONG; exit 0 ;; *) exit 1 ;; esac
EOF
cp "$WORK/with-service/pg_isready" "$WORK/with-service/redis-cli" "$WORK/no-service/"
chmod +x "$WORK"/with-service/* "$WORK"/no-service/*

fails=0
total=0

# run_case <SILENT|REPORT:detail> <label> <stub dir> <hosts file content> [VAR=value ...]
# REPORT:detail also requires that detail text in additionalContext. HOSTS_PATH overrides
# where the hosts file is (a path in a missing directory makes the write fail, even as root).
run_case() {
  local expect="$1" label="$2" stubs="$3" hosts_content="$4" out code
  shift 4
  total=$((total + 1))
  printf '%s' "$hosts_content" > "$WORK/hosts"
  out=$(env -i HOME="$HOME" PATH="$stubs:/usr/bin:/bin" SESSION_START_HOSTS_FILE="${HOSTS_PATH:-$WORK/hosts}" "$@" \
        bash "$HOOK" 2>/dev/null)
  code=$?
  if [ "$code" -ne 0 ]; then
    printf '  FAIL exit %s (hook must always exit 0) %s\n' "$code" "$label"; fails=$((fails + 1)); return
  fi
  if [ "$expect" = 'SILENT' ]; then
    if [ -n "$out" ]; then
      printf '  FAIL expected no stdout, got: %s  %s\n' "$out" "$label"; fails=$((fails + 1)); return
    fi
  else
    if ! printf '%s' "$out" | python3 -c '
import json, sys
d = json.load(sys.stdin)
h = d["hookSpecificOutput"]
assert h["hookEventName"] == "SessionStart"
assert "not all ready" in h["additionalContext"]
assert sys.argv[1] in h["additionalContext"]
assert "not all ready" in d["systemMessage"]
' "${expect#REPORT:}" 2>/dev/null; then
      printf '  FAIL expected a JSON report on stdout, got: %s  %s\n' "${out:-<nothing>}" "$label"; fails=$((fails + 1)); return
    fi
  fi
  printf '  ok   %s\n' "$label"
}

ready_hosts=$'127.0.0.1 localhost\n127.0.0.1 localhost.\n'

run_case SILENT 'cloud, everything already up: silent'      "$WORK/with-service" "$ready_hosts" CLAUDE_CODE_REMOTE=true
run_case SILENT 'cloud, services start: silent'             "$WORK/with-service" "$ready_hosts" CLAUDE_CODE_REMOTE=true STUB_PG=starts STUB_REDIS=starts
run_case SILENT 'cloud, hosts line missing: added, silent'  "$WORK/with-service" $'127.0.0.1 localhost\n' CLAUDE_CODE_REMOTE=true
run_case 'REPORT:Redis is not answering' 'cloud, redis start exits 0 but redis never answers: reported' \
  "$WORK/with-service" "$ready_hosts" CLAUDE_CODE_REMOTE=true STUB_REDIS=fails
run_case 'REPORT:postgresql did not start' 'cloud, postgresql will not start: reported' \
  "$WORK/with-service" "$ready_hosts" CLAUDE_CODE_REMOTE=true STUB_PG=fails
run_case 'REPORT:PostgreSQL is not accepting' 'cloud, postgresql starts but never answers: reported' \
  "$WORK/with-service" "$ready_hosts" CLAUDE_CODE_REMOTE=true STUB_PG=noanswer
run_case 'REPORT:no service command' 'cloud, no service command: reported' \
  "$WORK/no-service" "$ready_hosts" CLAUDE_CODE_REMOTE=true
HOSTS_PATH="$WORK/missing-dir/hosts" run_case 'REPORT:could not add localhost.' 'cloud, hosts file cannot be written: reported' \
  "$WORK/with-service" "$ready_hosts" CLAUDE_CODE_REMOTE=true

# Not a cloud session, with everything failing and the hosts line missing: the hook must
# print nothing and leave the hosts file alone.
run_case SILENT 'not a cloud session, everything failing: nothing printed' \
  "$WORK/with-service" $'127.0.0.1 localhost\n' STUB_PG=fails STUB_REDIS=fails
total=$((total + 1))
if [ "$(cat "$WORK/hosts")" = '127.0.0.1 localhost' ]; then
  printf '  ok   not a cloud session: hosts file untouched\n'
else
  printf '  FAIL not a cloud session wrote to the hosts file\n'; fails=$((fails + 1))
fi

# The hosts-line case above must actually have written the line.
printf '%s' $'127.0.0.1 localhost\n' > "$WORK/hosts"
env -i HOME="$HOME" PATH="$WORK/with-service:/usr/bin:/bin" SESSION_START_HOSTS_FILE="$WORK/hosts" CLAUDE_CODE_REMOTE=true \
  bash "$HOOK" >/dev/null 2>&1
total=$((total + 1))
if [ "$(grep -c 'localhost\.' "$WORK/hosts")" = '1' ]; then
  printf '  ok   hosts line written once\n'
else
  printf '  FAIL hosts line not written to the temporary hosts file\n'; fails=$((fails + 1))
fi

printf '%s of %s cases passed\n' "$((total - fails))" "$total"
[ "$fails" -eq 0 ]
