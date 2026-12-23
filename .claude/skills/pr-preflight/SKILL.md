---
name: pr-preflight
description: Mandatory checklist before opening a PR or pushing to an open PR in LingoLinq-AAC. Claim verification against HEAD, entry-point enumeration for auth/visibility changes, the paired records PR for compliance changes, the cross-doc sweep for compliance docs, the honest status block the PR template expects, and the behavioural definition of done for UI flows. Run it yourself before every push; invoke as /pr-preflight.
allowed-tools: Read, Grep, Glob, Bash
---

# PR Preflight

Work through every section that applies. The PR body sections in P5 are in
`.github/PULL_REQUEST_TEMPLATE.md`; fill them, do not delete them.

## P1. Claim verification

Every factual claim in the PR title, PR body, or any touched doc must be verified
against the CURRENT head, not against the plan, memory, or a prior session.

- Before writing "X is fixed / built / supported": open the file and confirm at HEAD.
- Any claim about a provider, integration, or capability (Anthropic, Gemini, SES, ZDR,
  BAA, encryption, retention) needs a fresh grep of runtime code first:
  `git grep -n -i "gemini\|anthropic\|ses_\|zdr" -- lib/ app/ config/ ':!spec'`
- Banned in PR bodies unless backed by a per-path test or trace: "both paths",
  "all call sites", "fully fixed", "no longer possible".
- Plans are hypotheses. Executing a plan written in another session means re-verifying
  every file-level claim in it before implementing.

## P2. Entry-point enumeration (any auth, access, or visibility change)

Enumerate every path to the resource before coding:

1. fresh server-rendered navigation
2. client-side SPA transition (Ember)
3. direct API call (verify with curl using raw params)
4. offline or cached content

Enforcement lives at the Rails API layer. Client-side Ember flags are UX polish, never
the security boundary. The PR body carries a table `| Entry point | Enforced at | Test |`
and lists any uncovered path under "Not covered", never omits it.

## P3. Paired records PR (a change the compliance records hash, cite or claim)

**Where the records live.** The registers and legal docs are kept in the private
`lingolinq/compliance-records` repository, checked out at `LL_RECORDS_DIR`. This repo keeps no copy
of them (step A6 removed the old ones), so a record change is a records PR, never an edit here. The
records repo's integrity checks run against this repo's `develop`, so three kinds of change here
need a **paired records PR**. Merge this PR first, then rerun the records PR's integrity check and
merge it. Make the records PR in a records worktree on its own branch (the `records` launcher), never
in the main records checkout: start every command that writes there with
`AAC="$(git rev-parse --show-toplevel)" && R="$(ruby "$AAC/scripts/records_root.rb" --branch)" || exit 1`,
which refuses `main` (`/audit-run` Step 0 has the detail).

- **A PR here that edits a file a register row hashes** (the agent definitions under
  `.claude/agents/`, for example). The records register goes red when this PR merges, so the paired
  records PR refreshes the same rows' unattested `contentHash`. List the rows in this PR's body so
  the records PR can match them. An attested row is a stop: `/re-attest-record`.
