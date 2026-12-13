# 2026-12-12: audit and compliance tools read the private records repo (step A5)

## Goal

Point `/audit-run` and the other compliance tools in this repo (the finder agents, the
compliance-officer agent and its write-scope hook, `/promote-finding`, `/re-attest-record`,
`/compliance-status`, `/ember-audit-run`, the `/pr-preflight` register steps, the run logger and the
fan-out gate) at the compliance records checkout named by `LL_RECORDS_DIR`, instead of the copies
under `audit-reports/`, `docs/legal/` and `COMPLIANCE.md` here. With the variable missing or wrong,
every changed tool refuses; none falls back to the copies in this repo. Those copies stay frozen
until step A6 removes them.

## Learnings consulted

- `learnings-archive/2026-10.md`, "Named agent spawns lose frontmatter wiring": the gate binds
  evidence to a run start and counts spawn ids; this change keeps both and moves only where the log
  lives.
- `learnings-archive/LEARNINGS-2026-01_to_2026-09.md`, "compliance-officer write guard uses a file
  allowlist": the same allowlist and realpath resolution, now against the records root.

## Findings

- `scripts/tests/audit-fanout-gate-test.sh` runs in CI: `.github/workflows/ci.yml` runs
  `scripts/tests/agent-hook-guards-test.sh`, which calls it. CI has no records checkout, so the tests
  build a throwaway one (git init plus an origin URL), with no network.
- The logger and the gate stay in this repo. The gate reads this repo's agent definitions and
  skills; only the examination log moves to the records checkout.

## Plan

One shared resolver, `scripts/records_root.rb`, validates `LL_RECORDS_DIR` (absolute, no `..`, a
directory, not inside this repo after resolving symlinks, the top of a git work tree whose origin is
the records repo). The logger, the write-scope hook, the gate and the skills all call it.

## Status

In progress.
