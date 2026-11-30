#!/usr/bin/env bash
#
# ci-retry-gate.sh - fail an Ember test job when a persistence-sync retry threw away a global failure.
#
# Usage: ci-retry-gate.sh <ember-test.log> <job label>
#
# The persistence-sync retry path (tests/helpers/jasmine.js, issue #589) re-runs an attempt that failed or
# hung and DISCARDS that attempt's results. Each retry logs a [RETRY] line with the failures it discarded.
# A discarded "global failure:" is an error thrown outside the test itself, usually by an earlier test's
# leftover work: a finding to diagnose (.claude/rules/testing-frontend.md section 7), not something a retry
# may absorb. So this exits 1 when any [RETRY] line discarded one; every other retry (a hang, or a failure
# of the test's own assertions) stays a warning, raised by scripts/ci-late-work-summary.sh, so the retry
# can still absorb the #589 race. Exits 0 when the log is missing (the test step reports that itself).
# Baseline when added: 0 [RETRY] lines in 33 pool-shard and full-serial jobs (2026-11-29).
#
# The annotation carries fixed text only: log text never goes into a workflow command, because a test name
# or error message could otherwise inject one. The lines themselves go in the job summary. The label must
# not contain "," or ":" (annotation properties). Tests: scripts/tests/ci-retry-gate-test.sh.

log="$1"
label="${2:-Ember tests}"
out="${GITHUB_STEP_SUMMARY:-/dev/stdout}"

[ -f "$log" ] || exit 0

discarded=$(grep -oE '\[RETRY\] ([^"\\]|\\.)*' "$log" 2>/dev/null | grep -F 'global failure:' || true)
[ -z "$discarded" ] && exit 0

count=$(printf '%s\n' "$discarded" | grep -c .)
echo "::error title=Retry discarded a global failure ($label)::${count} persistence-sync retry attempt(s) threw away a global failure, an error from outside the test, usually an earlier test's leftover work. Find and fix the leak (see the job summary); do not re-run until green."
{
  echo "### Retries that discarded a global failure ($label): ${count}, failing this job"
  echo '````'
  printf '%s\n' "$discarded" | sed -n '1,50p'
  [ "$count" -gt 50 ] && echo "(first 50 of ${count} shown; the rest are in the raw log)"
  echo '````'
} >> "$out"
exit 1
