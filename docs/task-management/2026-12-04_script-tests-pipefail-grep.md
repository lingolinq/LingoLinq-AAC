# Script tests: `printf | grep -q` under pipefail misreports a match (2026-12-04)

Branch: traci/fix/script-tests-pipefail-grep (off origin/develop 298e87e53). Asked by Traci through the Release
session: develop went red at 298e87e53 (#1469) in audit-artifacts-integrity, and the release freeze waits on green.

## Evidence (CONFIRMED)

- Job 144908877070 (run 47293975656), log lines 614-616: `register-lint-shape-test.sh: line 87: printf: write error:
  Broken pipe`, then `FAIL list with invalid UTF-8 in the description is refused (failed, but not on the expected
  rule: ...)`. #1469 changed only board.rb, a spec and docs.
- scripts/tests/register-lint-shape-test.sh:37 `set -uo pipefail`; :87 `if ! printf '%s' "$out" | grep -qiE "$3"`.
  grep -q exits at its first match; when the text is larger than one write, printf's next write takes SIGPIPE (141),
  and pipefail makes the pipeline fail despite the match. "Broken pipe" means grep had already matched.
- Repro (bash, pipefail, 300 KB text with the match on line 1): `printf | grep -q` reported a miss 5/5 times; a
  herestring `grep -q ... <<<"$out"` 0/5.
- The same defect was already found and documented once: scripts/tests/ai-endpoint-guard-test.sh:867 (switched to
  herestrings for this reason).

## Sweep

Every script under scripts/ that sets pipefail and pipes into `grep -q`:
- scripts/tests/register-lint-shape-test.sh: 8 sites (:87, :324, :494, :496, :540, :610, :646 and the message at :647)
- scripts/tests/register-lint-sha-test.sh:79
- scripts/tests/legal-naming-check-test.sh:49, :336, :375
- scripts/tests/audit-fanout-gate-test.sh:100
- scripts/tests/agent-hook-guards-test.sh:43, :184 (a missed match there reads as ALLOW)
- scripts/regenerate-register.sh:208-210 (not a test): `git diff | grep | grep -Ev | grep -qv 'Page generated'`
  under `set -euo pipefail`. A SIGPIPE upstream makes a real Notion page change look like timestamp-only churn, and
  the else branch restores HEAD over it.
Scripts without pipefail (ci-late-work-summary, ci-red-develop-alert, attestation-hash-guard) are not affected: there
the pipeline's status is grep's.

## Fix

Each test now feeds grep from a herestring (same pattern, same flags, same text; a herestring adds one trailing
newline, which grep reads as the end of the last line, as before). regenerate-register.sh captures the changed lines
first and greps the captured text, with an explicit non-empty check (a herestring of an empty string is one empty
line, which `grep -v` would match).

## Verification

All five changed tests pass locally (RBENV_VERSION=3.4.4); `scripts/regenerate-register.sh --check` green.
