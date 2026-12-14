---
name: promote-finding
description: Promote a Critical/High finding from a PR-time review (the /review-pr or /adversary-review CLI pass, or the Codex GitHub connector's PR review) into the durable findings register as status "open". Code/path evidence only; never closes, downgrades, or triages. User-invoked only (/promote-finding).
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash
---

# /promote-finding: bridge a PR review finding into the register

The Codex GitHub connector posts its review on the PR, and the `/review-pr` + `/adversary-review`
CLI passes post findings to a PR comment and a Google Chat thread; then they evaporate. The one store with a lifecycle, the
findings register `audit-reports/FINDINGS.json` in the compliance records repo, is fed only by the periodic `/audit-run` and never
sees PR-time findings. This skill closes that gap: it promotes a **reviewed, real, Critical/High**
PR finding INTO the register as `status: "open"` so it gets tracked and triaged instead of just
logged. It is the manual, governed counterpart of `/audit-run`'s automatic fan-out.

The register is the single source of truth and must never regress. This flow only ever ADDS a
finding as `open` (disposition `untriaged`); it never closes, downgrades, accepts risk, or sets a
disposition. **Only Scot** does any of those (plan section 5.6, checkpoint 1). Enforcement is
mechanical: `scripts/promote-finding.rb` refuses to write any other status or disposition.

## Where the register lives (step A5)

The register and everything derived from it live in the private `lingolinq/compliance-records`
checkout at `LL_RECORDS_DIR`. Every `audit-reports/...`, `docs/legal/...` and `scripts/...` path
below is in that checkout, and the scripts are the records repo's own. The copies under
`audit-reports/` and `docs/legal/` in this repo are frozen until step A6 removes them: never read,
edit or fall back to them. Promoting writes the register, so start every command that touches it
with a resolver line from `/audit-run` Step 0: `--write` (a clean records checkout on a branch other
than `main`) up to and including the promotion in Step 4, and `--branch` (the same branch, with the
promotion's uncommitted work allowed) after it. Run the records scripts in a subshell from inside it
with this checkout as the code root:
```
AAC="$(git rev-parse --show-toplevel)" && R="$(ruby "$AAC/scripts/records_root.rb" --write)" || exit 1    # up to and including Step 4
AAC="$(git rev-parse --show-toplevel)" && R="$(ruby "$AAC/scripts/records_root.rb" --branch)" || exit 1   # after Step 4
(cd "${R:?}" && LL_AAC_DIR="$AAC" <command below>)
```
If the resolver refuses, STOP and show Scot its message. Commit the promotion in the records checkout,
never `git add -A`, and nothing in this repo.

## Why this is a manual command (not a hook, not an n8n auto-promote step)

1. **SSOT write governance.** `FINDINGS.json` is the compliance SSOT (PII-free, Tier 2). The
   concern is not a reviewer *seeing* the register -- under the two-tier policy an approved
   reviewer may -- it is letting bot-curated content be written *into* the SSOT automatically,
   which would require giving an automated reviewer write access to the repo register: a
   governance and attack-surface violation.
   Promotion is operated manually from a trusted session.
2. **False-positive control.** AI reviewers carry a 5-15% false-positive rate. Auto-promotion
   would flood the register with FPs. A human (you) deciding "yes, this one is real, track it" IS
   the triage gate the 2026-06-14 evaluation calls the differentiator (attribution + ownership).
3. **It mirrors `/audit-run`:** user-invoked orchestrator + deterministic merge helper + only-Scot
   governance. Same shape, different source.

## Hard rules (always)

- **Human-gated promotion.** The register is Tier 2 (PII-free), so an approved reviewer may see
  it; the gate here is governance, not routing. YOU decide what enters the SSOT: you may promote
  findings that a reviewer (`/review-pr`, the Codex GitHub connector, `/adversary-review`)
  produced, but only after reading and re-judging them yourself -- never auto-forward a
  reviewer's verdict into the register.
- **Code/path evidence only.** Every promoted finding must carry `evidence.file` + a `snippet`
  that resolves at `evidence.sha`. No student/patient data, no secrets, no finding bodies with
  identifiers ever enter the register. `promote-finding.rb` REFUSES (does not redact) any finding
  whose text matches a PII or secret shape.
- **Critical/High only.** Medium/low PR findings are not promoted (keeps the register signal-dense).
- **Read the outgoing text before any push.** The promotion is committed in the records checkout,
  whose register syncs to Notion and keeps its withheld forms until step R3. Before pushing, apply the
  read in `/audit-run` Step 7b to every outgoing commit: a promoted finding states an unfixed issue at
  claim level only.
- **Only Scot** closes, downgrades, accepts risk, or sets a disposition.

## Step 1: Gather the reviewed findings

Get the findings from ONE of:
- a `/review-pr` or `/adversary-review` run you just did in this session (read its output), or
- the Codex GitHub connector's review on the PR. Its findings are mostly inline review comments,
  which `gh pr view --comments` does not show: read
  `gh api --paginate repos/lingolinq/LingoLinq-AAC/pulls/<PR#>/reviews` and
  `gh api --paginate repos/lingolinq/LingoLinq-AAC/pulls/<PR#>/comments` (or the same endpoints
  through the route in `.claude/rules/github-pr.md` where `gh` is unavailable). Read it yourself; you are the
  promotion gate, and it is advisory input you re-judge, not a source you forward verbatim.

You decide which findings are REAL and worth tracking. Do not promote speculative or duplicate
findings; cross-check the register first (Step 2).

## Step 2: Cross-check the register first

`(cd "${R:?}" && scripts/fetch-evidence-commits.sh "$AAC" && LL_AAC_DIR="$AAC" ruby scripts/citation-check.rb)`
must be green before you start (do not promote onto a red register). Then check whether each candidate already exists: a finding's id is
`LL-` + first 10 hex of `sha256(ruleKey + "|" + file)` (for a row whose ruleKey is the
self-referencing withheld form, `minimized-finding-` + its own id, lowercased, citation-check does not recompute the id).
If it already exists and is `open`,
promotion just refreshes its `lastSeen` and notes; if it exists at `verified-closed` /
`accepted-risk` / `superseded` / `remediated-unverified`, or carries a Scot-set disposition,
promotion flags it `regression: true` for your review and Scot's decision (it is NOT reopened
automatically).

## Step 3: Build the promotion input (code/path evidence only)

For each finding to promote, capture the exact `file`, `line`, and a verbatim `snippet` from the
code AT a real commit SHA. The sha must be reachable in the local git repo so
`git show <sha>:<file>` works, AND it must stay reachable when citation-check later runs in CI.
**Prefer the post-merge `develop` sha** for durability (`develop` is the settled base); a PR-branch head sha works at promotion
time but can be orphaned by a later rebase/force-push or branch deletion, which would redden
citation-check. The `snippet` must be a SINGLE source line (citation-check matches per line; a
multi-line snippet is refused). Write a JSON file:

```json
{
  "source": "pr-review",
  "pr": 391,
  "reviewer": "claude-senior-dev",
  "findings": [
    {
      "ruleKey": "short-stable-kebab-key",
      "title": "One-line description (no PII, no secrets)",
      "severity": "critical",
      "confidence": "high",
      "frameworks": ["FERPA"],
      "evidence": { "type": "code", "file": "app/...", "line": 42, "snippet": "verbatim code line", "sha": "<commit sha>" },
      "remediation": { "options": "what to do", "timeframe": "30d" },
      "notes": "context, code/path only"
    }
  ]
}
```

`ruleKey` is the finding's stable identity; pick a descriptive kebab key and reuse the same key if
the same issue recurs (recurrence then shows as one id over time, not a duplicate). Never emit a
`minimized-finding-` ruleKey: that is the register's self-referencing withheld form, not a key a
finding is derived from. To re-find a row that carries it, use its original key from the private
evidence store with the row's stored `evidence.file`, and first confirm that `LL-` + first 10 hex of
`sha256(key + "|" + file)` equals the row's id; if it does not, stop and hand it to Scot rather than
promoting.

## Step 4: Promote (deterministic, governed)

```
AAC="$(git rev-parse --show-toplevel)" && R="$(ruby "$AAC/scripts/records_root.rb" --write)" || exit 1
(cd "${R:?}" && LL_AAC_DIR="$AAC" ruby scripts/promote-finding.rb \
  --register audit-reports/FINDINGS.json \
  --in /tmp/pr-review-findings.json \
  --out audit-reports/FINDINGS.json \
  --summary /tmp/promote-summary.json \
  --owner <named-owner>)           # who is responsible for triaging this; defaults to "unassigned"
```

The script: promotes Critical/High only; refuses any finding carrying PII/secret shapes; refuses
any finding whose snippet does not resolve (per-line) at its sha (would redden citation-check);
adds new findings as `open` / `untriaged` with PR provenance (`source` + a notes line); flags
regressions; and asserts it never wrote a Scot-owned status or a non-untriaged disposition. Read
the summary: `new`, `reseen`, `regressions`, `skipped` (with the reason each was skipped/refused).

**Expect some conservative false refusals.** The PII/secret gate errs on the safe side (refuse,
never redact-in). A snippet line containing a numeric literal with underscores (`30_000`), a
dotted version (`1.2.3.4`), or a `password =`/`token =`/`secret:` assignment can match the
PII/secret shapes and be refused even when it is not real PII. If a legitimate finding is refused
for this reason, cite a different (cleaner) line of the same issue, or paraphrase the surrounding
line; do not fight the gate. Conservative is correct here.

## Step 5: Validate + regenerate all derived artifacts

Promoting a finding can change severity counts and bundle membership, so it is not enough to
rebuild `FINDINGS.md` alone — the Notion mirror, compliance calendar, document register, and
publication-status report all derive from the register and the records repo's integrity CI
fails the merge if any drifts. Regenerate them all in one governed, ordered step:

```
(cd "${R:?}" && scripts/regenerate-register.sh --code-root "$AAC")   # gate on citation-check, render all, re-verify
```

This gates on `citation-check` first (refuses to render onto a register whose evidence does not
resolve), renders every derived artifact in dependency order, then re-runs the exact `--check`
verifications CI uses, so a green run here covers most of the records repo's integrity checks. It does not run
the minimized-disclosure guard (`ruby scripts/minimized-disclosure-guard.rb --check --code-root "$AAC" --base-ref <base>`)
or its test (`scripts/tests/minimized-disclosure-guard-test.sh`), and its legal-naming check uses a
different base than CI, so a local green can still be a CI red. It writes
local artifacts only and never pushes to Notion/Drive (those sync in their own CI workflows).
Run `(cd "${R:?}" && scripts/regenerate-register.sh --code-root "$AAC" --check)` to verify without regenerating artifacts; its
attestation harness edits `docs/legal/AI_GOVERNANCE_MEMO.md` for a moment and restores it.

If citation-check is red, a promoted snippet does not resolve at its sha (usually the sha is not
fetched locally, or the snippet was not copied verbatim). Fix the evidence and re-run; do not
commit a red register.

### If `document-register-render --check` fails with contentHash drift

Read the FAIL line carefully — it tells you which case you are in:

| Message says | Meaning | What to do |
|---|---|---|
| `contentHash drift for "…"` and **`(run render)`** / unattested | File changed; register row hash is stale | `(cd "${R:?}" && scripts/regenerate-register.sh --code-root "$AAC")`, commit JSON + `.md` in the records checkout |
| `contentHash drift on the ATTESTED row` / points at `/re-attest-record` | Scot signed those bytes; fingerprint must not be overwritten | **Stop. Do not run render.** Revert the file edit, or ping Scot / `/re-attest-record` |

Attested = the register row has `attestation.attestedBy` (and a pinned `attestedContentHash`). Empty
`attestation: {}` means unattested — regenerate is fine. Full triage table:
`docs/legal/COMPLIANCE_DOCS_GUIDE.md` in the records checkout ("When CI is red").

<details><summary>Underlying commands (if you need to run one render in isolation)</summary>

Run each from inside the records checkout with `LL_AAC_DIR="$AAC"` set, as above.

```
ruby scripts/citation-check.rb audit-reports/FINDINGS.json          # validate evidence (exit 0)
ruby scripts/citation-check.rb --render audit-reports/FINDINGS.json # rebuild FINDINGS.md
ruby scripts/document-register-render.rb                            # DOCUMENT-REGISTER.md + JSON hashes
ruby scripts/compliance-calendar-render.rb                          # compliance-calendar.md
ruby scripts/compliance-notion-publish.rb                          # local Notion mirror render
ruby scripts/compliance-publication-status.rb                      # publication status report
```
</details>

## Step 6: Report to Scot (he owns triage)

- What was promoted (id, ruleKey, severity, PR, owner), what was skipped/refused and why.
- Confirm citation-check is green.
- Remind: these land `open` / `untriaged`. **Only Scot** sets a disposition
  (accepted / fixed / dismissed-false-positive / wontfix) or closes the finding. To triage, Scot
  edits the finding's `disposition` block in `FINDINGS.json` (`state`, `decidedBy`,
  `decidedDate`, `rationale`) and re-renders; or moves it to `verified-closed` /`accepted-risk`
  with `closureEvidence.attestation` when the issue is resolved/accepted.

## Guardrails (always)

- The register is the single source of truth and never regresses; this flow only adds `open`.
- Code/path evidence only; PII/secret-bearing findings are refused, never redacted-in.
- Compliance content is Tier 2 (PII-free output): any approved reviewer is permitted; the data-bearing-path guard is the boundary.
- Promotion does not change `meta.auditedSha` (these findings are anchored to their own PR sha,
  not the last /audit-run tree). If you instead file a finding through `audit-merge.rb` outside a
  full `/audit-run`, pass `--no-restamp` to get the same guarantee; never pass the register's
  existing `auditedSha` to dodge the restamp, which silently anchors the evidence to a commit it
  was never verified against (see `audit-reports/README.md` in the records checkout, "The audit
  pointer vs. the evidence anchor").
