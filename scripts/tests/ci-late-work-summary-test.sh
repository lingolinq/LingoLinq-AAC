#!/usr/bin/env bash
# Tests for scripts/ci-late-work-summary.sh (report only: it must always exit 0).
# Run: bash scripts/tests/ci-late-work-summary-test.sh
set -u
cd "$(dirname "$0")/../.." || exit 2
script=scripts/ci-late-work-summary.sh
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fails=0
check() { # description, condition result (0 = pass)
  if [ "$2" -ne 0 ]; then echo "FAIL: $1"; fails=$((fails + 1)); fi
}
run() { # log file -> sets out (stdout), summary (summary file), status
  : > "$tmp/summary"
  out=$(GITHUB_STEP_SUMMARY="$tmp/summary" bash "$script" "$1" "shard test" 2>&1); status=$?
  summary=$(cat "$tmp/summary")
}

# Lines as testem prints them in the job log: console output as JSON, one entry per line.
cat > "$tmp/clean.log" <<'EOF'
ok 1 Chrome 147.0 - [12 ms] - app_state: app_state - should set the board
ok 2 Chrome 147.0 - [9 ms] - Unit | Helper | waitForQueuedStoreFetches: a test that ends with a fetch still queued is failed by setupTest
            {"type":"warn","text":"[queued-fetch] test ended with an Ember Data fetch still queued (await it): Unit | Helper | waitForQueuedStoreFetches: a test that ends with a fetch still queued is failed by setupTest"}
EOF
run "$tmp/clean.log"
check "no retries: exits 0" "$status"
printf '%s' "$out" | grep -q '::warning' ; check "no retries: no warning annotation" "$(( $? == 0 ))"
printf '%s' "$summary" | grep -q 'Retried test attempts (shard test): none' ; check "no retries: summary says none" "$?"
printf '%s' "$summary" | grep -q 'Late work (shard test): none reported' ; check "self-test queued-fetch lines are still left out" "$?"

cat > "$tmp/retry.log" <<'EOF'
            {"type":"warn","text":"[RETRY] persistence-sync - should sync a board :: attempt 1 failed: global failure: TypeError: Cannot read properties of undefined (reading 'settings')"}
ok 778 Chrome 147.0 - [1043 ms] - persistence-sync: persistence-sync - should sync a board
            {"type":"warn","text":"[RETRY] persistence-sync - should back off :: attempt 1 hung"}
ok 779 Chrome 147.0 - [11043 ms] - persistence-sync: persistence-sync - should back off
            {"type":"warn","text":"[owner-gone] late work from an earlier test skipped: speecher"}
EOF
run "$tmp/retry.log"
check "retries: still exits 0 (report only)" "$status"
printf '%s' "$out" | grep -q '::warning title=Retried Ember test attempts (shard test)::2 persistence-sync test attempt' ; check "retries: one warning annotation with the count" "$?"
printf '%s' "$summary" | grep -q 'Retried test attempts (shard test): 2' ; check "retries: summary heading with the count" "$?"
printf '%s' "$summary" | grep -qF "should sync a board :: attempt 1 failed: global failure: TypeError: Cannot read properties of undefined (reading 'settings')" ; check "retries: the discarded failure is listed" "$?"
printf '%s' "$summary" | grep -qF 'should back off :: attempt 1 hung' ; check "retries: a hung attempt is listed" "$?"
printf '%s' "$summary" | grep -qF '[owner-gone] late work from an earlier test skipped: speecher' ; check "late work is still reported alongside retries" "$?"

# Log text that would be a workflow command if it reached stdout, and an escaped quote in a test name.
cat > "$tmp/inject.log" <<'EOF2'
            {"type":"warn","text":"[RETRY] persistence-sync - should keep \"quoted\" boards :: attempt 1 failed: ::add-mask::secret ::error::injected"}
EOF2
run "$tmp/inject.log"
check "log text never reaches stdout: only the fixed warning starts with ::" "$([ "$(printf '%s\n' "$out" | grep -c '^::')" -eq 1 ] && ! printf '%s' "$out" | grep -qF 'add-mask'; echo $?)"
printf '%s' "$summary" | grep -qF 'should keep \"quoted\" boards :: attempt 1 failed: ::add-mask::secret' ; check "an escaped quote does not cut the line short" "$?"

# More than 50 retries: the summary says how many were left out.
for i in $(seq 1 55); do echo '            {"type":"warn","text":"[RETRY] persistence-sync - case '"$i"' :: attempt 1 hung"}'; done > "$tmp/many.log"
run "$tmp/many.log"
printf '%s' "$summary" | grep -qF '(first 50 of 55 shown; the rest are in the raw log)' ; check "over 50 retries: the summary says so" "$?"

# Backticks in log text could close the summary's code block and render the rest as Markdown: they are
# replaced, so the only backtick runs left in the summary are its own fence lines.
cat > "$tmp/ticks.log" <<'EOF3'
            {"type":"warn","text":"[RETRY] persistence-sync - x :: attempt 1 failed: global failure: Error: ```` [link](http://example.com)"}
EOF3
run "$tmp/ticks.log"
check "backticks in log text are replaced in the summary" "$([ "$(printf '%s\n' "$summary" | grep -v '^````$' | grep -c '`')" -eq 0 ]; echo $?)"

run "$tmp/missing.log"
check "missing log: exits 0" "$status"
printf '%s' "$summary" | grep -q 'no test log' ; check "missing log: says so" "$?"

if [ "$fails" -ne 0 ]; then echo "$fails ci-late-work-summary case(s) failed"; exit 1; fi
echo "ci-late-work-summary: all cases passed"
