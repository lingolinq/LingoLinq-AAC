---
name: pr-preflight
description: Mandatory checklist before opening a PR or pushing to an open PR in LingoLinq-AAC. Claim verification against HEAD, entry-point enumeration for auth/visibility changes, the generated-artifact checks that mirror the audit-artifacts-integrity CI job, the cross-doc sweep for compliance docs, the honest status block the PR template expects, and the behavioural definition of done for UI flows. Run it yourself before every push; invoke as /pr-preflight.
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

## P3. Generated artifacts and git metadata (compliance or register PRs)

**Where the records live (step A5).** The registers and legal docs are kept in the private
`lingolinq/compliance-records` repository, checked out at `LL_RECORDS_DIR`. The copies under
`audit-reports/`, `docs/legal/` and `COMPLIANCE.md` here are frozen until step A6 removes them, so a
record change is a records PR, not an edit here. Two cases still touch this repo:

- **A PR here that edits a file a register row hashes** (the agent definitions under
  `.claude/agents/`, for example). Until A6, this repo's CI still checks its own frozen register,
  so refresh only the unattested `contentHash` values here with the checks below. The records
  register hashes the same files and goes red when this PR merges, so it needs a **paired records PR**
  that refreshes the same rows. List the refreshed rows in this PR's body so the records PR can
  match them. An attested row is a stop: `/re-attest-record`.
- **A PR here that moves a line the capability ledger cites.** `capability-check.rb --check`
  compares each evidence `snippet` with the exact `line` it names, so adding lines above a cited
  one (a new flag in `lib/feature_flags.rb`, for example) fails the required check. With `<merge-base>` the
  PR's merge base (`git merge-base HEAD origin/<base branch>`), the row may move only when both hold:
  - the snippet occurs on exactly one line of the BASE file (substring match, as the check does).
    Read it from the ledger by row id rather than pasting it, since a snippet can contain quotes;
    this prints `1`, and refuses a missing or invalid merge base:
    ```
    ruby -rjson -ropen3 -e 'abort("usage: <row-id> <merge-base>, both required") unless ARGV.size == 2 && !ARGV[0].empty? && !ARGV[1].empty?; _, ok = Open3.capture2e("git", "rev-parse", "--verify", "--quiet", "#{ARGV[1]}^{commit}"); abort("not a commit: #{ARGV[1]}") unless ok.success?; row = JSON.parse(File.read("audit-reports/CAPABILITY-LEDGER.json"))["capabilities"].find { |c| c["id"] == ARGV[0] }; e = row && row["currentEvidence"]; abort("no ledger evidence for row #{ARGV[0]}") unless e && e["file"] && e["snippet"]; out, st = Open3.capture2("git", "show", "#{ARGV[1]}:#{e["file"]}"); abort("cannot read #{e["file"]} at #{ARGV[1]}") unless st.success?; puts out.lines.count { |l| l.include?(e["snippet"]) }' <row-id> <merge-base>
    ```
  - the cited line survives unchanged: in `git diff <merge-base> -- <file>` it is never a `-` line.

  Then take its new number from the diff's offset, move only that row's `line` in
  `audit-reports/CAPABILITY-LEDGER.json`, run `ruby scripts/capability-check.rb --render`, and run
  `scripts/regenerate-register.sh` to refresh the unattested `contentHash` of the render's register
  row. That rewrites four frozen files: the ledger JSON, `docs/legal/CAPABILITY_LEDGER.md`,
  `audit-reports/DOCUMENT-REGISTER.json` and `audit-reports/DOCUMENT-REGISTER.md`. Never change a
  `snippet` or a `status` here. If either condition fails, stop and ask Scot instead: a snippet with
  a second copy would turn the check green on the copy after the cited code was removed, and an
  edited or removed line means the capability claim changed, which the frozen ledger here still
  fails and only he can approve along with the records PR. The records ledger cites the same lines,
  so list the moved rows in this PR's body for the paired records PR.
- **A PR here that changes something a compliance record claims** (a control, a data flow, a
  retention period, a subprocessor). It needs a paired records PR that updates the claim; link it in
  this PR's body, or list the record as a known-stale follow-up.

The register checks for the records repo run there, with this checkout as the code root:
```
AAC="$(git rev-parse --show-toplevel)" && R="$(ruby "$AAC/scripts/records_root.rb")" || exit 1
(cd "${R:?}" && scripts/regenerate-register.sh --code-root "$AAC" --check)
(cd "${R:?}" && ruby scripts/register-lint.rb audit-reports/FINDINGS.json audit-reports/ember-upgrade/FINDINGS-EMBER.json)
```

The checks below cover this repo's frozen copies until A6, and most of the CI job
`audit-artifacts-integrity`. The wrapper does not run the
minimized-disclosure guard or its test, and its legal-naming check compares against
`origin/staging` while CI compares against the PR's base, so run the wrapper and then the
base-pinned checks, with `<base>` the PR's base branch (`gh pr view <n> --json baseRefName`):

```
scripts/regenerate-register.sh --check    # verify only; omit --check to regenerate
base=$(git merge-base HEAD origin/<base>)
ruby scripts/legal-naming-check.rb --base-ref "$base" --check
ruby scripts/minimized-disclosure-guard.rb --check --base-ref "$base"
scripts/tests/minimized-disclosure-guard-test.sh
```

Or the individual checks:

```
ruby scripts/compliance-notion-publish.rb --check
ruby scripts/document-register-render.rb --check
ruby scripts/compliance-calendar-render.rb --check
ruby scripts/compliance-publication-status.rb --check
ruby scripts/capability-check.rb --check
ruby scripts/register-lint.rb audit-reports/FINDINGS.json audit-reports/ember-upgrade/FINDINGS-EMBER.json
git diff --check
```

Exec bit: only for CHANGED scripts that a doc or skill invokes directly (`./script`),
not every file under `scripts/`. List them explicitly, for example:

```
for s in scripts/regenerate-register.sh; do
  git ls-files -s "$s" | awk '$1 !~ /^100755/ {print "NOT EXECUTABLE: " $4}'
done
```

If a doc instructs running a script directly, the executable bit is part of the PR. If a
check fails, fix it in THIS PR before pushing.

**contentHash drift triage:** read whether the FAIL names an ATTESTED row. Unattested:
run `scripts/regenerate-register.sh` and commit. Attested: stop, do not run render;
revert the file or use `/re-attest-record`. See `docs/legal/COMPLIANCE_DOCS_GUIDE.md` in the records
checkout ("When CI is red").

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
  or the `data-bearing-paths` gate.
- **Rounds.** Up to two review rounds by default. The responsible senior developer may run
  additional rounds when needed, recording the reason in the PR; an agent never decides this
  itself and runs an extra round only when that developer asked. Additional reviews
  do not authorize merging; existing privacy checks, review requirements, Critical/High
  blockers, GitHub checks, and merge approvals still apply.

A Critical or High finding from any review blocks the PR until addressed.
