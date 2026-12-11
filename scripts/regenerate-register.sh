#!/usr/bin/env bash
#
# regenerate-register.sh - one command to regenerate every derived compliance
# artifact after editing FINDINGS.json (or DOCUMENT-REGISTER.json / the
# compliance calendar JSON), then re-run CI's audit-artifacts-integrity --check
# verifications PLUS a stricter local citation-check evidence gate.
#
# WHY THIS EXISTS
#   The findings register (audit-reports/FINDINGS.json) and the document
#   register (audit-reports/DOCUMENT-REGISTER.json) are the sources of truth.
#   Four+ separate render scripts keep the human-readable / Notion-mirror
#   artifacts in sync, and CI fails the merge if ANY of them drifts. Running
#   them individually, in the right order, and remembering all of them, is the
#   recurring footgun that reddens audit-artifacts-integrity. This wrapper makes
#   "I edited the register, now make everything consistent" a single, ordered,
#   verified step.
#
# WHAT IT DOES (write mode, default)
#   1. citation-check (validate)          - gate: refuse to render onto a register
#                                           whose evidence snippets don't resolve.
#   2. document-register-render           - normalize DOCUMENT-REGISTER.json (id +
#                                           git content hashes) and render its .md.
#                                           Runs BEFORE publication-status, which
#                                           reads the document register.
#   3. citation-check --render            - rebuild audit-reports/FINDINGS.md.
#   4. compliance-calendar-render         - rebuild audit-reports/compliance-calendar.md.
#   5. compliance-notion-publish          - rebuild the LOCAL Notion mirror render
#                                           (audit-reports/notion/compliance-audit-page.md).
#   6. compliance-publication-status      - rebuild the publication status report.
#   7. Re-verify: every check audit-artifacts-integrity runs (the four artifact
#      --check commands, the capability ledger, the register-lint structural gate,
#      the attestation-hash / legal-naming / register-lint sha / register-lint
#      shape harnesses, and the consumer smoke test) PLUS a citation-check
#      evidence gate. citation-check is intentionally NOT a CI job (see ci.yml);
#      running it here is a stricter local gate. Green here means a green
#      audit-artifacts-integrity in CI.
#      NOTE: that promise only holds while this list stays a superset of ci.yml's
#      steps. The attestation harness was missing from here until 2026-08-08, and
#      the register-lint sha harness was missing until 2026-08-31, so the wrapper
#      could go green while CI went red on the very guard protecting the register.
#      If you add a step to ci.yml's audit-artifacts-integrity job, add it here too.
#
# --check writes no artifacts and does not edit docs/legal/ in the live checkout.
#   The attestation harness still mutates a real attested file to prove the render
#   cannot launder a pin; that file is in a throwaway git worktree (#777). A
#   SIGKILL can leave the throwaway dirty, not the caller's tree. The chmod
#   isolation proof (attestation-hash-guard-isolation-test.sh) is CI-only: running
#   it from --check would chmod live attested files, which is the exposure this
#   issue removes.
#
# WHAT IT DELIBERATELY DOES NOT DO
#   It never PUSHES to Notion or Drive. The Notion sync scripts
#   (compliance-findings-notion-sync.rb, document-register-notion-sync.rb) need
#   NOTION_TOKEN and have external side effects; they run in their own CI
#   workflows, not here. This wrapper only regenerates the committed local
#   artifacts that the integrity job checks, so it is safe to run any time with
#   no secrets and no network writes.
#
# USAGE
#   scripts/regenerate-register.sh            # regenerate everything, then verify
#   scripts/regenerate-register.sh --check    # verify only (mirror CI); writes no artifacts
#                                             and does not edit live docs/legal/
#   scripts/regenerate-register.sh --help
#
# EXIT
#   0  = all artifacts regenerated and every verification passed
#   1  = a render or verification failed (details printed; nothing half-committed
#        that CI would not also catch). Fix the reported step and re-run.
#
set -euo pipefail

# --- locate repo root so the script works from any cwd (incl. a worktree) -----
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

