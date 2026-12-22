# Learnings archive

- `LEARNINGS-2026-01_to_2026-09.md` is the original `LEARNINGS.md` monolith (683 entries,
  about 1.2 MB), moved here byte-for-byte on 2026-09-12 except for five entries prefixed
  `[SUPERSEDED ...]` because they describe the retired Render platform, Node 20, or an
  Ember 3.28 recipe. A sixth, the 2026-07-16 `.lint-todo` line-shift gotcha, was marked
  `[SUPERSEDED 2026-09-21 ...]` when its cause was found to be wrong, and seven lint-baseline entries were
  prefixed `[SUPERSEDED IN PART 2026-09-22 ...]` for regenerate recipes that skip approval, overstate
  what a baseline check proves, or advise on fixing or placing code around shifted findings. Grep it by
  surface keyword; do not read it linearly.
- New lessons go one per file in a folder per month:
  `YYYY-MM/YYYY-MM-DD_<slug>.md` (create the folder if missing). Use the same shape as the
  curated file: a bold one-line title, two to seven lines, exactly one citation that resolves
  at HEAD, never a dated task-log filename. One file per lesson means two open PRs never edit
  the same file, so they cannot conflict here. (GitHub ignores `merge=union` and other custom
  merge drivers, so a shared append file conflicts on nearly every PR.)
- The monthly files `2026-09.md` to `2026-12.md` were the append targets until 2026-12-21. They
  stay as they are, so the citations of them in code and tests still resolve, and take no new
  entries.
- Grep the whole folder (`grep -rn <keyword> docs/task-management/learnings-archive/`), which
  covers the monolith, the monthly files and the month folders.
- Promotion into `../LEARNINGS.md` (the curated, under-300-line file every agent reads) is
  a deliberate, reviewed edit that must satisfy the admission rule stated at the top of
  that file. Append here is cheap; promotion is curated.
