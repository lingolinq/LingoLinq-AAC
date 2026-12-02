#!/usr/bin/env bash
# Tests for scripts/ci-red-develop-alert.sh and its wiring in .github/workflows/ci.yml.
# Run: bash scripts/tests/ci-red-develop-alert-test.sh
set -u
cd "$(dirname "$0")/../.." || exit 2
script=scripts/ci-red-develop-alert.sh
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fails=0
check() { if [ "$2" -ne 0 ]; then echo "FAIL: $1"; fails=$((fails + 1)); fi; }

# A fake gh. Each call is one line, its arguments joined with "|" so word splitting shows (an unquoted title or body
# becomes many arguments). `api -X GET` (the open-issue list) answers with $FAKE_OPEN (the open issue's number, or
# nothing); `api -X POST` (the create) answers 77, or fails when $FAKE_CREATE_FAILS is set; `api .../branches/develop`
# answers with $FAKE_HEAD; `issue edit --add-assignee` fails when $FAKE_ASSIGN_FAILS is set.
mkdir -p "$tmp/bin"
cat > "$tmp/bin/gh" <<'EOF2'
#!/usr/bin/env bash
(IFS='|'; printf '%s\n' "$*") >> "$FAKE_CALLS"
if [ "$1" = api ]; then
  case "$*" in
    *"-X POST"*) [ -n "${FAKE_CREATE_FAILS:-}" ] && exit 1; printf '77' ;;
    *branches/develop*) printf '%s' "${FAKE_HEAD:-}" ;;
    *) printf '%s' "${FAKE_OPEN:-}" ;;
  esac
fi
if [ "$1" = issue ] && [ "$2" = edit ] && [ -n "${FAKE_ASSIGN_FAILS:-}" ]; then exit 1; fi
exit 0
EOF2
chmod +x "$tmp/bin/gh"

run() { # RSPEC EMBER OPEN [ASSIGN_FAILS] -> sets calls, out, status. MODE (script argument), ACTOR (default octo-dev),
  # FAKE_HEAD (default the run's SHA) and FAKE_CREATE_FAILS may be set for one call: MODE=close run success success 42
  : > "$tmp/calls"
  out=$(PATH="$tmp/bin:$PATH" FAKE_CALLS="$tmp/calls" FAKE_OPEN="$3" FAKE_ASSIGN_FAILS="${4:-}" \
    FAKE_CREATE_FAILS="${FAKE_CREATE_FAILS:-}" FAKE_HEAD="${FAKE_HEAD-0123456789abcdef}" REPO=example/repo \
    RUN_URL=https://github.com/example/repo/actions/runs/123 SHA=0123456789abcdef ACTOR="${ACTOR-octo-dev}" RSPEC="$1" \
    EMBER="$2" bash "$script" ${MODE:+"$MODE"} 2>&1); status=$?
  calls=$(cat "$tmp/calls")
}
body() { echo "A push to develop left these required checks red: $1. Commit 012345678, pushed by octo-dev, run https://github.com/example/repo/actions/runs/123. Fix forward or revert, then close this issue once develop's run is green again."; }
LABEL='label|create|ci: develop red|--repo|example/repo|--color|B60205|--description|A push to develop left rspec or build-and-test red'
CREATE() { echo "api|-X|POST|repos/example/repo/issues|-f|title=CI is red on develop|-f|body=$(body "$1")|-f|labels[]=ci: develop red|--jq|.number"; }
ASSIGN='issue|edit|77|--repo|example/repo|--add-assignee|octo-dev'
BRANCH='api|repos/example/repo/branches/develop|--jq|.commit.sha'
LIST='api|-X|GET|repos/example/repo/issues|-f|labels=ci: develop red|-f|state=open|-f|per_page=100|--jq|[.[] | select(.pull_request == null)][0].number // empty'
same() { [ "$1" = "$2" ]; echo $?; }

run success success ""
check "nothing red: exits 0" "$status"
check "nothing red: no gh call" "$(same "$calls" "")"

run failure success ""
check "rspec red, no open issue: exits 0" "$status"
check "rspec red, no open issue: label, list, one create in a single call, then the pusher assigned (exact calls)" "$(same "$calls" "$LABEL
$LIST
$(CREATE rspec)
$ASSIGN")"