MODE="write"
case "${1:-}" in
  --check) MODE="check" ;;
  -h|--help)
    # Print the whole header block: everything from line 2 up to the line before
    # `set -euo pipefail`. A hardcoded end line silently truncates --help every
    # time the header grows, which is how it came to cut off mid-sentence.
    sed -n "2,$(($(grep -n '^set -euo pipefail' "${BASH_SOURCE[0]}" | cut -d: -f1) - 1))p" \
      "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
    exit 0
    ;;
  "") ;;
  *)
    echo "regenerate-register: unknown argument '$1' (try --help)" >&2
    exit 2
    ;;
esac

FINDINGS="audit-reports/FINDINGS.json"

# --- pretty step runner -------------------------------------------------------
step() {  # step "label" cmd args...
  local label="$1"; shift
  printf '\n\033[1m==> %s\033[0m\n' "$label"
  printf '    $ %s\n' "$*"
  if "$@"; then
    printf '    \033[32mOK\033[0m\n'
  else
    printf '    \033[31mFAILED\033[0m: %s\n' "$label" >&2
    return 1
  fi
}

# --- verification bundle: every CI artifact --check command (these ARE
# audit-artifacts-integrity) plus a citation-check evidence gate. citation-check
# is intentionally NOT part of the CI integrity job (ci.yml); gating on it locally
# is a stricter, correct pre-render safeguard. Keep this list in step with the
# audit-artifacts-integrity job in .github/workflows/ci.yml. -------------------
verify_all() {
  # Run EVERY check and remember if ANY failed. verify_all is always called in a
  # condition context (`if verify_all` / `if ! verify_all`), which disables set -e
  # inside it, so a bare `step` list would (a) keep going past a failure anyway and
  # (b) return only the LAST step's status -- masking an early failure (e.g. a red
  # citation-check) behind a later green step. Accumulate into rc so the caller
  # sees a non-zero result whenever any single check failed, while still running
  # all of them so every failure is reported in one pass.
  local rc=0
  step "verify: citation-check (evidence resolves; stricter-than-CI local gate)" \
    ruby scripts/citation-check.rb "$FINDINGS" || rc=1
  step "verify: compliance calendar render matches JSON" \
    ruby scripts/compliance-calendar-render.rb --check || rc=1
  step "verify: Notion compliance page matches register" \
    ruby scripts/compliance-notion-publish.rb --check || rc=1
  step "verify: Notion page publisher converts the page (network-free)" \
    bash scripts/tests/compliance-notion-page-publish-test.sh || rc=1
  step "verify: document register render + git hashes + bundle completeness" \
    ruby scripts/document-register-render.rb --check || rc=1
  # Ordered to match ci.yml's audit-artifacts-integrity. The hash-guard harness
  # mutates a real attested file inside a throwaway worktree (#777), not here.
  step "verify: attestedContentHash guards (drift + closed exemption set)" \
    bash scripts/tests/attestation-hash-guard-test.sh || rc=1
  step "verify: compliance publication status report" \
    ruby scripts/compliance-publication-status.rb --check || rc=1
  step "verify: capability ledger (currentEvidence at HEAD + negativeEvidence)" \
    ruby scripts/capability-check.rb --check || rc=1
  step "verify: docs/legal naming rule (attested rows carry no status token)" \
    ruby scripts/legal-naming-check.rb --check || rc=1
  # Tested rather than trusted: the naming rule is unfixable once violated, because
  # attestation freezes the filename permanently.
  step "verify: the docs/legal naming guards actually fire" \
    bash scripts/tests/legal-naming-check-test.sh || rc=1
  step "verify: registers structurally valid (field shapes, enums, id uniqueness)" \
    ruby scripts/register-lint.rb audit-reports/FINDINGS.json audit-reports/ember-upgrade/FINDINGS-EMBER.json || rc=1
  step "verify: the register evidence.sha guards actually fire" \
    scripts/tests/register-lint-sha-test.sh || rc=1
  step "verify: the register shape/enum/duplicate-id guards actually fire" \
    scripts/tests/register-lint-shape-test.sh || rc=1
  step "verify: registers consumable by promote-finding / audit-merge (no-op run)" \
    scripts/tests/register-consumer-smoke-test.sh || rc=1
  step "verify: the Scot-owned-status regression trigger fires (both consumers)" \
    scripts/tests/scot-owned-regression-test.sh || rc=1
  return $rc
}

