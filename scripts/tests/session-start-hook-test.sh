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
# Usage: scripts/tests/session-start-hook-test.sh   (needs python3 to parse the JSON)
# Exit codes: 0 = every case behaved; 1 = a case mismatched.

set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
HOOK="$REPO_ROOT/.claude/hooks/session-start.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# Stubs. STUB_PG / STUB_REDIS: up (already running), starts (start succeeds), fails (start fails).
mkdir -p "$WORK/with-service" "$WORK/no-service"
cat > "$WORK/with-service/service" <<'EOF'
#!/bin/bash
case "$1" in postgresql) state="${STUB_PG:-up}" ;; redis-server) state="${STUB_REDIS:-up}" ;; *) exit 1 ;; esac
case "$2:$state" in
  status:up) exit 0 ;;
  status:*) exit 3 ;;
  start:starts) exit 0 ;;
  start:*) exit 1 ;;
esac
EOF
cat > "$WORK/with-service/pg_isready" <<'EOF'
#!/bin/bash
[ "${STUB_PG:-up}" != 'fails' ]
EOF
cp "$WORK/with-service/pg_isready" "$WORK/no-service/pg_isready"
chmod +x "$WORK"/with-service/* "$WORK"/no-service/*

fails=0
total=0

# run_case <SILENT|REPORT> <label> <stub dir> <hosts file content> [VAR=value ...]
run_case() {
  local expect="$1" label="$2" stubs="$3" hosts_content="$4" out code
  shift 4
  total=$((total + 1))
  printf '%s' "$hosts_content" > "$WORK/hosts"
  out=$(env -i HOME="$HOME" PATH="$stubs:/usr/bin:/bin" SESSION_START_HOSTS_FILE="$WORK/hosts" "$@" \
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
assert "not all ready" in d["systemMessage"]
' 2>/dev/null; then
      printf '  FAIL expected a JSON report on stdout, got: %s  %s\n' "${out:-<nothing>}" "$label"; fails=$((fails + 1)); return
    fi
  fi
  printf '  ok   %s\n' "$label"
}

ready_hosts=$'127.0.0.1 localhost\n127.0.0.1 localhost.\n'

run_case SILENT 'not a cloud session: nothing printed'      "$WORK/with-service" "$ready_hosts"
run_case SILENT 'cloud, everything already up: silent'      "$WORK/with-service" "$ready_hosts" CLAUDE_CODE_REMOTE=true
run_case SILENT 'cloud, services start: silent'             "$WORK/with-service" "$ready_hosts" CLAUDE_CODE_REMOTE=true STUB_PG=starts STUB_REDIS=starts
run_case SILENT 'cloud, hosts line missing: added, silent'  "$WORK/with-service" $'127.0.0.1 localhost\n' CLAUDE_CODE_REMOTE=true
run_case REPORT 'cloud, redis will not start: reported'     "$WORK/with-service" "$ready_hosts" CLAUDE_CODE_REMOTE=true STUB_REDIS=fails
run_case REPORT 'cloud, postgresql will not start: reported' "$WORK/with-service" "$ready_hosts" CLAUDE_CODE_REMOTE=true STUB_PG=fails
run_case REPORT 'cloud, no service command: reported'       "$WORK/no-service"   "$ready_hosts" CLAUDE_CODE_REMOTE=true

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