run failure success "" assign-fails
check "the pusher cannot be assigned: exactly one issue is created (a failed assignment never creates again)" "$(same "$calls" "$LABEL
$LIST
$(CREATE rspec)
$ASSIGN")"
check "... and exits 0" "$status"

FAKE_CREATE_FAILS=1 run failure success ""
check "the create fails: exits non-zero" "$([ "$status" -ne 0 ]; echo $?)"
check "the create fails: it is not tried again, nothing assigned (exact calls)" "$(same "$calls" "$LABEL
$LIST
$(CREATE rspec)")"

ACTOR="" run failure success ""
check "no pusher: one create, no assignment (exact calls)" "$(same "$calls" "$LABEL
$LIST
$(CREATE rspec | sed 's/pushed by octo-dev/pushed by unknown/')")"

run success failure "42"
check "build-and-test red with issue 42 open: comment on it and add the pusher, no new issue (exact calls)" "$(same "$calls" "$LABEL
$LIST
issue|comment|42|--repo|example/repo|--body|$(body build-and-test)
issue|edit|42|--repo|example/repo|--add-assignee|octo-dev")"

run failure failure ""
check "both red: the body names both" "$(printf '%s' "$calls" | grep -qF "|body=$(body 'rspec, build-and-test')|"; echo $?)"

run cancelled skipped ""
check "a gate that did not fail is not red: no gh call" "$(same "$calls" "")"

# close mode: the develop-green-close job, after both gates passed.
CLOSE_BODY='develop is green again: rspec and build-and-test passed at commit 012345678, run https://github.com/example/repo/actions/runs/123. Closing this issue.'

MODE=close run success success "42"
check "close, both green, issue 42 open, the run is develop's head: exits 0" "$status"
check "close, both green, issue 42 open: head check, list, then close 42 with a comment (exact calls)" "$(same "$calls" "$BRANCH
$LIST
issue|close|42|--repo|example/repo|--comment|$CLOSE_BODY")"

MODE=close run success success ""
check "close, both green, no open issue: exits 0" "$status"
check "close, both green, no open issue: head check and list only (exact calls)" "$(same "$calls" "$BRANCH
$LIST")"

MODE=close FAKE_HEAD=fedcba9876543210 run success success "42"
check "close, develop has moved on (a newer push): exits 0" "$status"
check "close, develop has moved on: only the head check, the issue stays open (exact calls)" "$(same "$calls" "$BRANCH")"

MODE=close FAKE_HEAD="" run success success "42"
check "close, the head cannot be read: nothing closed" "$(printf '%s' "$calls" | grep -q '^issue|close'; [ $? -ne 0 ]; echo $?)"

for gates in "failure success" "success failure" "success skipped" "cancelled success"; do
  # shellcheck disable=SC2086
  MODE=close run $gates "42"
  check "close with gates $gates: no gh call" "$(same "$calls" "")"
  check "close with gates $gates: exits 0" "$status"
done

MODE=bogus run failure success ""
check "an unknown mode: exits 2" "$([ "$status" -eq 2 ]; echo $?)"
check "an unknown mode: no gh call" "$(same "$calls" "")"

