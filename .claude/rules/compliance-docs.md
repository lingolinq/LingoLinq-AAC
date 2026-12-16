# Compliance records live in the private records repo

- **Where they are.** The findings and document registers, the legal and policy docs,
  `COMPLIANCE.md`, the audit run log and the private run records are kept in the private
  `lingolinq/compliance-records` repository, checked out at `LL_RECORDS_DIR`
  (`scripts/records_root.rb` checks the value). Its own `AGENTS.md`, `docs/legal/README.md` and
  `docs/legal/COMPLIANCE_DOCS_GUIDE.md` govern them. The copies under `audit-reports/`,
  `docs/legal/` and `COMPLIANCE.md` in this repo are frozen until step A6 removes them: never
  read, cite, edit or fall back to them. There are two exceptions, both because this repo's
  required `audit-artifacts-integrity` check still reads the frozen copies (`/pr-preflight` P3):
  refreshing an unattested `contentHash` here when a file the frozen register hashes changes, and
  moving a `CAPABILITY-LEDGER.json` evidence `line` to the new number of the same, unchanged source
  line when a change here shifts it, then re-rendering `docs/legal/CAPABILITY_LEDGER.md` and
  refreshing the unattested `contentHash` of that render's register row (the register's `.json` and
  `.md`). A snippet that occurs on more than one line of the BASE file, or a cited line the diff edits
  or removes, is a stop: ask Scot. P3 has the two checks.
- **Paired PRs.** A change here that alters something a compliance record claims (a control, a
  data flow, a retention period, a subprocessor), or that edits a file a register row hashes,
  needs a matching PR in the records repo. Link it in this PR's body, or list the stale record as
  a follow-up. Sweep the records for the claim with
  `git -C "${LL_RECORDS_DIR:?}" grep -n -i "<subject>" -- docs/legal/ audit-reports/ COMPLIANCE.md`.
- **Governance.** Only Scot closes a finding, downgrades severity, accepts risk, or attests a
  document. `audit-merge.rb` only ever adds findings or marks them open. Restamping
  `meta.auditedSha` is a governance act: only an `/audit-run` passes `--sha` bare; any other
  addition uses `--sha <trueCommit> --no-restamp`. One formal full `/audit-run` per year
  (calendar row `rev-audit-run-annual-full`); ad hoc runs any time, with no sign-off stamp PR.
- **No user data.** No student or patient data ever appears in a finding, a snippet, a record or
  a legal doc. Evidence is code and config only. This repo is public: no register row text, finding
  detail or private run record content goes in any file, commit or PR here.
- Add a gate, review round, attestation or consent step only when a law, a signed contract or a
  real incident calls for it, and name which.
