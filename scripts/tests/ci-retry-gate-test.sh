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

# The exact [RETRY] strings tests/helpers/jasmine.js retryMessage produces, pinned by
# app/frontend/tests/unit/helpers/post-test-settle-test.js ("jasmine retry message"). If the emitter's format
# changes, that test fails; these keep the gate matched to what it pins.
cat > "$tmp/pinned.log" <<'EOF2'
            {"type":"warn","text":"[RETRY] persistence-sync - should sync :: attempt 1 failed: global failure: TypeError: boom | expected 1 to equal 2"}
            {"type":"warn","text":"[RETRY] persistence-sync - should back off :: attempt 2 hung, discarding: global failure: Error: store destroyed"}
            {"type":"warn","text":"[RETRY] persistence-sync - should back off :: attempt 1 hung"}
EOF2
run "$tmp/pinned.log"
check "the pinned retryMessage strings: two discarded global failures fail the job" "$(( status == 1 ? 0 : 1 ))"
check "the pinned retryMessage strings: the count is 2" "$(printf '%s' "$out" | grep -qF '::2 persistence-sync retry attempt(s)'; echo $?)"

# More than 50 discarded global failures: the summary says how many were left out.
for i in $(seq 1 55); do echo '            {"type":"warn","text":"[RETRY] persistence-sync - case '"$i"' :: attempt 1 failed: global failure: Error: x"}'; done > "$tmp/many.log"
run "$tmp/many.log"
check "over 50: the summary says so" "$(printf '%s' "$summary" | grep -qF '(first 50 of 55 shown; the rest are in the raw log)'; echo $?)"

run "$tmp/missing.log"
check "missing log: exits 0" "$status"

# The wiring in .github/workflows/ci.yml, read as YAML (Ruby's standard library, present on the runner): a
# structural check that each Ember job has one gate call ending `|| status=1` with no status reset or early
# `exit 0` after it and the step ending `exit "$status"`; that the test step declares `shell: bash` and has no
# step-level `if:`; and that neither the job nor any step sets continue-on-error (the last two are things no
# run-block test can see). Whether the gate actually fails the job is proven by running the real run blocks:
# scripts/tests/ci-ember-run-blocks-test.sh.
wiring=$(ruby -ryaml -e '
  wf = YAML.load_file(".github/workflows/ci.yml")
  problems = []
  %w[ember-shard ember-full-serial].each do |name|
    job = wf.fetch("jobs").fetch(name)
    problems << "#{name}: job continue-on-error" if job.key?("continue-on-error")
    test_step = job.fetch("steps").find { |st| st["run"].to_s.include?("npx ember test") }
    if test_step.nil?
      problems << "#{name}: no step runs npx ember test"
    else
      problems << "#{name}: the test step does not declare shell: bash (pipefail is what fails the job on a failing test)" unless test_step["shell"] == "bash"
      problems << "#{name}: the test step has its own if:" if test_step.key?("if")
    end
    steps = job.fetch("steps")
    steps.each { |st| problems << "#{name}: step continue-on-error (#{st["name"]})" if st.key?("continue-on-error") }
    calling = steps.select { |st| st["run"].to_s.lines.any? { |l| l =~ /^\s*bash \.\.\/\.\.\/scripts\/ci-retry-gate\.sh / } }
    if calling.length != 1
      problems << "#{name}: #{calling.length} steps call the gate"
      next
    end
    lines = calling.first["run"].lines.map(&:strip).reject { |l| l.empty? || l.start_with?("#") }
    at = lines.index { |l| l.start_with?("bash ../../scripts/ci-retry-gate.sh ") }
    problems << "#{name}: the call does not end with || status=1" unless lines[at] =~ /\A[^|]*\|\| status=1\z/
    after = lines[(at + 1)..]
    problems << "#{name}: status reset or early exit 0 after the call" if after.any? { |l| l =~ /\bstatus=0\b|\bexit 0\b/ }
    problems << "#{name}: the step does not end with exit \"$status\"" unless lines.last == %q(exit "$status")
  end
  print problems.empty? ? "ok" : problems.join("; ")
')
check "ci.yml wires the gate into both Ember jobs so it can fail them (got: $wiring)" "$([ "$wiring" = "ok" ]; echo $?)"

if [ "$fails" -ne 0 ]; then echo "$fails ci-retry-gate case(s) failed"; exit 1; fi
echo "ci-retry-gate: all cases passed"
