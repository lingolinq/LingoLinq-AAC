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

if [ "$fails" -ne 0 ]; then
  echo "$fails ci-rspec-gate case(s) failed"
  exit 1
fi
echo "ci-rspec-gate: all cases passed"
