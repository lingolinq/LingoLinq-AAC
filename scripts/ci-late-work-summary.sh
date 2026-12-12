#!/usr/bin/env bash
#
# ci-late-work-summary.sh - write the test harness's late-work lines from an Ember test log into the
# GitHub job summary: a count per tag, then the lines themselves. REPORT ONLY: it always exits 0, so
# it can never change whether a job passes.
#
# Usage: ci-late-work-summary.sh <ember-test.log> <job label>
#
# The tags (tests/helpers/index.js, tests/helpers/leak-check.js, tests/test-helper.js):
#   [queued-fetch]  a test ended with an Ember Data fetch still queued
#   [late-read]     a read or write on a destroyed service, logged instead of failed outside a
#                   timing-strict run (a local run without ?timingStrict=1)
#   [owner-gone]    late work from an earlier test skipped by an owner guard
#   [late-speak-work] an earlier test's sync.message re-sends or fullscreen check, cancelled before the next
#                   test (tests/helpers/speak-mode-leftovers.js)
#   [RETRY]         a persistence-sync test attempt failed or hung and was retried (tests/helpers/jasmine.js
#                   retry path, issue #589). The retry DISCARDS that attempt's results. Any retry raises ONE
#                   warning annotation per job, with the count, and every retried attempt is listed in the
#                   job summary with the failures it discarded. A retry that discarded a global failure also
#                   fails the job, through scripts/ci-retry-gate.sh.
# The annotation carries fixed text only (a count and the job label): log text never goes into a workflow
# command, since a test name or error message could otherwise inject one. The label must not contain ","
# or ":" (annotation properties).
# The harness self-tests in Unit | Helper | waitForQueuedStoreFetches leave fetches queued on purpose
# and log [queued-fetch] every run; they are not late work and are left out.
# A test name may hold an escaped quote, so a line runs to the first unescaped quote.

log="$1"
label="${2:-Ember tests}"
out="${GITHUB_STEP_SUMMARY:-/dev/stdout}"

if [ ! -f "$log" ]; then
  echo "### Late work ($label): no test log (the test step did not run)" >> "$out"
  exit 0
fi

retries=$(grep -oE '\[RETRY\] ([^"\\]|\\.)*' "$log" 2>/dev/null || true)
if [ -n "$retries" ]; then
  count=$(printf '%s\n' "$retries" | grep -c .)
  echo "::warning title=Retried Ember test attempts ($label)::${count} persistence-sync test attempt(s) failed or hung and were retried; a retry discards that attempt's results. See the job summary for each test and the failure it discarded."
  {
    echo "### Retried test attempts ($label): ${count}, each one's results discarded by the retry"
    echo '````'
    printf '%s\n' "$retries" | sed -n '1,50p'
    [ "$count" -gt 50 ] && echo "(first 50 of ${count} shown; the rest are in the raw log)"
    echo '````'
  } >> "$out"
else
  echo "### Retried test attempts ($label): none" >> "$out"
fi

lines=$(grep -oE '\[(queued-fetch|owner-gone|late-read|late-speak-work)\] ([^"\\]|\\.)*' "$log" 2>/dev/null \
  | grep -v '\[queued-fetch\].*Unit | Helper | waitForQueuedStoreFetches:' || true)

if [ -z "$lines" ]; then
  echo "### Late work ($label): none reported" >> "$out"
  exit 0
fi

{
  echo "### Late work ($label): reported by the harness, a test did not wait for work it started"
  echo '```'
  printf '%s\n' "$lines" | grep -oE '^\[[a-z-]+\]' | sort | uniq -c
  echo '```'
  echo '<details><summary>Lines (count, tag, test)</summary>'
  echo
  echo '```'
  printf '%s\n' "$lines" | sort | uniq -c | sort -rn | head -200
  echo '```'
  echo '</details>'
} >> "$out"
exit 0
