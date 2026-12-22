#!/usr/bin/env bash
#
# ci-red-develop-alert.sh - open or update the "CI is red on develop" issue when a push to develop (a merge) leaves
# `rspec` or `build-and-test` red, so more than whoever merged sees it (Traci's decision, 2026-12-01). One open issue at
# a time: a later red push adds a comment to it. Only the run for develop's current head speaks, so the issue is
# assigned to the pusher of the head commit that was found red (added to the assignees of an open one); when pushes
# land close together, that can be a later pusher than the one whose merge broke develop. With the argument `close`, it closes that issue once both gates pass again.
#
# Called by three jobs in .github/workflows/ci.yml, all only on pushes to develop and not when the run was cancelled.
# develop-head-check (`head`) runs first and writes is_head=true or false to $GITHUB_OUTPUT. The other two run only
# when it said true, so a run whose commit is no longer develop's head (runs can finish out of order) never enters
# their shared concurrency group, where (default queue: single) it could replace the head's pending job: develop-red-alert (no argument) when
# one of the two gates failed, develop-green-close (`close`) when both passed. Both check the head again right before
# acting, since it can move while a job waits. Environment: REPO (owner/name), SHA, RUN_URL, ACTOR (the pusher's login,
# alert only), RSPEC and EMBER (the two gates' results), GH_TOKEN (the job's token). Every value comes from GitHub's
# own contexts; no log text goes into the issue. Tests: scripts/tests/ci-red-develop-alert-test.sh.

set -u

label="ci: develop red"
title="CI is red on develop"

# The open labelled issues' numbers, newest first, one per line (none: no output). The regular issues endpoint, not
# `gh issue list --label` (which goes through search, whose index lags, so two red pushes close together could each
# find nothing and open two issues). Pull requests are filtered out.
open_issues() {
  gh api -X GET "repos/$REPO/issues" -f labels="$label" -f state=open -f per_page=100 \
    --jq '.[] | select(.pull_request == null) | .number'
}

# 0 when this run's commit is develop's head, 1 when develop has moved on, 2 when the head cannot be read. Each push to
# develop gets its own run, so an older run can finish after a newer push; only the head's run speaks for develop.
is_head() {
  local head
  head=$(gh api "repos/$REPO/branches/develop" --jq .commit.sha) || return 2
  [ -n "$head" ] || return 2
  [ "$head" = "$SHA" ] || return 1
}

# Best effort: assigning can fail (a bot account, say); the issue and its comment are what matter.
assign_pusher() {
  if [ -n "${ACTOR:-}" ]; then gh issue edit "$1" --repo "$REPO" --add-assignee "$ACTOR" >/dev/null 2>&1 || true; fi
}

report_head() {
  local status=0
  is_head || status=$?
  case "$status" in
    0) echo "is_head=true" >> "$GITHUB_OUTPUT"; echo "${SHA:0:9} is develop's head." ;;
    1) echo "is_head=false" >> "$GITHUB_OUTPUT"; echo "develop has moved on from ${SHA:0:9}; the newer push's run decides." ;;
    *) echo "Could not read develop's head." >&2; return 1 ;;
  esac
}

# Returns 0 to go on, or ends the caller: prints why and returns 10 (not head, nothing to do) or 1 (head unreadable).
still_head() {
  local status=0
  is_head || status=$?
  case "$status" in
    0) return 0 ;;
    1) echo "develop has moved on from ${SHA:0:9}; the newer push's run decides."; return 10 ;;
    *) echo "Could not read develop's head." >&2; return 1 ;;
  esac
}

alert() {
  local failed="" body open number created status=0
  [ "${RSPEC:-}" = "failure" ] && failed="${failed}rspec, "
  [ "${EMBER:-}" = "failure" ] && failed="${failed}build-and-test, "
  if [ -z "$failed" ]; then
    echo "Neither rspec nor build-and-test failed; nothing to report."
    return 0
  fi
  failed="${failed%, }"
  still_head || status=$?
  [ "$status" -eq 10 ] && return 0
  [ "$status" -eq 0 ] || return 1

  body="A push to develop left these required checks red: ${failed}. Commit ${SHA:0:9}, pushed by ${ACTOR:-unknown}, run ${RUN_URL}. Fix forward or revert; this issue closes itself when a push to develop passes both again."

  # The label may already exist; creating it again fails, which is fine.
  gh label create "$label" --repo "$REPO" --color B60205 --description "A push to develop left rspec or build-and-test red" >/dev/null 2>&1 || true

  open=$(open_issues) || return 1
  open=${open%%$'\n'*}
  if [ -n "$open" ]; then
    gh issue comment "$open" --repo "$REPO" --body "$body" || return 1
    assign_pusher "$open"
    echo "Commented on issue #${open}."
    return 0
  fi

  # One REST call, so a failure means no issue was created. Not `gh issue create --assignee`: on github.com gh creates
  # the issue and then assigns it in a second call, so a failed assignment exits non-zero with the issue already open.
  # The create also reports whether the label stuck: REST drops labels the caller may not set, and an unlabelled issue
  # is invisible to open_issues (every red push would open another, and none would ever close). Fail loudly then.
  created=$(gh api -X POST "repos/$REPO/issues" -f title="$title" -f body="$body" -f "labels[]=$label" \
    --jq "[.number, (.labels | map(.name) | index(\"$label\") != null)] | @tsv") || return 1
  number=${created%%$'\t'*}
  assign_pusher "$number"
  if [ "${created#*$'\t'}" != "true" ]; then
    echo "::error::Opened issue #${number}, but GitHub dropped the label \"${label}\"; it must be labelled for the next run to find it."
    return 1
  fi
  echo "Opened the red-develop issue #${number}."
}

close_issues() {
  local open number status=0
  if [ "${RSPEC:-}" != "success" ] || [ "${EMBER:-}" != "success" ]; then
    echo "rspec or build-and-test did not pass; nothing to close."
    return 0
  fi
  still_head || status=$?
  [ "$status" -eq 10 ] && return 0
  [ "$status" -eq 0 ] || return 1
  open=$(open_issues) || return 1
  if [ -z "$open" ]; then
    echo "No open red-develop issue."
    return 0
  fi
  # Every open one: a duplicate (or one labelled by hand) would otherwise stay open on a green develop.
  for number in $open; do
    if gh issue close "$number" --repo "$REPO" --comment "develop is green again: rspec and build-and-test passed at commit ${SHA:0:9}, run ${RUN_URL}. Closing this issue."; then
      echo "Closed issue #${number}."
    else
      status=1
    fi
  done
  return "$status"
}

case "${1:-}" in
  "") alert ;;
  close) close_issues ;;
  head) report_head ;;
  *) echo "Unknown mode: $1 (expected no argument, close or head)" >&2; exit 2 ;;
esac
