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
# becomes many arguments). `api` answers with $FAKE_OPEN (the open issue's number, or nothing); `issue create` with
# --assignee fails when $FAKE_ASSIGN_FAILS is set.
mkdir -p "$tmp/bin"
cat > "$tmp/bin/gh" <<'EOF'
#!/usr/bin/env bash
(IFS='|'; printf '%s\n' "$*") >> "$FAKE_CALLS"
if [ "$1" = api ]; then printf '%s' "${FAKE_OPEN:-}"; fi
if [ "$1" = issue ] && [ "$2" = create ] && [ -n "${FAKE_ASSIGN_FAILS:-}" ]; then
  for a in "$@"; do [ "$a" = --assignee ] && exit 1; done
fi
exit 0
EOF
chmod +x "$tmp/bin/gh"

run() { # RSPEC EMBER OPEN [ASSIGN_FAILS] -> sets calls, out, status
  : > "$tmp/calls"
  out=$(PATH="$tmp/bin:$PATH" FAKE_CALLS="$tmp/calls" FAKE_OPEN="$3" FAKE_ASSIGN_FAILS="${4:-}" REPO=example/repo \
    RUN_URL=https://github.com/example/repo/actions/runs/123 SHA=0123456789abcdef ACTOR=octo-dev RSPEC="$1" EMBER="$2" \
    bash "$script" 2>&1); status=$?
  calls=$(cat "$tmp/calls")
}
body() { echo "A push to develop left these required checks red: $1. Commit 012345678, pushed by octo-dev, run https://github.com/example/repo/actions/runs/123. Fix forward or revert, then close this issue once develop's run is green again."; }
LABEL='label|create|ci: develop red|--repo|example/repo|--color|B60205|--description|A push to develop left rspec or build-and-test red'
LIST='api|-X|GET|repos/example/repo/issues|-f|labels=ci: develop red|-f|state=open|-f|per_page=100|--jq|[.[] | select(.pull_request == null)][0].number // empty'
same() { [ "$1" = "$2" ]; echo $?; }

run success success ""
check "nothing red: exits 0" "$status"
check "nothing red: no gh call" "$(same "$calls" "")"

run failure success ""
check "rspec red, no open issue: exits 0" "$status"
check "rspec red, no open issue: label, list, then one issue assigned to the pusher (exact calls)" "$(same "$calls" "$LABEL
$LIST
issue|create|--repo|example/repo|--title|CI is red on develop|--label|ci: develop red|--assignee|octo-dev|--body|$(body rspec)")"

run failure success "" assign-fails
check "the pusher cannot be assigned: the issue is still opened, unassigned" "$(same "$calls" "$LABEL
$LIST
issue|create|--repo|example/repo|--title|CI is red on develop|--label|ci: develop red|--assignee|octo-dev|--body|$(body rspec)
issue|create|--repo|example/repo|--title|CI is red on develop|--label|ci: develop red|--body|$(body rspec)")"
check "... and exits 0" "$status"

run success failure "42"
check "build-and-test red with issue 42 open: comment on it and add the pusher, no new issue (exact calls)" "$(same "$calls" "$LABEL
$LIST
issue|comment|42|--repo|example/repo|--body|$(body build-and-test)
issue|edit|42|--repo|example/repo|--add-assignee|octo-dev")"

run failure failure ""
check "both red: the body names both" "$(printf '%s' "$calls" | grep -qF "|--body|$(body 'rspec, build-and-test')"; echo $?)"

run cancelled skipped ""
check "a gate that did not fail is not red: no gh call" "$(same "$calls" "")"

# The wiring, read as YAML. The if: is compared exactly (an edit such as || to && would otherwise pass and silence the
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
  print problems.empty? ? "ok" : problems.join("; ")
')
check "ci.yml wiring (got: $wiring)" "$([ "$wiring" = "ok" ]; echo $?)"

if [ "$fails" -ne 0 ]; then echo "$fails ci-red-develop-alert case(s) failed"; exit 1; fi
echo "ci-red-develop-alert: all cases passed"
