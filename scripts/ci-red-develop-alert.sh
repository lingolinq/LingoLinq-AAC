#!/usr/bin/env bash
#
# ci-red-develop-alert.sh - open or update the "CI is red on develop" issue when a push to develop (a merge) leaves a
# required gate red, so more than whoever merged sees it (Traci's decision, 2026-12-01). One open issue at a time: a
# later red push adds a comment to it; whoever fixes develop closes it.
#
# Called by the develop-red-alert job in .github/workflows/ci.yml, which runs only on pushes to develop and only when
# `rspec` or `build-and-test` failed. Environment: REPO (owner/name), RUN_URL, SHA, RSPEC and EMBER (the two gates'
# results), GH_TOKEN (the job's token, issues: write). Every value comes from GitHub's own contexts; no log text goes
# into the issue. Tests: scripts/tests/ci-red-develop-alert-test.sh.

set -u

label="ci: develop red"
title="CI is red on develop"

failed=""
[ "${RSPEC:-}" = "failure" ] && failed="${failed}rspec, "
[ "${EMBER:-}" = "failure" ] && failed="${failed}build-and-test, "
if [ -z "$failed" ]; then
  echo "No required gate failed; nothing to report."
  exit 0
fi
failed="${failed%, }"

body="A push to develop left these required checks red: ${failed}. Commit ${SHA:0:9}, run ${RUN_URL}. Fix forward or revert, then close this issue once develop's run is green again."

# The label may already exist; creating it again fails, which is fine.
gh label create "$label" --repo "$REPO" --color B60205 --description "A push to develop left a required CI gate red" >/dev/null 2>&1 || true

open=$(gh issue list --repo "$REPO" --label "$label" --state open --json number --jq '.[0].number // empty') || exit 1
if [ -n "$open" ]; then
  gh issue comment "$open" --repo "$REPO" --body "$body" || exit 1
  echo "Commented on issue #${open}."
else
  gh issue create --repo "$REPO" --title "$title" --label "$label" --body "$body" || exit 1
  echo "Opened the red-develop issue."
fi
