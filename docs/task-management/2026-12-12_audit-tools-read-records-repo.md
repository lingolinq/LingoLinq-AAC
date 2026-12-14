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

- The compliance-officer write scope collapsed a new file in a new folder onto its nearest existing
  parent (it joined only the file name), so `audit-reports/new-folder/compliance-calendar.json`
  passed as the calendar. It now keeps every missing component.
- A fresh-context review of the branch found, and this branch fixed:
  - The write scope crashed (exit 1) on a value the resolver could not handle, such as a non-ASCII
    path in a C locale. Claude Code treats a non-zero hook exit as a non-blocking error, so the write
    went through. The resolver now returns a refusal instead of raising, the hook loads the resolver
    itself and denies if it does not load, and any other error in the write check denies.
  - Older than this branch: in a C locale the hook failed to parse an event with a non-ASCII path, and
    the empty event fell through as allowed. Hook input is now read as UTF-8, and an event that does
    not parse is denied.
  - A dangling symlink inside the records checkout was taken for a new file. The write scope now
    denies it; the logger and the gate refuse a log path that runs through a symlink.
  - The write-side skills checked `--write` (a clean tree) on every command, but a run dirties its own
    checkout at its first write. The first records command now uses `--write` and every later one
    `--branch` (a branch other than `main`, uncommitted work allowed).
  - `cd ""` and `git -C ""` both stay in the current checkout, so a skill snippet run without the
    resolver line would have acted on the frozen copies here. Snippets now use `${R:?}`.

## Verification

Run from this worktree on the final head (output in the PR):

- `bash -n .claude/hooks/*.sh`, `scripts/tests/agent-hook-guards-test.sh` (which runs
  `records-root-test.sh` and `audit-fanout-gate-test.sh`), `register-consumer-smoke-test.sh`,
  `document-register-render.rb --check`, `attestation-hash-guard-test.sh`,
  `LANG=C.UTF-8 scripts/regenerate-register.sh --check`: all exit 0.
- Each new test case was run red first against the previous resolver, hook, logger or gate, and the
  resolver's checks against one mutant each.
- A throwaway worktree of the records repo: `fetch-evidence-commits.sh` plus `citation-check.rb` pass,
  and the skill command lines, the logger, the gate and the write scope resolve to it with the
  variable set and refuse with it unset. No real `/audit-run` was run.
- First CI run on the PR: every RSpec shard failed at the agent-guard step with "records-root-test.sh:
  Permission denied". This checkout has `core.fileMode=false`, so git recorded the new test as 644
  while it ran locally as executable, and `agent-hook-guards-test.sh` runs it directly. Reproduced
  locally with `chmod -x` (1 of 141 fails, same message), then fixed with
  `git update-index --chmod=+x`; the guard test passes again.
- Review finding 3 (Scot, 2026-12-13: yes): the compliance-officer write scope now also uses the
  resolver's `--branch` rule, so a records checkout on `main` or on a detached HEAD gets no officer
  writes; uncommitted drafts on a branch are still allowed. New cases (main, detached, dirty branch,
  the deny names "on main") failed 3 of 145 against the old hook, then passed. The test's fake records
  repo now names its branch, so the result no longer depends on the machine's `init.defaultBranch`
  (checked with it set to `main` and to `master`). The agent edit moved the unattested
  `DOC-d9f17c6919` hash again; refreshed with the render script.

## Status

Ready for review. Not covered here: step A6 (deleting the frozen copies and their CI job) and the
records repo's `.gitignore` for the local run logs (the paired records PR).
