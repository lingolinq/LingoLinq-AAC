---
name: compliance-status
description: Surface LingoLinq-AAC's current compliance posture - open Critical/High findings from the register, calendar items due or overdue, register-hygiene flags, and the regulatory-watch delta. User-invoked only (/compliance-status). Read-mostly; drafts artifacts for Scot's attestation, never closes findings or sends anything externally.
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash, Agent
---

# /compliance-status: LingoLinq compliance posture

The user-invoked entry point for the `compliance-officer` agent. It runs in the trusted main
session and dispatches the read-mostly `compliance-officer` to report program state. It never
closes a finding, never edits application code, and never sends anything externally. The
findings register (`audit-reports/FINDINGS.json`) is the single source of truth for status;
only Scot moves a finding to `verified-closed`/`accepted-risk`.

The register, the calendar and the drafts live in the private `lingolinq/compliance-records`
checkout at `LL_RECORDS_DIR` (step A5); every `audit-reports/...` and `docs/legal/...` path below is
in that checkout. The copies in this repo are frozen until step A6 removes them: never read or report
from them. The status read works on any records branch, `main` included. The officer's drafts do
not: its write hook allows them only while the records checkout is on its own branch, not `main`, so
a session pointed at `main` gets the report and no drafts. If the resolver below refuses, stop and
show Scot its message.

## Run context (dynamic injection)
- Audited commit: !`git rev-parse HEAD`
- Audited ref: !`git rev-parse --abbrev-ref HEAD`
!`R=$(ruby scripts/records_root.rb 2>&1) || { echo "- Records checkout: REFUSED: $R"; exit 0; }; (cd "${R:?}" && ruby scripts/compliance-status-context.rb) | grep -v '^- Audited'`

## Step 1: Preflight
Confirm the register exists and citations are green, from the records checkout with this checkout as
the code root (expect exit 0). If red, note it - posture cannot be asserted on a broken register.
```
AAC="$(git rev-parse --show-toplevel)" && R="$(ruby "$AAC/scripts/records_root.rb")" || exit 1
(cd "${R:?}" && scripts/fetch-evidence-commits.sh "$AAC" && LL_AAC_DIR="$AAC" ruby scripts/citation-check.rb)
```

## Step 2: Dispatch the compliance-officer
Spawn the `compliance-officer` agent with the Agent tool and NO `name` (a named spawn can launch a
teammate, which does not get the definition's hooks; finding LL-c667ec15e3), passing the audited SHA
and the resolved records checkout path. Ask it to:
1. Read the records checkout's `audit-reports/compliance-calendar.json` and surface items due within 90 days or overdue.
   This includes the audit-run cadence (`rev-audit-run-annual-full` = the one formal full run per
   year: full fan-out + adversary verify, then Scot's sign-off stamp PR). Ad hoc runs have no calendar
   row. Cadence dates are advisory, not a claim.
2. Read the register and flag hygiene issues: findings past severity SLA, recurrences
   (`regression: true`), and stale evidence (citation-check failures).
3. Report the headline: open Critical and High counts (no synthetic score - decision 5.9.2).
4. Summarize the latest regulatory-watch delta notes (write fresh ones only if asked, since
   fresh WebSearch on every status check is wasteful - do a dated refresh on a calendar cadence).
5. List any DRAFT artifacts awaiting Scot's attestation.

## Step 3: Report (read-mostly)
Present the officer's report to Scot:
- **Headline:** open Critical / High from the register, with the audited SHA.
- Calendar items due/overdue (escalate anything inside 90 days).
- Register hygiene flags and recommended next actions (recommendations only).
- DRAFT artifacts awaiting attestation (Posture Report, ACR, AI Governance Memo).
- Reminder: only Scot closes, downgrades, or accepts risk; nothing customer-facing leaves
  without his sign-off; the Notion publish is a separate human-initiated one-way step.

## Guardrails (always)
- Read-mostly: the officer drafts only on the compliance artifact allowlist in the records checkout
  (`audit-reports/compliance-calendar.*`, dated hygiene/regulatory notes, `docs/legal/*.md`); a
  PreToolUse hook enforces it and denies every write when `LL_RECORDS_DIR` is missing or invalid, or
  the records checkout is on `main` or not on a branch. Never
  `FINDINGS.json`. No application-code edits, no external sends.
- No student/patient data in any output (code-only evidence; public regulation text).
- Compliance content is Tier 2 (PII-free output): any approved reviewer is permitted; the data-bearing-path guard is the boundary.
- The register is the only authoritative status; dated reports are point-in-time snapshots.
