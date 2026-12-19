# Learnings archive

- `LEARNINGS-2026-01_to_2026-09.md` is the original `LEARNINGS.md` monolith (683 entries,
  about 1.2 MB), moved here byte-for-byte on 2026-09-12 except for five entries prefixed
  `[SUPERSEDED ...]` because they describe the retired Render platform, Node 20, or an
  Ember 3.28 recipe. A sixth, the 2026-07-16 `.lint-todo` line-shift gotcha, was marked
  `[SUPERSEDED 2026-09-21 ...]` when its cause was found to be wrong, and seven lint-baseline entries were
  prefixed `[SUPERSEDED IN PART 2026-09-22 ...]` for regenerate recipes that skip approval, overstate
  what a baseline check proves, or advise on fixing or placing code around shifted findings. Grep it by
  surface keyword; do not read it linearly.
- **One file per lesson.** When a task finishes, write each durable lesson as its own new
  file, `YYYY-MM/YYYY-MM-DD_<slug>.md` (create the month folder if missing), dated the day
  the lesson was learned. Use an underscore after the date: `.gitignore` ignores
  `YYYY-MM-DD-*.md`, so a dash-named lesson never reaches the PR. Same shape as the curated
  file: a bold one-line title, two to seven lines, exactly one citation that resolves at
  HEAD, never a dated task-log filename.
- **Why not one file per month.** Until 2026-12-19 every PR appended to the end of the
  current `YYYY-MM.md`. Each merge to develop then made that file conflict in every other
  open PR that had added a lesson: seven PRs on 2026-12-19, most of them twice in one day.
  Two PRs never write the same lesson file, so this conflict cannot happen. Search cost is
  unchanged: grep this folder recursively by keyword.
- The monthly files (`2026-09.md` to `2026-12.md`) are closed to new entries and stay where
  they are, so code comments that cite them keep resolving. A PR opened before this change
  that already appended to `2026-12.md` may keep that entry.
- Promotion into `../LEARNINGS.md` (the curated, under-300-line file every agent reads) is
  a deliberate, reviewed edit that must satisfy the admission rule stated at the top of
  that file. Adding a lesson here is cheap; promotion is curated.
