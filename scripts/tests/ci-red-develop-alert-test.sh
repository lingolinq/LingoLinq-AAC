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
# becomes many arguments). `api -X GET` (the open-issue list) answers with $FAKE_OPEN (open issue numbers, one per
# line, or nothing); `api -X POST` (the create) answers 77 and whether the label stuck ($FAKE_LABELLED, default
# true); `api .../branches/develop` answers with $FAKE_HEAD. Each
# call fails when its switch is set: FAKE_LIST_FAILS, FAKE_CREATE_FAILS, FAKE_HEAD_FAILS, FAKE_ASSIGN_FAILS (issue
# edit), FAKE_CLOSE_FAILS (issue close; a number fails only that issue's close).
mkdir -p "$tmp/bin"
cat > "$tmp/bin/gh" <<'EOF2'
#!/usr/bin/env bash
(IFS='|'; printf '%s\n' "$*") >> "$FAKE_CALLS"
if [ "$1" = api ]; then
  case "$*" in
    *"-X POST"*) [ -n "${FAKE_CREATE_FAILS:-}" ] && exit 1; printf '77\t%s' "${FAKE_LABELLED:-true}" ;;
    *branches/develop*) [ -n "${FAKE_HEAD_FAILS:-}" ] && exit 1; printf '%s' "${FAKE_HEAD:-}" ;;
    *) [ -n "${FAKE_LIST_FAILS:-}" ] && exit 1; printf '%s' "${FAKE_OPEN:-}" ;;
  esac
fi
if [ "$1" = issue ] && [ "$2" = edit ] && [ -n "${FAKE_ASSIGN_FAILS:-}" ]; then exit 1; fi
if [ "$1" = issue ] && [ "$2" = close ] && [ -n "${FAKE_CLOSE_FAILS:-}" ]; then
  [ "$FAKE_CLOSE_FAILS" = all ] || [ "$FAKE_CLOSE_FAILS" = "$3" ] && exit 1
fi
exit 0
EOF2
chmod +x "$tmp/bin/gh"

run() { # RSPEC EMBER OPEN [ASSIGN_FAILS] -> sets calls, out, status, output (what was written to $GITHUB_OUTPUT).
  # MODE (script argument), ACTOR (default octo-dev), FAKE_HEAD (default the run's SHA) and the FAKE_*_FAILS switches
  # may be set for one call: MODE=close run success success 42
  : > "$tmp/calls"; : > "$tmp/output"
  out=$(PATH="$tmp/bin:$PATH" FAKE_CALLS="$tmp/calls" FAKE_OPEN="$3" FAKE_ASSIGN_FAILS="${4:-}" GITHUB_OUTPUT="$tmp/output" \
    FAKE_CREATE_FAILS="${FAKE_CREATE_FAILS:-}" FAKE_LIST_FAILS="${FAKE_LIST_FAILS:-}" FAKE_HEAD_FAILS="${FAKE_HEAD_FAILS:-}" \
    FAKE_CLOSE_FAILS="${FAKE_CLOSE_FAILS:-}" FAKE_LABELLED="${FAKE_LABELLED:-true}" FAKE_HEAD="${FAKE_HEAD-0123456789abcdef}" REPO=example/repo \
    RUN_URL=https://github.com/example/repo/actions/runs/123 SHA=0123456789abcdef ACTOR="${ACTOR-octo-dev}" RSPEC="$1" \
    EMBER="$2" bash "$script" ${MODE:+"$MODE"} 2>&1); status=$?
  calls=$(cat "$tmp/calls"); output=$(cat "$tmp/output")
}
body() { echo "A push to develop left these required checks red: $1. Commit 012345678, pushed by octo-dev, run https://github.com/example/repo/actions/runs/123. Fix forward or revert; this issue closes itself when a push to develop passes both again."; }
LABEL='label|create|ci: develop red|--repo|example/repo|--color|B60205|--description|A push to develop left rspec or build-and-test red'
CREATE() { echo "api|-X|POST|repos/example/repo/issues|-f|title=CI is red on develop|-f|body=$(body "$1")|-f|labels[]=ci: develop red|--jq|[.number, (.labels | map(.name) | index(\"ci: develop red\") != null)] | @tsv"; }
ASSIGN='issue|edit|77|--repo|example/repo|--add-assignee|octo-dev'
BRANCH='api|repos/example/repo/branches/develop|--jq|.commit.sha'
LIST='api|-X|GET|repos/example/repo/issues|-f|labels=ci: develop red|-f|state=open|-f|per_page=100|--jq|.[] | select(.pull_request == null) | .number'
same() { [ "$1" = "$2" ]; echo $?; }

