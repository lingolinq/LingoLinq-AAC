#!/usr/bin/env bash
#
# ci-retry-gate.sh - fail an Ember test job when a persistence-sync retry threw away a global failure.
#
# Usage: ci-retry-gate.sh <ember-test.log> <job label>
#
# The persistence-sync retry path (tests/helpers/jasmine.js, issue #589) re-runs an attempt that failed or
# hung and DISCARDS that attempt's results. Each retry logs a [RETRY] line with the failures it discarded.
# A discarded "global failure:" (QUnit's prefix for an error thrown outside the test's own assertions) comes
# from an earlier test's leftover work, or from the #589 race itself when it throws ("reading 'settings'"
# from the persistence store): a finding to diagnose (.claude/rules/testing-frontend.md section 7), not
# something a retry may absorb. So this exits 1 when any [RETRY] line discarded one, #589 included
# (Traci's decision, 2026-11-30). A retry after a failure of the test's own assertions, or after a pure hang,
# stays a warning, raised by scripts/ci-late-work-summary.sh. Exits 0 when the log is missing (the test step
# reports that itself). Trigger: the adversarial review of PR #1420 (a retry that discards a real failure
# left every required check green). Baseline: 0 [RETRY] lines in 49 shard jobs and the latest full-serial
# job (2026-11-30). Wired with `|| status=1` in the Ember shard and full serial steps of
# .github/workflows/ci.yml, checked by scripts/tests/ci-retry-gate-test.sh.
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
echo "::error title=Retry discarded a global failure ($label)::${count} persistence-sync retry attempt(s) threw away a global failure, an error from outside the test's own assertions (an earlier test's leftover work, or the issue 589 race when it throws). Diagnose it from the job summary; do not re-run until green."
{
  echo "### Retries that discarded a global failure ($label): ${count}, failing this job"
  echo '````'
  printf '%s\n' "$discarded" | sed -n '1,50p'
  [ "$count" -gt 50 ] && echo "(first 50 of ${count} shown; the rest are in the raw log)"
  echo '````'
} >> "$out"
exit 1