if [ "$MODE" = "check" ]; then
  echo "regenerate-register: --check (verify only; regenerates no artifacts)"
  if verify_all; then
    printf '\n\033[32mAll checks passed.\033[0m CI audit-artifacts-integrity would be green (plus a stricter local citation gate).\n'
    exit 0
  else
    printf '\n\033[31mIntegrity checks failed.\033[0m Run without --check to regenerate, then re-verify.\n' >&2
    exit 1
  fi
fi

# --- write mode: gate, then render in dependency order, then verify -----------
echo "regenerate-register: regenerating all derived compliance artifacts"

# Gate: never render onto a register whose evidence does not resolve. A red
# citation-check here almost always means a newly-added finding's snippet does
# not match its file at its sha, or the sha is not fetched locally. Fix the
# evidence (see .claude/skills/promote-finding/SKILL.md step 5) and re-run.
if ! step "gate: citation-check (evidence must resolve before rendering)" \
     ruby scripts/citation-check.rb "$FINDINGS"; then
  printf '\n\033[31mRefusing to render onto a register with unresolved evidence.\033[0m\n' >&2
  printf 'Fix the finding evidence (snippet must match file:line at its sha) and re-run.\n' >&2
  exit 1
fi

# document register first: it normalizes DOCUMENT-REGISTER.json (id + git
# content hashes) and publication-status reads the document register downstream.
step "render: document register (.md + normalize JSON hashes)" \
  ruby scripts/document-register-render.rb
step "render: FINDINGS.md from FINDINGS.json" \
  ruby scripts/citation-check.rb --render "$FINDINGS"
step "render: compliance calendar .md" \
  ruby scripts/compliance-calendar-render.rb
step "render: Notion compliance page (local mirror only, no push)" \
  ruby scripts/compliance-notion-publish.rb
step "render: compliance publication status report" \
  ruby scripts/compliance-publication-status.rb
step "render: capability ledger (validate at HEAD + write .md)" \
  ruby scripts/capability-check.rb

# The Notion mirror embeds a wall-clock "Page generated:" line that --check
# ignores by design. Rendering rewrites it every run, so a substantively
# unchanged register would still show a timestamp-only diff here. Suppress that
# churn: if the ONLY difference from HEAD is the volatile line, restore HEAD so
# the caller's diff shows real changes exclusively.
NOTION_PAGE="audit-reports/notion/compliance-audit-page.md"
if git diff --quiet -- "$NOTION_PAGE" 2>/dev/null; then
  : # unchanged, nothing to do
# The changed lines are captured first, not piped into `grep -qv`: under pipefail, grep -q exits on its first match
# and the writer upstream can take SIGPIPE, which would make a real change look like timestamp-only churn and restore
# HEAD over it.
elif notion_changed=$(git diff -- "$NOTION_PAGE" 2>/dev/null | grep -E '^[+-]' | grep -Ev '^(\+\+\+|---)'); \
     [ -n "$notion_changed" ] && grep -qv 'Page generated' <<<"$notion_changed"; then
  : # a non-timestamp line changed -> a real content change, keep the render
else
  git checkout -- "$NOTION_PAGE" 2>/dev/null || true  # timestamp-only churn, restore
fi

# Re-verify everything so a green run == green CI.
echo
echo "regenerate-register: re-verifying (mirrors CI audit-artifacts-integrity)"
if ! verify_all; then
  printf '\n\033[31mRegenerated but a verification still failed.\033[0m See the failed step above.\n' >&2
  exit 1
fi

# Show what changed so the caller knows exactly what to stage/commit.
echo
printf '\033[1m==> Regenerated artifacts (git status):\033[0m\n'
git status --short -- audit-reports/ docs/legal/ 2>/dev/null || true

printf '\n\033[32mDone.\033[0m All artifacts regenerated and every integrity check passed.\n'
printf 'Review the diff above, then commit. This wrapper did NOT push to Notion/Drive\n'
printf '(those sync in their own CI workflows). Only Scot closes/downgrades a finding.\n'
