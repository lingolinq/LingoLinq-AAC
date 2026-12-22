# 2026-12-19: one file per lesson in the learnings archive

## Goal

Stop the learnings archive from causing merge conflicts between open PRs. Every PR
appended its lesson to the end of `docs/task-management/learnings-archive/YYYY-MM.md`,
so every merge to develop made that file conflict in every other open PR that had
added a lesson.

## Evidence (the incident)

On 2026-12-19, seven open PRs conflicted with develop, every one of them in
`learnings-archive/2026-12.md` only: #1605, #1603, #1597, #1577, #1585, #1501 and
#1604. Each was resolved by keeping both sides and re-merged. Most of them had to be
re-merged twice in the same day, because each PR that merged in between (#1598 was the
second wave) appended to the same end of the file again.

## Options considered

1. **Insert lessons at random points in the monthly file.** Rejected. Git still
   conflicts when two insertions land next to each other, agents do not pick random
   spots (they cluster at the top, the end or near the newest date, and same-day PRs
   share a date), and the file loses its date order.
2. **`merge=union` in `.gitattributes`.** Not chosen. It would fix local merges, but
   whether GitHub's mergeability check honours it was not verified.
3. **One file per lesson** (chosen). Two PRs never touch the same file, so this
   conflict cannot happen. Keyword search (`grep -r` over `learnings-archive/`) costs
   the same over many small files as over one large one, and a hit is a whole, short
   lesson. The cost: reading a whole month linearly means opening many files.

## What changed

- New lessons go in `learnings-archive/YYYY-MM/YYYY-MM-DD_<slug>.md`, one lesson per
  file. Underscore after the date: `.gitignore:150` ignores the dash form, checked with
  `git check-ignore -v`.
- The existing monthly files (`2026-09.md` to `2026-12.md`) and the 2026-01 to 2026-09
  monolith stay where they are and are no longer appended to. Code comments that cite
  them keep resolving. An open PR that already appended to `2026-12.md` may keep that
  entry. (Revised 2026-12-21: such a PR moves its entry out; see below.)
- Rule text updated in `CLAUDE.md` (Rule #0 item 8), `.github/copilot-instructions.md`,
  `docs/task-management/README.md`, `docs/task-management/LEARNINGS.md` and
  `docs/task-management/learnings-archive/README.md`. (Revised 2026-12-21: `AGENTS.md` does
  get the rule; see below.)

## 2026-12-21: merged develop before opening the PR

Develop had moved 12 commits. #1619 rewrote the short-form rules in
`.github/copilot-instructions.md`, which conflicted with this branch's edit of the
task-log line. Kept develop's rewritten block and swapped in only the
one-file-per-lesson line. A fresh grep after the merge found no other file that still
says to append lessons to `YYYY-MM.md`; `AGENTS.md:303` still only points to the
archive folder.

## 2026-12-21: adversarial review, approve with conditions

No Critical or High findings. Fixed in this PR, each verified at HEAD first:
- Open PRs that already appended to `2026-12.md` now move their entry into a lesson file
  when they next merge develop (the old "may keep" text left `2026-12.md` as the hotspot).
  `2026-12.md` and `2026-09.md` now say they are closed; `2026-09.md:3` had still called
  itself the append target. The cut-over is dated December 2026, not 2026-12-19.
- `AGENTS.md` (which `GEMINI.md` imports) gets the rule itself, not just a pointer.
- The archive README states the citation form: `2026-12.md` has 75 `](../...)` task-log
  links that break if copied into a lesson file one folder deeper.
- `docs/pre-merge-audit-checklist.md` 4.4 and 4.5 used the dash-form log name and sent
  lessons straight to `LEARNINGS.md`.
- Name collisions: pick another slug if the path exists. Promotion is named as the one
  reviewed exception to never appending to a shared file.

## 2026-12-22: folded in #1634; round-2 review fixes

#1634 (same change, opened earlier from another session) is closed in favour of this
PR. Taken from it: the exact `grep -rn` command, and the `merge=union` point, stated
as unconfirmed (the only source found is GitHub community discussion #9288, an open
feature request) rather than as fact. Not taken: its "keep entries in place" and
"AGENTS.md needs no change" positions, which round 1 showed were gaps.

Round-2 adversarial review of `f81f8931f`: approve with conditions. Fixed:
- F2/F3/F6: a three-step recipe for moving an open PR's `2026-12.md` entry before it
  merges, keeping develop's copy. A moved entry keeps its shape and gets `../../` links.
  Tested in a throwaway worktree: the monthly file ends identical to develop's, both
  lessons kept, the link resolves. (My first draft had the steps in the wrong order and
  would have discarded the entry before copying it.)
- F4: "never changes another lesson's file" narrowed to collisions; marking a lesson
  superseded or refining it in place is allowed again.
- F5: the closed note moved into the `2026-12.md` H1, so no line citation shifts.
- F6/F7: "never append a lesson to a shared file" everywhere, promotion excepted in
  AGENTS.md and the Copilot file too.

## 2026-12-22: round 3, full-PR adversarial review (requested by Traci)

Traci asked for a third round because no adversarial review had read the whole PR
after the round-2 fixes. Verdict on `5ead1e7b3`: approve with conditions. Fixed:
- F1/F2: the move recipe now fetches develop first, reads the branch's own changes
  from the diff (so in-place corrections, like open #1645's, are kept and reapplied),
  and ends with a three-dot check that can fail. Tested in a throwaway worktree on a
  PR that both corrected an existing entry and appended a new one: the final diff held
  only the correction, all 124 develop headings stayed, both lessons moved, the link
  resolved.
- F3: the `LEARNINGS.md` header is back to its original line count, so its line
  citations do not shift.
- F4: the "may keep that entry" line above now carries a revision note.
- F5: "cannot happen" and "never conflict" softened to "rarely": two same-day lessons
  with the same slug still collide.
- F6: "shared learnings file" everywhere, so the rule cannot be read as covering
  other growing docs such as `docs/styling-recurring-problems.md`.
