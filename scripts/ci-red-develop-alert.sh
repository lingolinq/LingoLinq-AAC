#!/usr/bin/env bash
#
# ci-red-develop-alert.sh - open or update the "CI is red on develop" issue when a push to develop (a merge) leaves
# `rspec` or `build-and-test` red, so more than whoever merged sees it (Traci's decision, 2026-12-01). One open issue at
# a time: a later red push adds a comment to it. The issue is assigned to the person whose push turned develop red (or
# added to the assignees of the open one). With the argument `close`, it closes that issue once both gates pass again.
#
# Called by two jobs in .github/workflows/ci.yml, both only on pushes to develop and not when the run was cancelled:
# develop-red-alert (no argument) when one of the two gates failed, develop-green-close (`close`) when both passed. They
# share a concurrency group, so an alert and a close never interleave. Environment: REPO (owner/name), RUN_URL, SHA,
# ACTOR (the pusher's login, alert only), RSPEC and EMBER (the two gates' results), GH_TOKEN (the job's token, issues:
# write). Every value comes from GitHub's own contexts; no log text goes into the issue.
# Tests: scripts/tests/ci-red-develop-alert-test.sh.

set -u

label="ci: develop red"
title="CI is red on develop"

# The open labelled issue's number, or nothing. The regular issues endpoint, not `gh issue list --label` (which goes
# through search, whose index lags, so two red pushes close together could each find nothing and open two issues).
# Pull requests are filtered out.
open_issue() {
  gh api -X GET "repos/$REPO/issues" -f labels="$label" -f state=open -f per_page=100 \
    --jq '[.[] | select(.pull_request == null)][0].number // empty'
}

# Best effort: assigning can fail (a bot account, say); the issue and its comment are what matter.
assign_pusher() {
  if [ -n "${ACTOR:-}" ]; then gh issue edit "$1" --repo "$REPO" --add-assignee "$ACTOR" >/dev/null 2>&1 || true; fi
}

alert() {
  local failed="" body open number
  [ "${RSPEC:-}" = "failure" ] && failed="${failed}rspec, "
  [ "${EMBER:-}" = "failure" ] && failed="${failed}build-and-test, "
  if [ -z "$failed" ]; then
    echo "Neither rspec nor build-and-test failed; nothing to report."
    return 0
  fi
  failed="${failed%, }"

  body="A push to develop left these required checks red: ${failed}. Commit ${SHA:0:9}, pushed by ${ACTOR:-unknown}, run ${RUN_URL}. Fix forward or revert, then close this issue once develop's run is green again."

  # The label may already exist; creating it again fails, which is fine.
  gh label create "$label" --repo "$REPO" --color B60205 --description "A push to develop left rspec or build-and-test red" >/dev/null 2>&1 || true

  open=$(open_issue) || return 1
  if [ -n "$open" ]; then
    gh issue comment "$open" --repo "$REPO" --body "$body" || return 1
    assign_pusher "$open"
    echo "Commented on issue #${open}."
    return 0
  fi

  # One REST call, so a failure means no issue was created. Not `gh issue create --assignee`: on github.com gh creates
  # the issue and then assigns it in a second call, so a failed assignment exits non-zero with the issue already open.
  number=$(gh api -X POST "repos/$REPO/issues" -f title="$title" -f body="$body" -f "labels[]=$label" --jq .number) || return 1
  assign_pusher "$number"
  echo "Opened the red-develop issue #${number}."
}

close_issue() {
  local head open
  if [ "${RSPEC:-}" != "success" ] || [ "${EMBER:-}" != "success" ]; then
    echo "rspec or build-and-test did not pass; nothing to close."
    return 0
  fi
  # Each push to develop gets its own run, so an older green run can finish after a newer push turned develop red.
  # Close only when this run's commit is still develop's head; otherwise the newer push's run decides.
  head=$(gh api "repos/$REPO/branches/develop" --jq .commit.sha) || return 1
  if [ "$head" != "$SHA" ]; then
    echo "develop has moved on from ${SHA:0:9}; leaving the issue to the newer push's run."
    return 0
  fi
  open=$(open_issue) || return 1
  if [ -z "$open" ]; then
    echo "No open red-develop issue."
    return 0
  fi
  gh issue close "$open" --repo "$REPO" --comment "develop is green again: rspec and build-and-test passed at commit ${SHA:0:9}, run ${RUN_URL}. Closing this issue." || return 1
  echo "Closed issue #${open}."
}

case "${1:-}" in
  "") alert ;;
  close) close_issue ;;
  *) echo "Unknown mode: $1 (expected no argument, or close)" >&2; exit 2 ;;
esac
