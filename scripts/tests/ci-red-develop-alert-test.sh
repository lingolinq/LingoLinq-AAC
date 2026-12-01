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

# A fake gh: records each call's arguments (one line per call) and answers `issue list` with $FAKE_OPEN.
mkdir -p "$tmp/bin"
cat > "$tmp/bin/gh" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$FAKE_CALLS"
if [ "$1" = issue ] && [ "$2" = list ]; then printf '%s' "${FAKE_OPEN:-}"; fi
exit 0
EOF
chmod +x "$tmp/bin/gh"

run() { # RSPEC EMBER OPEN -> sets calls, out, status
  : > "$tmp/calls"
  out=$(PATH="$tmp/bin:$PATH" FAKE_CALLS="$tmp/calls" FAKE_OPEN="$3" REPO=example/repo \
    RUN_URL=https://github.com/example/repo/actions/runs/123 SHA=0123456789abcdef RSPEC="$1" EMBER="$2" \
    bash "$script" 2>&1); status=$?
  calls=$(cat "$tmp/calls")
}

run success success ""
check "nothing red: exits 0" "$status"
check "nothing red: no gh call" "$([ -z "$calls" ]; echo $?)"

run failure success ""
check "rspec red, no open issue: exits 0" "$status"
check "... opens the issue with its title and label" "$(printf '%s' "$calls" | grep -qF 'issue create --repo example/repo --title CI is red on develop --label ci: develop red'; echo $?)"
check "... names rspec, the commit and the run" "$(printf '%s' "$calls" | grep -F 'issue create' | grep -qF 'left these required checks red: rspec. Commit 012345678, run https://github.com/example/repo/actions/runs/123.'; echo $?)"
check "... does not comment" "$(printf '%s' "$calls" | grep -q 'issue comment'; [ $? -ne 0 ]; echo $?)"

run success failure "42"
check "build-and-test red with an open issue: comments on it" "$(printf '%s' "$calls" | grep -qF 'issue comment 42 --repo example/repo --body A push to develop left these required checks red: build-and-test.'; echo $?)"
check "... does not open another" "$(printf '%s' "$calls" | grep -q 'issue create'; [ $? -ne 0 ]; echo $?)"

run failure failure ""
check "both red: the body lists both" "$(printf '%s' "$calls" | grep -qF 'red: rspec, build-and-test. Commit'; echo $?)"

run cancelled skipped ""
check "a cancelled or skipped gate is not a red one: no gh call" "$([ -z "$calls" ]; echo $?)"

# The wiring, read as YAML: the alert job runs only on pushes to develop when a gate failed, needs both gates, may
# write issues and nothing else, and runs the script; ember-full-serial carries its required name only on PRs to
# staging (the trial PR in the task log shows GitHub using that name for a skipped job).
wiring=$(ruby -ryaml -e '
  wf = YAML.load_file(".github/workflows/ci.yml")
  jobs = wf.fetch("jobs")
  problems = []
  job = jobs["develop-red-alert"]
  if job.nil?
    problems << "no develop-red-alert job"
  else
    cond = job["if"].to_s
    problems << "needs rspec and build-and-test" unless Array(job["needs"]).sort == %w[build-and-test rspec]
    ["always()", "github.event_name == \x27push\x27", "github.ref == \x27refs/heads/develop\x27", "needs.rspec.result == \x27failure\x27", "needs.build-and-test.result == \x27failure\x27"].each do |part|
      problems << "if: lacks #{part}" unless cond.include?(part)
    end
    perms = job["permissions"] || {}
    problems << "permissions must be contents: read and issues: write only (got #{perms})" unless perms == { "contents" => "read", "issues" => "write" }
    problems << "does not run scripts/ci-red-develop-alert.sh" unless job.fetch("steps").any? { |s| s["run"].to_s.strip == "bash scripts/ci-red-develop-alert.sh" }
  end
  # A skipped job shows its raw name text, so both jobs that report the required check use an expression name.
  expected_name = "${{ \x27ember-full-serial\x27 }}"
  full = jobs.fetch("ember-full-serial")
  problems << "ember-full-serial name must be #{expected_name} (got #{full["name"]})" unless full["name"] == expected_name
  docs = jobs["ember-full-serial-docs-only"]
  if docs.nil?
    problems << "no ember-full-serial-docs-only job"
  else
    problems << "ember-full-serial-docs-only name must be #{expected_name}" unless docs["name"] == expected_name
    problems << "ember-full-serial-docs-only must run only for docs-only staging PRs" unless docs["if"].to_s.include?("needs.ember-shard-scope.outputs.run == \x27false\x27") && docs["if"].to_s.include?("github.base_ref == \x27staging\x27")
    problems << "the real job must not run for docs-only PRs" unless full["if"].to_s.include?("needs.ember-shard-scope.outputs.run != \x27false\x27")
    problems << "ember-full-serial-docs-only must run no tests" if docs.fetch("steps").any? { |s| s["run"].to_s.include?("ember test") }
  end
  print problems.empty? ? "ok" : problems.join("; ")
')
check "ci.yml wiring (got: $wiring)" "$([ "$wiring" = "ok" ]; echo $?)"

if [ "$fails" -ne 0 ]; then echo "$fails ci-red-develop-alert case(s) failed"; exit 1; fi
echo "ci-red-develop-alert: all cases passed"