run success success ""
check "nothing red: exits 0" "$status"
check "nothing red: no gh call" "$(same "$calls" "")"

run failure success ""
check "rspec red, no open issue: exits 0" "$status"
check "rspec red, no open issue: head check, label, list, one create in a single call, then the pusher assigned (exact calls)" "$(same "$calls" "$BRANCH
$LABEL
$LIST
$(CREATE rspec)
$ASSIGN")"

run failure success "" assign-fails
check "the pusher cannot be assigned: exactly one issue is created (a failed assignment never creates again)" "$(same "$calls" "$BRANCH
$LABEL
$LIST
$(CREATE rspec)
$ASSIGN")"
check "... and exits 0" "$status"

FAKE_CREATE_FAILS=1 run failure success ""
check "the create fails: exits non-zero" "$([ "$status" -ne 0 ]; echo $?)"
check "the create fails: it is not tried again, nothing assigned (exact calls)" "$(same "$calls" "$BRANCH
$LABEL
$LIST
$(CREATE rspec)")"

ACTOR="" run failure success ""
check "no pusher: one create, no assignment (exact calls)" "$(same "$calls" "$BRANCH
$LABEL
$LIST
$(CREATE rspec | sed 's/pushed by octo-dev/pushed by unknown/')")"

run success failure "42"
check "build-and-test red with issue 42 open: head check, comment on it and add the pusher, no new issue (exact calls)" "$(same "$calls" "$BRANCH
$LABEL
$LIST
issue|comment|42|--repo|example/repo|--body|$(body build-and-test)
issue|edit|42|--repo|example/repo|--add-assignee|octo-dev")"

run failure failure ""
check "both red: the body names both" "$(printf '%s' "$calls" | grep -qF "|body=$(body 'rspec, build-and-test')|"; echo $?)"

run cancelled skipped ""
check "a gate that did not fail is not red: no gh call" "$(same "$calls" "")"

FAKE_LABELLED=false run failure success ""
check "the create drops the label: exits non-zero (an unlabelled issue would never be found or closed)" "$([ "$status" -ne 0 ]; echo $?)"
check "the create drops the label: still one create, pusher assigned (exact calls)" "$(same "$calls" "$BRANCH
$LABEL
$LIST
$(CREATE rspec)
$ASSIGN")"
check "the create drops the label: says so" "$(printf '%s' "$out" | grep -q 'dropped the label'; echo $?)"

FAKE_LIST_FAILS=1 run failure success ""
check "the open-issue list fails: exits non-zero" "$([ "$status" -ne 0 ]; echo $?)"
check "the open-issue list fails: no create (an unread list never leads to a second issue)" "$(printf '%s' "$calls" | grep -q -e '-X|POST' -e '^issue|'; [ $? -ne 0 ]; echo $?)"

run failure success "$(printf '42\n41')"
check "two issues open: the alert comments on the newest only" "$(printf '%s' "$calls" | grep -c '^issue|comment|' | grep -qx 1; echo $?)"
check "... which is 42" "$(printf '%s' "$calls" | grep -q '^issue|comment|42|'; echo $?)"

FAKE_HEAD=fedcba9876543210 run failure success ""
check "alert, develop has moved on (a newer push): exits 0" "$status"
check "alert, develop has moved on: only the head check, no issue opened or commented (exact calls)" "$(same "$calls" "$BRANCH")"

FAKE_HEAD_FAILS=1 run failure success ""
check "alert, the head cannot be read: exits non-zero" "$([ "$status" -ne 0 ]; echo $?)"
check "alert, the head cannot be read: only the head check (exact calls)" "$(same "$calls" "$BRANCH")"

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

MODE=close FAKE_HEAD_FAILS=1 run success success "42"
check "close, the head read fails: exits non-zero" "$([ "$status" -ne 0 ]; echo $?)"
check "close, the head read fails: only the head check (exact calls)" "$(same "$calls" "$BRANCH")"

