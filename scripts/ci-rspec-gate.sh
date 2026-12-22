#!/usr/bin/env bash
# The decision behind the required `rspec` check (.github/workflows/ci.yml, job `rspec`).
# Inputs (environment): PLAN, RUN and COVERAGE are the results of rspec-plan, the RSpec jobs and
# rspec-coverage (success, failure, cancelled, skipped, or empty); MODE is rspec-plan's mode output.
# Exit 0 only if the plan succeeded, every RSpec job succeeded, and, when the suite was sharded, the
# coverage check succeeded. Anything else, including an unknown or empty mode, exits 1.
# Tests: scripts/tests/ci-rspec-gate-test.sh (run in the codex-review-tests job).
set -u

echo "plan=${PLAN:-} (mode=${MODE:-}) rspec=${RUN:-} coverage=${COVERAGE:-}"
if [ "${PLAN:-}" != "success" ]; then
  echo "::error::rspec-plan did not succeed (${PLAN:-none})"
  exit 1
fi
if [ "${RUN:-}" != "success" ]; then
  echo "::error::RSpec did not pass (${RUN:-none})"
  exit 1
fi
case "${MODE:-}" in
  full)
    exit 0 ;;
  shards)
    if [ "${COVERAGE:-}" != "success" ]; then
      echo "::error::the RSpec shards did not cover the suite (${COVERAGE:-none})"
      exit 1
    fi
    exit 0 ;;
  *)
    echo "::error::unknown RSpec mode '${MODE:-}'"
    exit 1 ;;
esac
