# 2026-12-21: learnings archive, one file per entry

Branch: `traci/docs/learnings-one-file-per-entry`

## Why

Every PR that follows Rule #0 item 8 appends its lesson to the end of the same file,
`learnings-archive/YYYY-MM.md`, so any two open PRs conflict there. On 2026-12-18 that meant
11 conflict resolutions across 9 PRs; 84 commits touched `2026-12.md` this month.

## Options checked

- `merge=union` in `.gitattributes`: GitHub's merge and conflict check ignore custom merge
  drivers (GitHub community discussion #9288, checked 2026-12-18). Rejected.
- Appending at a random point in the file: lowers the conflict rate but does not end it. Rejected.
- One file per entry under a month folder: two PRs never write the same path. Chosen.

## Change

- New lessons go in `learnings-archive/YYYY-MM/YYYY-MM-DD_<slug>.md`, one lesson per file, same
  entry shape as before.
- The existing monthly files (`2026-09.md` to `2026-12.md`) and the monolith stay as they are, so
  every citation of them in code and tests still resolves. They take no new entries.
- Text updated where the old append target is named: `CLAUDE.md` Rule #0 item 8,
  `.github/copilot-instructions.md`, `docs/task-management/README.md`, `LEARNINGS.md`,
  `learnings-archive/README.md`. `AGENTS.md` names only the folder, so it is unchanged.
- No script, hook or workflow reads the archive (`git grep` for the path, 2026-12-21).

## Verified

- The new path form is not gitignored (`git check-ignore` exit 1 on a probe file).
- `grep -r` over `learnings-archive/` reaches files in the month folders, so the "grep the archive"
  instruction still works unchanged.
