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
- **Citations from a lesson file.** A lesson file sits two folders below
  `docs/task-management/`, so write a citation as a repo-root path in backticks
  (`app/models/board.rb:120`). If you use a markdown link, it needs `../../` to reach
  `docs/task-management/`. Do not copy a `](../...)` link from a monthly file: from a lesson
  file it points at a path that does not exist.
- **Name collisions.** If the path you picked already exists, choose another slug; never
  overwrite or reuse another lesson's path. Correcting a lesson is still allowed: mark it
  `[SUPERSEDED ...]` or refine it in place rather than stacking a near-duplicate.
- **Why not one file per month.** Until this rule took effect (December 2026), every PR
  appended to the end of the current `YYYY-MM.md`. Each merge to develop then made that file conflict in every other
  open PR that had added a lesson: seven PRs on 2026-12-19, most of them twice in one day.
  Two PRs rarely write the same lesson file, so this conflict all but disappears (a
  specific slug keeps two same-day lessons apart). `merge=union` in
  `.gitattributes` is not a substitute: it helps local merges, but GitHub's PR conflict check
  is not known to honour it (open feature request, GitHub community discussion #9288,
  checked 2026-12-22). Search cost is unchanged:
  `grep -rn <keyword> docs/task-management/learnings-archive/` covers the monolith, the
  monthly files and the month folders.
- The monthly files (`2026-09.md` to `2026-12.md`) are closed to new entries and stay where
  they are, so code comments that cite them keep resolving.
- **An open PR that already appended to `2026-12.md`** moves its entry out before it merges;
  leaving it there makes `2026-12.md` conflict again in every other such PR. Develop's copy
  holds other PRs' merged lessons, so never resolve that file by taking your own side. Do this
  while merging develop into your branch, whether or not `2026-12.md` conflicts:
  1. `git fetch origin develop`, then `git merge origin/develop`. A stale `origin/develop`
     would make step 4 drop lessons merged since your last fetch.
  2. See exactly what your branch changed in the file:
     `git diff $(git merge-base origin/develop HEAD) HEAD -- docs/task-management/learnings-archive/2026-12.md`
     (during the merge, `HEAD` is still your branch). New sections are your entry; changed
     or removed lines inside existing entries are in-place corrections.
  3. Copy your entry from that diff, not from a file with conflict markers, into one new
     file named for its date and heading, for example
     `2026-12/2026-12-20_chosen-words-for-multi-meaning-strings.md`. A moved entry keeps its
     existing shape, even if it holds several lessons; change its `](../` links to `](../../`
     so they still resolve.
  4. Replace the monthly file with develop's copy,
     `git checkout origin/develop -- docs/task-management/learnings-archive/2026-12.md`,
     then reapply only your in-place corrections, if any.
  5. Commit, then check `git diff origin/develop...HEAD -- docs/task-management/learnings-archive/2026-12.md`.
     It must show only your in-place corrections, or nothing if you had none.
- Promotion into `../LEARNINGS.md` (the curated, under-300-line file every agent reads) is
  a deliberate, reviewed edit that must satisfy the admission rule stated at the top of
  that file. It is the one reviewed exception to "never append a lesson to a shared learnings file". Adding a
  lesson here is cheap; promotion is curated.