- **A PR here that moves a line the capability ledger cites.** The records repo's
  `capability-check.rb --check` compares each evidence `snippet` with the exact `line` it names, so
  adding lines above a cited one (a new flag in `lib/feature_flags.rb`, for example) turns it red
  once this PR merges. With `<merge-base>` this PR's merge base (`git merge-base HEAD origin/<base
  branch>`), the row may move only when both hold:
  - the snippet occurs on exactly one line of the BASE file (substring match, as the check does).
    Read it from the records ledger by row id rather than pasting it, since a snippet can contain
    quotes. Run this from this checkout; it prints `1`, and refuses a missing or invalid merge base:
    ```
    R="$(ruby scripts/records_root.rb)" || exit 1
    R="$R" ruby -rjson -ropen3 -e 'abort("usage: <row-id> <merge-base>, both required") unless ARGV.size == 2 && !ARGV[0].empty? && !ARGV[1].empty?; _, ok = Open3.capture2e("git", "rev-parse", "--verify", "--quiet", "#{ARGV[1]}^{commit}"); abort("not a commit: #{ARGV[1]}") unless ok.success?; row = JSON.parse(File.read(File.join(ENV.fetch("R"), "audit-reports/CAPABILITY-LEDGER.json")))["capabilities"].find { |c| c["id"] == ARGV[0] }; e = row && row["currentEvidence"]; abort("no ledger evidence for row #{ARGV[0]}") unless e && e["file"] && e["snippet"]; out, st = Open3.capture2("git", "show", "#{ARGV[1]}:#{e["file"]}"); abort("cannot read #{e["file"]} at #{ARGV[1]}") unless st.success?; puts out.lines.count { |l| l.include?(e["snippet"]) }' <row-id> <merge-base>
    ```
  - the cited line survives unchanged: in `git diff <merge-base> -- <file>` it is never a `-` line.

  Then the paired records PR takes the new number from this diff's offset, moves only that row's
  `line` in its `audit-reports/CAPABILITY-LEDGER.json`, and runs `ruby scripts/capability-check.rb
  --render` and `scripts/regenerate-register.sh --code-root "$AAC"` there. Never change a `snippet`
  or a `status`. If either condition fails, stop and ask Scot: a snippet with a second copy would
  turn the check green on the copy after the cited code was removed, and an edited or removed line
  means the capability claim changed, which only he can approve. List the moved rows in this PR's
  body.
- **A PR here that changes something a compliance record claims** (a control, a data flow, a
  retention period, a subprocessor). The paired records PR updates the claim; link it in this PR's
  body, or list the record as a known-stale follow-up.

The register checks run in the records checkout, with this checkout as the code root. Run them for
any of the three cases above:
```
AAC="$(git rev-parse --show-toplevel)" && R="$(ruby "$AAC/scripts/records_root.rb")" || exit 1
(cd "${R:?}" && scripts/regenerate-register.sh --code-root "$AAC" --check)
(cd "${R:?}" && ruby scripts/register-lint.rb audit-reports/FINDINGS.json audit-reports/ember-upgrade/FINDINGS-EMBER.json)
```

**contentHash drift triage:** read whether the FAIL names an ATTESTED row. Unattested: in the records
PR's worktree, after the `--branch` resolver line above, run
`(cd "${R:?}" && scripts/regenerate-register.sh --code-root "$AAC")` and commit it there.
Attested: stop, do not run render; revert the file here or use `/re-attest-record`. See
`docs/legal/COMPLIANCE_DOCS_GUIDE.md` in the records checkout ("When CI is red").

Exec bit: only for CHANGED scripts that a doc or skill invokes directly (`./script`),
not every file under `scripts/`. List them explicitly, for example:

```
for s in <changed script> ...; do
  git ls-files -s "$s" | awk '$1 !~ /^100755/ {print "NOT EXECUTABLE: " $4}'
done
```

If a doc instructs running a script directly, the executable bit is part of the PR. Run
`git diff --check` too. If a check fails, fix it in THIS PR before pushing.

## P4. Cross-doc consistency (a change to a compliance claim)

When a change alters any claim a compliance doc makes, sweep the records checkout:

```
R="$(ruby scripts/records_root.rb)" || exit 1
git -C "${R:?}" grep -n -i "<subject>" -- docs/legal/ audit-reports/ COMPLIANCE.md
```

Reconcile every instance in the paired records PR, or list the known-stale records in this PR's
body as explicit follow-ups. A register or ledger row marked "built" needs its evidence
resolvable at HEAD, never only at a historical SHA.

## P5. Honest status block (every PR body)

```
## Fix status
| Item | Status (Fixed / Partial: <scope> / Not fixed) | Evidence (file:line or spec) |
## Not covered by this PR
- <explicit list; "none" is acceptable only after P2>
## Author-Model
<model that wrote most of the diff, e.g. fable-5.1, sonnet-4.6, opus-4.7, human>
```

For an `/audit-run` register PR, "Not covered" says only that coverage detail is in the private run
record (`/audit-run` Step 7b, rule 3).

## P6. Behavioural definition of done (UI flows)

Done means the full lifecycle works: the action completes, the modal closes or
resolves, the caller callback fires, the list refreshes, and both success and failure
states are visible. A persisted record with a stuck UI is a High bug, not a partial
success. If you cannot execute the flow, say so in the PR body and request a manual
click-test of the SPECIFIC steps, listed.

## Then: review

Size the review to what the PR touches (root `CLAUDE.md`, "Before a PR"):

- **Normal PR: one review.** The Codex GitHub connector's automatic review counts, or one
  `/review-pr` pass. Confirm the PR actually got the connector review before counting it. A PR
  from an outside contributor (a fork) also needs a human review from the core team.
- **Dual review: `/review-pr` and then `/adversary-review`**, only when the PR touches
  authentication or sessions, consent or account ownership, access to another user's or
  organization's data, billing, AI model routing or the AI client, infra or deploy config,
  the `data-bearing-paths` gate, data handling (migrations included), sync and offline,
  or core communication (boards, speech output, access methods) (Scot, 2026-12-21 and
  2026-12-22). A PR that changes only docs, tests, copy or styling gets one review.
  The red-team pass runs once per PR, when it is ready for review, not on every push.
- **Rounds.** Up to two review rounds by default. A second round runs only to confirm the fix
  of a Critical or High from the first; when the first found none, apply the accepted fixes
  and run one `/review-pr` pass on the final head (the Codex connector reviews a PR once, when
  it is marked ready, and does not re-review later pushes). The responsible senior developer
  may run additional rounds when needed, recording the reason in the PR; an agent never
  decides this itself and runs an extra round only when that developer asked. Additional reviews
  do not authorize merging; existing privacy checks, review requirements, Critical/High
  blockers, GitHub checks, and merge approvals still apply.

A Critical or High finding from any review blocks the PR until addressed.
