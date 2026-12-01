#!/usr/bin/env bash
#
# ci-red-develop-alert.sh - open or update the "CI is red on develop" issue when a push to develop (a merge) leaves
# `rspec` or `build-and-test` red, so more than whoever merged sees it (Traci's decision, 2026-12-01). One open issue at
# a time: a later red push adds a comment to it; whoever fixes develop closes it. The issue is assigned to the person
# whose push turned develop red (or added to the assignees of the open one).
#
# Called by the develop-red-alert job in .github/workflows/ci.yml, which runs only on pushes to develop, only when one
# of those two gates failed, and not when the run was cancelled. Environment: REPO (owner/name), RUN_URL, SHA, ACTOR
# (the pusher's login), RSPEC and EMBER (the two gates' results), GH_TOKEN (the job's token, issues: write). Every value
# comes from GitHub's own contexts; no log text goes into the issue. Tests: scripts/tests/ci-red-develop-alert-test.sh.

set -u

label="ci: develop red"
title="CI is red on develop"

failed=""
[ "${RSPEC:-}" = "failure" ] && failed="${failed}rspec, "
[ "${EMBER:-}" = "failure" ] && failed="${failed}build-and-test, "
if [ -z "$failed" ]; then
  echo "Neither rspec nor build-and-test failed; nothing to report."
  exit 0
fi
failed="${failed%, }"

body="A push to develop left these required checks red: ${failed}. Commit ${SHA:0:9}, pushed by ${ACTOR:-unknown}, run ${RUN_URL}. Fix forward or revert, then close this issue once develop's run is green again."

# The label may already exist; creating it again fails, which is fine.
gh label create "$label" --repo "$REPO" --color B60205 --description "A push to develop left rspec or build-and-test red" >/dev/null 2>&1 || true

# The regular issues endpoint, not `gh issue list --label` (which goes through search, whose index lags, so two red
# pushes close together could each find nothing and open two issues). Pull requests are filtered out.
open=$(gh api -X GET "repos/$REPO/issues" -f labels="$label" -f state=open -f per_page=100 --jq '[.[] | select(.pull_request == null)][0].number // empty') || exit 1

if [ -n "$open" ]; then
  gh issue comment "$open" --repo "$REPO" --body "$body" || exit 1
  # Assigning can fail (a bot account, say); the comment is what matters.
  if [ -n "${ACTOR:-}" ]; then gh issue edit "$open" --repo "$REPO" --add-assignee "$ACTOR" >/dev/null 2>&1 || true; fi
  echo "Commented on issue #${open}."
elif [ -n "${ACTOR:-}" ] && gh issue create --repo "$REPO" --title "$title" --label "$label" --assignee "$ACTOR" --body "$body"; then
  echo "Opened the red-develop issue, assigned to ${ACTOR}."
else
  # No pusher, or the pusher cannot be assigned: open it unassigned rather than not at all.
  gh issue create --repo "$REPO" --title "$title" --label "$label" --body "$body" || exit 1
  echo "Opened the red-develop issue."
fi