# The wiring, read as YAML, for both jobs. Each if: is compared exactly (an edit such as || to && would otherwise pass and silence the
# alert when only one gate is red), the steps may not have their own if:, and the concurrency group, permissions and
# environment are pinned.
wiring=$(ruby -ryaml -e '
  wf = YAML.load_file(".github/workflows/ci.yml")
  job = wf.fetch("jobs")["develop-red-alert"]
  problems = []
  if job.nil?
    problems << "no develop-red-alert job"
  else
    expected_if = "${{ !cancelled() && github.event_name == \x27push\x27 && github.ref == \x27refs/heads/develop\x27 && (needs.rspec.result == \x27failure\x27 || needs.build-and-test.result == \x27failure\x27) }}"
    problems << "if: is not exactly #{expected_if} (got #{job["if"]})" unless job["if"] == expected_if
    problems << "needs must be rspec and build-and-test" unless Array(job["needs"]).sort == %w[build-and-test rspec]
    problems << "concurrency must be develop-red-alert, not cancelling" unless job["concurrency"] == { "group" => "develop-red-alert", "cancel-in-progress" => false }
    problems << "permissions must be contents: read and issues: write only (got #{job["permissions"]})" unless job["permissions"] == { "contents" => "read", "issues" => "write" }
    problems << "the job may not set continue-on-error" if job.key?("continue-on-error")
    steps = job.fetch("steps")
    steps.each { |st| problems << "step #{st["name"]} has its own if:" if st.key?("if"); problems << "step #{st["name"]} sets continue-on-error" if st.key?("continue-on-error") }
    alert = steps.find { |st| st["run"].to_s.strip == "bash scripts/ci-red-develop-alert.sh" }
    if alert.nil?
      problems << "no step runs bash scripts/ci-red-develop-alert.sh"
    else
      problems << "the step env must be exactly GH_TOKEN REPO RUN_URL SHA ACTOR RSPEC EMBER" unless alert["env"].keys.sort == %w[ACTOR EMBER GH_TOKEN REPO RSPEC RUN_URL SHA]
      problems << "RSPEC must be needs.rspec.result" unless alert["env"]["RSPEC"] == "${{ needs.rspec.result }}"
      problems << "EMBER must be needs.build-and-test.result" unless alert["env"]["EMBER"] == "${{ needs.build-and-test.result }}"
      problems << "ACTOR must be github.actor" unless alert["env"]["ACTOR"] == "${{ github.actor }}"
    end
  end
  close = wf.fetch("jobs")["develop-green-close"]
  if close.nil?
    problems << "no develop-green-close job"
  else
    expected_if = "${{ !cancelled() && github.event_name == \x27push\x27 && github.ref == \x27refs/heads/develop\x27 && needs.rspec.result == \x27success\x27 && needs.build-and-test.result == \x27success\x27 }}"
    problems << "close if: is not exactly #{expected_if} (got #{close["if"]})" unless close["if"] == expected_if
    problems << "close needs must be rspec and build-and-test" unless Array(close["needs"]).sort == %w[build-and-test rspec]
    problems << "close concurrency must be the alert group develop-red-alert, not cancelling" unless close["concurrency"] == { "group" => "develop-red-alert", "cancel-in-progress" => false }
    problems << "close permissions must be contents: read and issues: write only (got #{close["permissions"]})" unless close["permissions"] == { "contents" => "read", "issues" => "write" }
    problems << "the close job may not set continue-on-error" if close.key?("continue-on-error")
    steps = close.fetch("steps")
    steps.each { |st| problems << "close step #{st["name"]} has its own if:" if st.key?("if"); problems << "close step #{st["name"]} sets continue-on-error" if st.key?("continue-on-error") }
    step = steps.find { |st| st["run"].to_s.strip == "bash scripts/ci-red-develop-alert.sh close" }
    if step.nil?
      problems << "no step runs bash scripts/ci-red-develop-alert.sh close"
    else
      problems << "the close step env must be exactly GH_TOKEN REPO RUN_URL SHA RSPEC EMBER" unless step["env"].keys.sort == %w[EMBER GH_TOKEN REPO RSPEC RUN_URL SHA]
      problems << "close RSPEC must be needs.rspec.result" unless step["env"]["RSPEC"] == "${{ needs.rspec.result }}"
      problems << "close EMBER must be needs.build-and-test.result" unless step["env"]["EMBER"] == "${{ needs.build-and-test.result }}"
      problems << "close SHA must be github.sha" unless step["env"]["SHA"] == "${{ github.sha }}"
    end
  end
  writers = wf.fetch("jobs").select { |_, j| j.is_a?(Hash) && j["permissions"].is_a?(Hash) && j["permissions"]["issues"] == "write" }.keys.sort
  problems << "only develop-red-alert and develop-green-close may write issues (got #{writers})" unless writers == %w[develop-green-close develop-red-alert]
  print problems.empty? ? "ok" : problems.join("; ")
')
check "ci.yml wiring (got: $wiring)" "$([ "$wiring" = "ok" ]; echo $?)"

if [ "$fails" -ne 0 ]; then echo "$fails ci-red-develop-alert case(s) failed"; exit 1; fi
echo "ci-red-develop-alert: all cases passed"
