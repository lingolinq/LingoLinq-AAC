#!/usr/bin/env bash
# Pins the decision of the required `rspec` check (scripts/ci-rspec-gate.sh): every combination of
# job results that must pass, and every one that must fail. Run: bash scripts/tests/ci-rspec-gate-test.sh
set -u
cd "$(dirname "$0")/../.." || exit 2
gate=scripts/ci-rspec-gate.sh
fails=0

# expect <want: pass|fail> <PLAN> <MODE> <RUN> <COVERAGE>
expect() {
  local want=$1
  if PLAN=$2 MODE=$3 RUN=$4 COVERAGE=$5 bash "$gate" > /dev/null 2>&1; then got=pass; else got=fail; fi
  if [ "$got" != "$want" ]; then
    echo "FAIL: PLAN=$2 MODE=$3 RUN=$4 COVERAGE=$5: expected $want, got $got"
    fails=$((fails + 1))
  fi
}

# Passing runs.
expect pass success full   success skipped
expect pass success full   success ''
expect pass success shards success success

# The coverage check must pass in shard mode, whatever else passed.
for c in failure cancelled skipped ''; do expect fail success shards success "$c"; done
# Every RSpec job must pass, in either mode.
for r in failure cancelled skipped ''; do
  expect fail success full   "$r" skipped
  expect fail success shards "$r" success
done
# The plan must have succeeded (a failed plan leaves MODE empty and skips everything after it).
for p in failure cancelled skipped ''; do
  expect fail "$p" ''     skipped skipped
  expect fail "$p" full   success skipped
  expect fail "$p" shards success success
done
# An empty or unknown mode never passes.
for m in '' Full shard none; do expect fail success "$m" success success; done

# The repository guards run once per CI run: in shard 1 when the suite is sharded, and in the full run. Read from
# ci.yml as YAML (Ruby's standard library, present on the runner): each guard command is in exactly one step of
# rspec-shard, with exactly this condition, before RSpec, and nothing lets a failing guard pass.
wiring=$(ruby -ryaml -e '
  job = YAML.load_file(".github/workflows/ci.yml").fetch("jobs").fetch("rspec-shard")
  steps = job.fetch("steps")
  problems = []
  problems << "job continue-on-error" if job.key?("continue-on-error")
  first_rspec = steps.index { |s| s["run"].to_s.include?("bundle exec rspec") }
  want = "${{ matrix.shard == \x27full\x27 || matrix.shard == 1 }}"
  ["bash -n scripts/ai-endpoint-guard.sh && bash -n scripts/tests/ai-endpoint-guard-test.sh",
   "bash scripts/ai-endpoint-guard.sh", "scripts/tests/ai-endpoint-guard-test.sh",
   "scripts/tests/agent-hook-guards-test.sh"].each do |command|
    found = steps.each_index.select { |i| steps[i]["run"].to_s.strip == command }
    next problems << "#{found.length} steps run #{command}" unless found.length == 1
    step = steps[found.first]
    problems << "#{command}: if is #{step["if"].inspect}" unless step["if"] == want
    problems << "#{command}: continue-on-error" if step.key?("continue-on-error")
    problems << "#{command}: runs after RSpec" unless first_rspec && found.first < first_rspec
  end
  print problems.empty? ? "ok" : problems.join("; ")
')
if [ "$wiring" != "ok" ]; then
  echo "FAIL: the repository guards in ci.yml: $wiring"
  fails=$((fails + 1))
fi

if [ "$fails" -ne 0 ]; then
  echo "$fails ci-rspec-gate case(s) failed"
  exit 1
fi
echo "ci-rspec-gate: all cases passed"
