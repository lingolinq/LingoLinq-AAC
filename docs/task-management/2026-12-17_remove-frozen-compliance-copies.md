# 2026-12-17: remove the frozen compliance copies from this repo (step A6)

## Goal

Step A6 of moving the compliance records into the private `lingolinq/compliance-records` repo. A5
(#1548) pointed every audit tool here at the records checkout named by `LL_RECORDS_DIR`; this step
deletes what A5 left behind here:

- the frozen records: `audit-reports/`, `docs/legal/`, `COMPLIANCE.md`;
- the 19 register scripts, their 9 shell harnesses and `spec/scripts/notion_rich_text_spec.rb`,
  all of which already run in the records repo;
- the `audit-artifacts-integrity` CI job (every step called one of those scripts) and the two
  Notion sync workflows;
- the `.gitleaks.toml` allowlist for the register files and `.gitattributes` line 1;
- the docs half of `spec/lib/retracted_hipaa_floor_citations_spec.rb` (the code half stays).

It also adds one README line on how a district requests the records, and rewrites the instruction
text that said "frozen until step A6".

Out of scope (step A7 and Scot): the roughly 40 code comments and 5 error strings that name
`docs/legal/...`, the Notion cutover, and the n8n pattern change.

## Approval for the test changes

- Decision D8 in the private-registers plan (2026-11-10, section 1a): "Approved: the tests in
  section 2.3 move with their scripts, and the spec is split as described in 2.4". Section 2.4:
  "Split it. The code half stays in AAC RSpec and the docs half becomes a records-repo check."
- Two more test changes, approved by Scot on 2026-12-17 in the A6 session:
  - the "audit-merge restamp" block of `scripts/tests/audit-fanout-gate-test.sh` (5 cases, from
    #1244) moves to the records repo as `scripts/tests/audit-merge-restamp-test.sh`, because this
    repo no longer has `audit-merge.rb` and the records repo had no test of the restamp refusal;
  - one case in `scripts/tests/records-root-test.sh` used `audit-reports/` as its example of a
    folder inside this checkout; it now uses `scripts/`. The case, its expected exit and its
    expected message are unchanged.

## Learnings consulted

- `learnings-archive/2026-12.md`, "A guard hook that crashes lets the call through": the
  compliance-officer write hook still denies writes to the deleted paths; checked below that the
  dangling-symlink case denies for the same reason as before.

## Findings

- `audit-artifacts-integrity` is a required status on `develop`, `staging` and `main` through
  classic branch protection (the three rulesets carry no status-check rule). This PR cannot post
  it, so it shows as expected until Scot removes the context (plan decision D9).
- No records register row hashes a file this PR deletes: the 11 rows with `repo=LingoLinq-AAC` are
  all `.claude/agents/*.md`, and this PR does not edit them.
- Delta sync: of the 16 commits here that touched the record paths since the records seed, only
  #1513 was not yet in the records repo; records PR #14 ports it. The plan's delta-sync command
  names only the record folders, so it missed #1473 (2598c1d7c), which fixed four of the moved
  scripts (a `printf | grep -q` race under pipefail). The adversary review found it; records PR #15
  ports it. Every other moved script differs from its records copy only by the records repo's own
  two-root changes (no other commit here touched them after the seed).
- Without the spec split, the whole spec file fails at load time (`Errno::ENOENT`, 0 examples): the
  retention-schedule `describe` reads `docs/legal/2026-09-22_data-retention.md` while loading.
- Without the records-root edit, its case fails: the resolver now says "is not a directory" instead
  of "inside the LingoLinq-AAC checkout".
- The disclosure guard no longer runs on PRs here. The records repo's nightly run scans `develop`,
  `staging`, `main` and every open PR head, and its integrity run scans `develop` (plan section
  5, "Lost property").

## Paired records PRs

- #14: port #1513's retention rows (delta sync). Merge before this PR.
- #15: the restamp test, the `.gitattributes` line and the #1473 port. It touches only the records
  repo's own files, so it can merge before or after this PR.

## Follow-ups (not in this PR)

- The finder agents and `compliance-officer.md` still say "never this repo's frozen copy" or
  "frozen until step A6". Each file is a records-hashed row, so editing it needs a records pairing.
- `.claude/hooks/compliance-officer-write-scope.sh`'s deny message still says the copies here "are
  frozen".
- The spec example that checks `lib/tasks/scheduler.rake` names the `docs/legal/` drafts; A7's
  comment rewording has to update that example with the comment.