MODE=close FAKE_HEAD="" run success success "42"
check "close, the head reads empty: exits non-zero" "$([ "$status" -ne 0 ]; echo $?)"
check "close, the head reads empty: nothing closed" "$(printf '%s' "$calls" | grep -q '^issue|close'; [ $? -ne 0 ]; echo $?)"

MODE=close FAKE_LIST_FAILS=1 run success success "42"
check "close, the list fails: exits non-zero" "$([ "$status" -ne 0 ]; echo $?)"

MODE=close FAKE_CLOSE_FAILS=all run success success "42"
check "close, the close call fails: exits non-zero" "$([ "$status" -ne 0 ]; echo $?)"

MODE=close run success success "$(printf '42\n41')"
check "close, two issues open: both closed (exact calls)" "$(same "$calls" "$BRANCH
$LIST
issue|close|42|--repo|example/repo|--comment|$CLOSE_BODY
issue|close|41|--repo|example/repo|--comment|$CLOSE_BODY")"
check "close, two issues open: exits 0" "$status"

MODE=close FAKE_CLOSE_FAILS=42 run success success "$(printf '42\n41')"
check "close, the first close fails: the second is still closed" "$(printf '%s' "$calls" | grep -q '^issue|close|41|'; echo $?)"
check "close, the first close fails: exits non-zero" "$([ "$status" -ne 0 ]; echo $?)"

# head mode: the develop-head-check job.
MODE=head run success success ""
check "head, the run is develop's head: exits 0" "$status"
check "head, the run is develop's head: writes is_head=true" "$(same "$output" "is_head=true")"
check "head: one call, the head read (exact calls)" "$(same "$calls" "$BRANCH")"

MODE=head FAKE_HEAD=fedcba9876543210 run failure success ""
check "head, develop has moved on: exits 0" "$status"
check "head, develop has moved on: writes is_head=false" "$(same "$output" "is_head=false")"

MODE=head FAKE_HEAD_FAILS=1 run success success ""
check "head, the read fails: exits non-zero" "$([ "$status" -ne 0 ]; echo $?)"
check "head, the read fails: writes nothing" "$(same "$output" "")"

MODE=head FAKE_HEAD="" run success success ""
check "head, the read is empty: exits non-zero and writes nothing" "$([ "$status" -ne 0 ] && [ -z "$output" ]; echo $?)"

for gates in "failure success" "success failure" "success skipped" "cancelled success"; do
  # shellcheck disable=SC2086
  MODE=close run $gates "42"
  check "close with gates $gates: no gh call" "$(same "$calls" "")"
  check "close with gates $gates: exits 0" "$status"
done

MODE=bogus run failure success ""
check "an unknown mode: exits 2" "$([ "$status" -eq 2 ]; echo $?)"
check "an unknown mode: no gh call" "$(same "$calls" "")"

