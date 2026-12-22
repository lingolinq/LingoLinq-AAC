#!/usr/bin/env bash
# Runs the REAL Ember test run blocks from .github/workflows/ci.yml (the shard step and the full serial step)
# against canned test logs, the way GitHub runs them: in the shell the step declares (`shell: bash` is
# `bash --noprofile --norc -eo pipefail`; no shell is `bash -e`; `sh` is `sh -e`), working directory
# app/frontend, with only `npx ember test` replaced by printing the canned log. Checks the outcome a change to
# the block could break: a failing test fails the job (which needs pipefail, since the test output goes through
# `tee`), a retry that discarded a global failure fails the job, other retries do not, an ordinary failure
# fails without the timing banner, and a real timing finding raises the banner even near the start of a long
# log. Run: bash scripts/tests/ci-ember-run-blocks-test.sh   (CI_YML=<file> to test another copy of ci.yml)
set -u
# A relative CI_YML is resolved against the directory the test was started from, before the cd below.
ci_yml=""
if [ -n "${CI_YML:-}" ]; then case "$CI_YML" in /*) ci_yml=$CI_YML ;; *) ci_yml="$(pwd)/$CI_YML" ;; esac; fi
cd "$(dirname "$0")/../.." || exit 2
repo=$(pwd)
[ -n "$ci_yml" ] || ci_yml="$repo/.github/workflows/ci.yml"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fails=0
check() { if [ "$2" -ne 0 ]; then echo "FAIL: $1"; fails=$((fails + 1)); fi; }

# Extract each job's test step (the first step whose run block contains `npx ember test`) into a file, and the
# command GitHub would run it with into <file>.shell.
ruby -ryaml -e '
  wf = YAML.load_file(ARGV[0])
  { "ember-shard" => ARGV[1], "ember-full-serial" => ARGV[2] }.each do |job, out|
    step = wf.fetch("jobs").fetch(job).fetch("steps").find { |s| s["run"].to_s.include?("npx ember test") }
    File.write(out, step ? step["run"] : "")
    shell = case step && step["shell"]
            when "bash" then "bash --noprofile --norc -eo pipefail"
            when nil then "bash -e"
            when "sh" then "sh -e"
            else "unsupported-shell"
            end
    File.write(out + ".shell", shell)
  end
' "$ci_yml" "$tmp/shard.sh" "$tmp/full.sh" || { echo "FAIL: could not read $ci_yml"; exit 1; }

# A canned log in testem's shape. $1 = shard|full, $2 = number of passing tests, then extra lines (stdin).
make_log() {
  local kind=$1 n=$2 extra i
  extra=$(cat)
  if [ "$kind" = shard ]; then echo "            {\"type\":\"log\",\"text\":\"[SHARD] selected=$((n + ${3:-0})) registered=9999\"}"
  else echo "            {\"type\":\"log\",\"text\":\"[SUITE] selected=$((n + ${3:-0})) registered=$((n + ${3:-0}))\"}"; fi
  echo '            {"type":"log","text":"[timing-strict] on"}'
  printf '%s\n' "$extra"
  for i in $(seq 1 "$n"); do echo "ok $((i + ${3:-0})) Chrome 147.0 - [3 ms] - Unit | Helper | leak check: in a timing-strict run a read on a destroyed service fails the test $i"; done
  echo "# tests $((n + ${3:-0}))"
}

# $1 = shard|full, $2 = log file, $3 = exit status the fake ember test returns. Sets rc, out.
run_block() {
  local kind=$1 log=$2 code=$3 block work shell_cmd
  block="$tmp/$kind.sh"
  shell_cmd=$(cat "$block.shell")
  work=$(mktemp -d "$tmp/run.XXXXXX")
  mkdir -p "$work/app/frontend"
  ln -s "$repo/scripts" "$work/scripts"
  : > "$tmp/summary"
  # shellcheck disable=SC2086 # $shell_cmd is a command and its flags
  out=$(cd "$work/app/frontend" && \
    SHARD=main SHARD_QUERY="pool=exclude&timingStrict=1" GITHUB_STEP_SUMMARY="$tmp/summary" FAKE_LOG="$log" FAKE_CODE="$code" \
    $shell_cmd -c 'npx() { cat "$FAKE_LOG"; return "$FAKE_CODE"; }; '"$(cat "$block")" 2>&1); rc=$?
}

for kind in shard full; do
  # 1. Clean run: passes.
  make_log "$kind" 3 < /dev/null > "$tmp/clean.log"
  run_block "$kind" "$tmp/clean.log" 0
  check "$kind: a clean run passes (rc $rc)" "$rc"

  # 2. A retry that discarded a global failure: fails, with the gate's annotation and no timing banner.
  printf '%s\n' '            {"type":"warn","text":"[RETRY] persistence-sync - should sync :: attempt 1 failed: global failure: TypeError: boom"}' \
    | make_log "$kind" 3 > "$tmp/global.log"
  run_block "$kind" "$tmp/global.log" 0
  check "$kind: a retry that discarded a global failure fails the job (rc $rc)" "$([ "$rc" -ne 0 ]; echo $?)"
  check "$kind: ... with the gate's annotation" "$(printf '%s' "$out" | grep -q 'Retry discarded a global failure'; echo $?)"
  check "$kind: ... and no timing banner" "$(printf '%s' "$out" | grep -q 'Timing finding'; [ $? -ne 0 ]; echo $?)"

  # 3. A retry after a hang only: passes (a warning, not a failure).
  printf '%s\n' '            {"type":"warn","text":"[RETRY] persistence-sync - should back off :: attempt 1 hung"}' \
    | make_log "$kind" 3 > "$tmp/hang.log"
  run_block "$kind" "$tmp/hang.log" 0
  check "$kind: a retry after a hang passes (rc $rc)" "$rc"
  check "$kind: ... with the retry warning" "$(printf '%s' "$out" | grep -q '::warning title=Retried Ember test attempts'; echo $?)"

  # 4. An ordinary failure: fails, without the timing banner (passing leak-check helper names match its regex).
  printf '%s\n' 'not ok 1 Chrome 147.0 - [3 ms] - app_state: a plain failure' '    message: >' '        expected 1 to equal 2' \
    | make_log "$kind" 3 1 > "$tmp/ordinary.log"
  run_block "$kind" "$tmp/ordinary.log" 1
  check "$kind: an ordinary failure fails the job (rc $rc)" "$([ "$rc" -ne 0 ]; echo $?)"
  check "$kind: ... without the timing banner" "$(printf '%s' "$out" | grep -q 'Timing finding'; [ $? -ne 0 ]; echo $?)"

  # 5. A real timing finding near the START of a long log: fails WITH the banner under pipefail. The finding is
  #    followed by about 13 MB of console lines (not test results). A pipe that breaks under pipefail (a reader
  #    that stops at the first match) needs more than about 64 KiB of such lines after the match to show; a real
  #    full serial run has about 140 KB of them, so this is well past both.
  { printf '%s\n' 'not ok 1 Chrome 147.0 - [3 ms] - app_state: a leaky test' '    message: >' '        an Ember Data fetch was still queued when this test ended: await it'
    seq 1 100000 | sed 's/.*/            {"type":"log","text":"console output line & from a later test, padding the log to a full run size"}/'
  } | make_log "$kind" 3 1 > "$tmp/timing.log"
  run_block "$kind" "$tmp/timing.log" 1
  check "$kind: a timing finding near the start of a long log fails the job (rc $rc)" "$([ "$rc" -ne 0 ]; echo $?)"
  check "$kind: ... and raises the timing banner" "$(printf '%s' "$out" | grep -q '::error title=Timing finding'; echo $?)"

  # 5b. A failing test whose NAME contains the banner's phrase, with an ordinary message: no banner (test result
  #     lines, ok or not ok, are never read as findings).
  printf '%s\n' 'not ok 1 Chrome 147.0 - [3 ms] - Unit | Helper | leak check: in a timing-strict run a read on a destroyed service fails the test' '    message: >' '        expected 1 to equal 2' \
    | make_log "$kind" 3 1 > "$tmp/namedfail.log"
  run_block "$kind" "$tmp/namedfail.log" 1
  check "$kind: a failing test whose name has the banner's phrase raises no timing banner" "$(printf '%s' "$out" | grep -q 'Timing finding'; [ $? -ne 0 ]; echo $?)"

  # 6. The other banner wording (a read on a destroyed service, from tests/helpers/leak-check.js), with a failing
  #    test whose NAME also contains the phrase: the message line raises the banner; the name alone would not.
  { printf '%s\n' 'not ok 1 Chrome 147.0 - [3 ms] - Unit | Helper | leak check: in a timing-strict run a read on a destroyed service fails the test' '    message: >' '        leak check: read app_state.currentUser on a destroyed service @ app_state'
    seq 1 100000 | sed 's/.*/            {"type":"log","text":"console output line & from a later test, padding the log to a full run size"}/'
  } | make_log "$kind" 3 1 > "$tmp/leakread.log"
  run_block "$kind" "$tmp/leakread.log" 1
  check "$kind: a destroyed-service read near the start of a long log raises the timing banner" "$(printf '%s' "$out" | grep -q '::error title=Timing finding'; echo $?)"

  # 7. A failing test the fake ember run reports with exit 1: fails the job. This needs pipefail (the output goes
  #    through tee), so it fails if the step loses `shell: bash`.
  printf '%s\n' 'not ok 1 Chrome 147.0 - [3 ms] - app_state: broken' '    message: >' '        expected 1 to equal 2' \
    | make_log "$kind" 3 1 > "$tmp/broken.log"
  run_block "$kind" "$tmp/broken.log" 1
  check "$kind: a failing test fails the job in the step's declared shell (rc $rc)" "$([ "$rc" -ne 0 ]; echo $?)"
done

if [ "$fails" -ne 0 ]; then echo "$fails ci-ember-run-blocks case(s) failed"; exit 1; fi
echo "ci-ember-run-blocks: all cases passed"
