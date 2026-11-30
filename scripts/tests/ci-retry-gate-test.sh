#!/usr/bin/env bash
# Tests for scripts/ci-retry-gate.sh. Run: bash scripts/tests/ci-retry-gate-test.sh
set -u
cd "$(dirname "$0")/../.." || exit 2
script=scripts/ci-retry-gate.sh
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fails=0
check() { if [ "$2" -ne 0 ]; then echo "FAIL: $1"; fails=$((fails + 1)); fi; }
run() {
  : > "$tmp/summary"
  out=$(GITHUB_STEP_SUMMARY="$tmp/summary" bash "$script" "$1" "shard test" 2>&1); status=$?
  summary=$(cat "$tmp/summary")
}

# Lines as testem prints them: console output as JSON, one entry per line.
cat > "$tmp/clean.log" <<'EOF'
ok 1 Chrome 147.0 - [520 ms] - persistence-sync: persistence-sync - should sync a board
EOF
run "$tmp/clean.log"
check "no retries: exits 0" "$status"
check "no retries: prints nothing" "$([ -z "$out" ]; echo $?)"

cat > "$tmp/hang.log" <<'EOF'
            {"type":"warn","text":"[RETRY] persistence-sync - should back off :: attempt 1 hung"}
            {"type":"warn","text":"[RETRY] persistence-sync - should sync :: attempt 1 failed: expected true to equal false"}
EOF
run "$tmp/hang.log"
check "a hang or the test's own failure: exits 0 (a warning elsewhere, not a failure)" "$status"
check "a hang or the test's own failure: no annotation" "$([ -z "$out" ]; echo $?)"

# A failed attempt and a hung one that each threw away a global failure; the message carries text that
# would be a workflow command if it reached stdout, and an escaped quote.
cat > "$tmp/global.log" <<'EOF'
            {"type":"warn","text":"[RETRY] persistence-sync - should sync a board :: attempt 1 failed: global failure: TypeError: Cannot read properties of undefined (reading 'settings') ::add-mask::secret ::error::injected"}
            {"type":"warn","text":"[RETRY] persistence-sync - should keep \"quoted\" boards :: attempt 1 hung, discarding: global failure: Error: store destroyed"}
            {"type":"warn","text":"[RETRY] persistence-sync - should back off :: attempt 1 hung"}
EOF
run "$tmp/global.log"
check "a discarded global failure: exits 1" "$(( status == 1 ? 0 : 1 ))"
check "a discarded global failure: one error annotation with the count of 2" "$(printf '%s' "$out" | grep -qF '::error title=Retry discarded a global failure (shard test)::2 persistence-sync retry attempt(s)'; echo $?)"
check "no log text reaches stdout (only the fixed annotation line starts with ::)" "$([ "$(printf '%s\n' "$out" | grep -c '^::')" -eq 1 ] && ! printf '%s' "$out" | grep -qF 'add-mask'; echo $?)"
check "the summary lists the discarded global failures" "$(printf '%s' "$summary" | grep -qF "reading 'settings')"; echo $?)"
check "an escaped quote does not cut the line short" "$(printf '%s' "$summary" | grep -qF 'should keep \"quoted\" boards :: attempt 1 hung, discarding: global failure: Error: store destroyed'; echo $?)"
check "a plain hang is not listed as a global failure" "$(printf '%s' "$summary" | grep -qF 'should back off'; [ $? -ne 0 ]; echo $?)"

run "$tmp/missing.log"
check "missing log: exits 0" "$status"

# The wiring in .github/workflows/ci.yml: the gate only fails a job if its exit status reaches the step's
# `exit "$status"`. Both Ember run blocks (shard and full serial) must call it with `|| status=1`, and that
# step must still end with `exit "$status"` after it (no new step in between).
wiring=$(awk '
  /bash \.\.\/\.\.\/scripts\/ci-retry-gate\.sh ember-test\.log/ {
    calls++; open=1
    if ($0 !~ /\|\| status=1[[:space:]]*$/) bad=bad " not-status=1@" NR
    next
  }
  open && /^ *- name:/ { bad=bad " no-exit-before-next-step@" NR; open=0 }
  open && /exit "\$status"/ { reached++; open=0 }
  END { printf "%d %d%s", calls, reached, bad }
' .github/workflows/ci.yml)
check "ci.yml calls the gate twice, each with || status=1 reaching exit \"\$status\" (got: $wiring)" "$([ "$wiring" = "2 2" ]; echo $?)"

if [ "$fails" -ne 0 ]; then echo "$fails ci-retry-gate case(s) failed"; exit 1; fi
echo "ci-retry-gate: all cases passed"