# The wiring, read as YAML, for all three jobs. Each if: is compared exactly (an edit such as || to && would otherwise
# pass and silence the alert when only one gate is red); the steps may not have their own if:; the needs, concurrency
# group, permissions, token and step environment are pinned; and only the alert and close jobs may write issues,
# whether by a job block, write-all, or the workflow's top-level permissions.
wiring=$(ruby -ryaml -e '
  wf = YAML.load_file(".github/workflows/ci.yml")
  jobs = wf.fetch("jobs")
  problems = []
  q = "\x27"
  push_develop = "!cancelled() && github.event_name == #{q}push#{q} && github.ref == #{q}refs/heads/develop#{q}"
  is_head = "needs.develop-head-check.outputs.is_head == #{q}true#{q}"
  group = { "group" => "develop-red-alert", "cancel-in-progress" => false }
  expected = {
    "develop-head-check" => { if: "${{ #{push_develop} }}", needs: %w[build-and-test rspec],
      concurrency: nil, permissions: { "contents" => "read" }, run: "bash scripts/ci-red-develop-alert.sh head",
      env: %w[GH_TOKEN REPO SHA] },
    "develop-red-alert" => { if: "${{ #{push_develop} && #{is_head} && (needs.rspec.result == #{q}failure#{q} || needs.build-and-test.result == #{q}failure#{q}) }}",
      needs: %w[build-and-test develop-head-check rspec], concurrency: group,
      permissions: { "contents" => "read", "issues" => "write" }, run: "bash scripts/ci-red-develop-alert.sh",
      env: %w[ACTOR EMBER GH_TOKEN REPO RSPEC RUN_URL SHA] },
    "develop-green-close" => { if: "${{ #{push_develop} && #{is_head} && needs.rspec.result == #{q}success#{q} && needs.build-and-test.result == #{q}success#{q} }}",
      needs: %w[build-and-test develop-head-check rspec], concurrency: group,
      permissions: { "contents" => "read", "issues" => "write" }, run: "bash scripts/ci-red-develop-alert.sh close",
      env: %w[EMBER GH_TOKEN REPO RSPEC RUN_URL SHA] },
  }
  expected.each do |name, want|
    job = jobs[name]
    if job.nil?
      problems << "no #{name} job"
      next
    end
    problems << "#{name} if: is not exactly #{want[:if]} (got #{job["if"]})" unless job["if"] == want[:if]
    problems << "#{name} needs must be #{want[:needs]}" unless Array(job["needs"]).sort == want[:needs]
    problems << "#{name} concurrency must be #{want[:concurrency].inspect} (got #{job["concurrency"].inspect})" unless job["concurrency"] == want[:concurrency]
    problems << "#{name} permissions must be #{want[:permissions]} (got #{job["permissions"]})" unless job["permissions"] == want[:permissions]
    problems << "#{name} may not set continue-on-error" if job.key?("continue-on-error")
    problems << "#{name} may not name an environment" if job.key?("environment")
    steps = job.fetch("steps")
    steps.each { |st| problems << "#{name} step #{st["name"]} has its own if:" if st.key?("if"); problems << "#{name} step #{st["name"]} sets continue-on-error" if st.key?("continue-on-error") }
    step = steps.find { |st| st["run"].to_s.strip == want[:run] }
    if step.nil?
      problems << "no #{name} step runs #{want[:run]}"
      next
    end
    env = step["env"] || {}
    problems << "#{name} step env must be exactly #{want[:env]} (got #{env.keys.sort})" unless env.keys.sort == want[:env]
    problems << "#{name} GH_TOKEN must be github.token" unless env["GH_TOKEN"] == "${{ github.token }}"
    problems << "#{name} SHA must be github.sha" unless env["SHA"] == "${{ github.sha }}"
    problems << "#{name} REPO must be github.repository" unless env["REPO"] == "${{ github.repository }}"
    if want[:env].include?("RSPEC")
      problems << "#{name} RSPEC must be needs.rspec.result" unless env["RSPEC"] == "${{ needs.rspec.result }}"
      problems << "#{name} EMBER must be needs.build-and-test.result" unless env["EMBER"] == "${{ needs.build-and-test.result }}"
    end
    problems << "#{name} ACTOR must be github.actor" if want[:env].include?("ACTOR") && env["ACTOR"] != "${{ github.actor }}"
  end
  head = jobs["develop-head-check"]
  if head
    step = head.fetch("steps").find { |st| st["run"].to_s.strip == "bash scripts/ci-red-develop-alert.sh head" }
    problems << "develop-head-check step id must be head" unless step && step["id"] == "head"
    problems << "develop-head-check outputs must be exactly is_head from steps.head" unless head["outputs"] == { "is_head" => "${{ steps.head.outputs.is_head }}" }
  end
  problems << "top-level permissions must be exactly contents: read (got #{wf["permissions"]})" unless wf["permissions"] == { "contents" => "read" }
  writers = jobs.select { |_, j| j.is_a?(Hash) && j.key?("permissions") && !(j["permissions"].is_a?(Hash) && %w[read none].include?(j["permissions"].fetch("issues", "none"))) }.keys.sort
  problems << "only develop-red-alert and develop-green-close may write issues (got #{writers})" unless writers == %w[develop-green-close develop-red-alert]
  print problems.empty? ? "ok" : problems.join("; ")
')
check "ci.yml wiring (got: $wiring)" "$([ "$wiring" = "ok" ]; echo $?)"

if [ "$fails" -ne 0 ]; then echo "$fails ci-red-develop-alert case(s) failed"; exit 1; fi
echo "ci-red-develop-alert: all cases passed"
