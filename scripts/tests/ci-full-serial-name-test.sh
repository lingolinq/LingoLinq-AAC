#!/usr/bin/env bash
# Pins how the required `ember-full-serial` check is named in .github/workflows/ci.yml. GitHub evaluates a job's
# name when the job runs; a skipped job's check shows the raw expression text when the expression references a
# context (trial PR #1452). Staging requires `ember-full-serial`, and a skipped check under that name passes, so:
# - ember-full-serial and ember-full-serial-docs-only both use a name expression that references a context and
#   evaluates to `ember-full-serial` (never a plain name or a plain literal expression, which skipped jobs keep);
# - the real job runs only on staging PRs the scope classifier did not call docs-only, the docs-only job exactly on
#   the docs-only ones (so a docs-only staging PR still gets its required check), and the docs-only job runs no tests;
# - no other job is named so that its check could be `ember-full-serial`.
# Run: bash scripts/tests/ci-full-serial-name-test.sh   (CI_YML=<file> to test another copy of ci.yml)
set -u
ci_yml=${CI_YML:-"$(dirname "$0")/../../.github/workflows/ci.yml"}
result=$(ruby -ryaml -e '
  jobs = YAML.load_file(ARGV[0]).fetch("jobs")
  problems = []
  expected = "${{ github.event_name && \x27ember-full-serial\x27 }}"
  staging = "github.event_name == \x27pull_request\x27 && github.base_ref == \x27staging\x27"
  full = jobs["ember-full-serial"]
  docs = jobs["ember-full-serial-docs-only"]
  if full.nil? then problems << "no ember-full-serial job"
  else
    problems << "ember-full-serial name must be #{expected} (got #{full["name"].inspect})" unless full["name"] == expected
    cond = full["if"].to_s
    problems << "ember-full-serial must run only on staging PRs" unless cond.include?(staging)
    problems << "ember-full-serial must not run for docs-only PRs" unless cond.include?("needs.ember-shard-scope.outputs.run != \x27false\x27")
    problems << "ember-full-serial must run the suite" unless full.fetch("steps").any? { |s| s["run"].to_s.include?("npx ember test") }
  end
  if docs.nil? then problems << "no ember-full-serial-docs-only job"
  else
    problems << "ember-full-serial-docs-only name must be #{expected} (got #{docs["name"].inspect})" unless docs["name"] == expected
    cond = docs["if"].to_s
    problems << "ember-full-serial-docs-only must run only on staging PRs" unless cond.include?(staging)
    problems << "ember-full-serial-docs-only must run only for docs-only PRs" unless cond.include?("needs.ember-shard-scope.outputs.run == \x27false\x27")
    problems << "ember-full-serial-docs-only must run no tests" if docs.fetch("steps").any? { |s| s["run"].to_s.include?("ember test") }
  end
  jobs.each do |key, job|
    next if %w[ember-full-serial ember-full-serial-docs-only].include?(key)
    name = job["name"].to_s
    problems << "job #{key} could report the required ember-full-serial check" if name.include?("ember-full-serial")
  end
  print problems.empty? ? "ok" : problems.join("; ")
' "$ci_yml") || { echo "FAIL: could not read $ci_yml"; exit 1; }
if [ "$result" != "ok" ]; then echo "FAIL: $result"; exit 1; fi
echo "ci-full-serial-name: all cases passed"
